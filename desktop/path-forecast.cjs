'use strict';

// Pure, turn-local forecast. A prediction is never a permission or a tool call.
// Scores are relative priorities, not calibrated probabilities.
const stages = new Map([
  ['list_directory','locate'], ['search_text','locate'], ['search','locate'],
  ['outline','inspect'], ['read_file','inspect'], ['read_material','inspect'],
  ['table','analyze'], ['query_table','analyze'], ['symbols','analyze'], ['verify','verify'], ['export','export'],
  ['write_file','compose'], ['edit_file','compose'], ['fileChange','compose']
]);
const aliases = new Map([['list_dir','list_directory'],['grep_search','search_text']]);
const workspaceTools = new Set(['list_directory','search_text','read_file']);
const bounded = (value,n) => typeof value === 'string' ? value.slice(0,n) : '';
const last = (items,n) => Array.isArray(items) ? items.slice(-n) : [];

function typeOf(item) {
  if (['code','data','document'].includes(item?.kind)) return item.kind;
  const name = bounded(item?.name,512).split('#')[0];
  if (/\.(?:csv|tsv|xls[xm]?|ods|jsonl|parquet)$/i.test(name)) return 'data';
  if (/\.(?:[cm]?[jt]sx?|pyi?|rs|go|java|kt|swift|cs|[ch](?:pp|xx)?|cc|rb|sql|php|sh|ps1|vue|svelte|html?|css|r|scala|lua|dart)$/i.test(name)) return 'code';
  return 'document';
}
function action(m) {
  if (m?.role !== 'tool' || m.status !== 'done' || m.source === 'batch_duplicate') return '';
  const name = aliases.get(m.name) || m.name;
  return stages.has(name) ? name : '';
}

// Extract only coarse evidence kinds and tool transitions. A new user turn
// breaks the sequence. Each independent task contributes at most one vote.
function feedback({history,learn,since,excluded},kinds,previous,candidates) {
  if (learn !== true || !Array.isArray(history) || candidates.size < 2) return 0;
  const ignored = new Set(Array.isArray(excluded) ? excluded : []);
  const seen = new Set(), votes = new Map();
  let total = 0;
  for (const task of history.slice(0,40)) {
    if (!task || task.provider === 'local' || task.status !== 'completed' ||
        (since > 0 && !((task.createdAt ?? task.updatedAt) > since)) ||
        ignored.has(task.id) || seen.has(task.id || task)) continue;
    seen.add(task.id || task);
    let types = new Set(), prior = '', vote = '';
    for (const m of last(task.messages,256)) {
      if (m?.role === 'user') {
        prior = '';
        types = new Set(last(m.attachments,6).map(typeOf));
        if (m.format === 'xlsx') types.add('data');
        continue;
      }
      if (m?.role !== 'tool') continue;
      const tool = action(m);
      if (!tool) { prior = null; continue; }
      const untyped = types.size === 0;
      if (tool === 'read_file') types.add(typeOf({name:m.detail}));
      if (tool === 'table'||tool==='query_table') types.add('data');
      if (tool === 'symbols') types.add('code');
      if (tool === 'outline') types.add('document');
      const compatible = kinds.size ? [...kinds].some(k => types.has(k)) : untyped;
      if (compatible && prior === previous && tool !== prior) vote = tool;
      prior = tool;
    }
    if (vote) {
      votes.set(vote,(votes.get(vote) || 0)+1);
      total++;
    }
  }
  for (const [tool,n] of votes) {
    const p = candidates.get(tool);
    if (!p || n < 3 || n/total < .6 || tool === 'verify' || tool === 'export') continue;
    p.score = Math.min(99,p.score+Math.round(18*n/total));
    p.reason += ' + history';
    return n;
  }
  return 0;
}

function forecast(options={}) {
  const {query,format,sources,events} = options;
  const text = bounded(query,4096);
  const inputs = last(sources,12).filter(s => s && !s.image);
  const kinds = new Set(inputs.map(typeOf));
  const recents = last(events,128);
  const turn = recents.slice(recents.findLastIndex(m=>m?.role==='user')+1);
  const steps = turn.map(action).filter(Boolean);
  const prev = steps.at(-1) || '';
  const stage = stages.get(prev) || 'scope';
  // Show one chip per stage even during long inspect / search loops.
  // Keep the current stage and upcoming route, not a full event log.
  const route = ['scope'];
  function append(phase) { if (route.at(-1) !== phase) route.push(phase); }
  append(stage);
  const mentions = text.match(/(?:^|[\s@\x60"'(（])[\w./\\\u4e00-\u9fff-]+\.(?:csv|tsv|xlsx|docx|pdf|md|txt|[cm]?[jt]sx?|py|go|rs|java|sql)\b/gi) || [];
  for (const name of mentions.slice(0,12)) kinds.add(typeOf({name}));
  for (const m of turn) if (action(m) === 'read_file') kinds.add(typeOf({name:m.detail}));
  const locate = /查找|搜索|寻找|定位|检索|哪一|引用|出处|提取|摘录|\b(?:find|locate|lookup|search|extract|cite)\b/i.test(text);
  const check = /复核|核实|验证|校验|审核|核对|核查|检查|测试|审查|勘误|对比|比较|\b(?:verify|check|audit|review|test|compare|validate)\b/i.test(text);
  const data = /汇总|合计|统计|计算|总计|均值|平均|同比|环比|分组|销量|表格|\b(?:sum|total|calculate|average|mean|statistics|aggregate|rows|columns|percentage)\b/i.test(text);
  const code = /源码|代码|函数|调用关系|依赖|编译|报错|修复|\b(?:source code|debug|bug|function|imports?|module|refactor|repository)\b/i.test(text);
  const attached = inputs.some(s => s.source !== 'workspace');
  const workspace = inputs.some(s => s.source === 'workspace') || steps.some(t => workspaceTools.has(t)) ||
    (!attached && (mentions.length > 0 || /工作区|目录|仓库|这个项目|本地文件|@[\w./\\]|\b(?:workspace|directory|repo|repository|folder|codebase)\b/i.test(text)));
  const read = steps.includes('read_file') || steps.includes('read_material');
  const candidates = new Map();
  // A workspace read can introduce a new source. Reading another range of
  // the same turn's material does not invalidate the existing outline.
  const finished = new Set(steps.slice(steps.lastIndexOf('read_file')+1));
  function add(tool,score,reason) {
    if (!finished.has(tool) && tool !== prev) candidates.set(tool,{tool,score,reason});
  }
  const needsCheck = check || data || kinds.has('data') || kinds.size > 1;
  if (stage === 'export') {
    append('done');
    return {stage,next:'done',route,predictions:[],confidence:0,learned:0};
  }
  if (stage !== 'verify' && stage !== 'compose') {
    if (workspace) {
      if (!read && prev !== 'search_text') add('list_directory',mentions.length ? 49 : 77,'workspace structure');
      if (prev !== 'search_text') add('search_text',prev==='list_directory' ? 87 : locate ? 82 : 65,'workspace lookup');
      if (mentions.length || inputs.some(s => s.source === 'workspace') || steps.includes('list_directory') || steps.includes('search_text'))
        add('read_file',prev==='search_text' ? 96 : prev==='list_directory' ? 76 : 89,'file reference');
    }
    if (attached || read || inputs.length > 0) {
      if (kinds.has('data') || data || format === 'xlsx') add('table',kinds.has('data') ? 95 : 76,'numeric evidence');
      if (kinds.has('code') || code) add('symbols',kinds.has('code') ? 93 : 78,'definitions and dependencies');
      if (kinds.has('document')) add('outline',locate ? 75 : 87,'document structure');
      add('search',locate ? 94 : kinds.size>1 ? 84 : 69,'source passages');
      if (attached) add('read_material',prev==='search' || prev==='outline' ? 85 : 63,'source detail');
    }
    if (needsCheck && (inputs.length || read || workspace)) add('verify',stage==='analyze' ? 92 : 51,'cross-check evidence');
  } else if (stage==='compose') {
    add('verify',89,'review changes');
  }
  if (format) add('export',stage==='verify' ? 91 : 38,'requested output');
  const learned = feedback(options,kinds,prev,candidates);
  const predictions = [...candidates.values()].sort((a,b)=>b.score-a.score);
  const top = predictions[0];
  const composed = steps.some(name => stages.get(name)==='compose');
  const next = top && top.tool !== 'export' ? stages.get(top.tool)
    : !composed ? 'compose' : format ? 'export' : 'done';
  append(next);
  if (next === 'locate' && stage !== 'inspect') append('inspect');
  if (['locate','inspect'].includes(next) && stage !== 'analyze' && (kinds.size || code || data)) append('analyze');
  if (needsCheck && !['verify','compose','export','done'].includes(next)) append('verify');
  if (stage !== 'compose' && !['export','done'].includes(next)) append('compose');
  if (format && next !== 'done') append('export');
  append('done');
  return {stage,next,route,predictions,confidence:top?.score || 0,learned};
}

module.exports = {forecast};
