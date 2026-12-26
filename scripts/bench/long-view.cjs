'use strict';
// Write a standalone HTML document. Only task slugs, fixed labels and numeric
// aggregates enter the page. No trace, command, prompt or raw JSON is embedded.
const fs = require('node:fs');
const path = require('node:path');
const both = (zh,en) => '<span class="zh">'+zh+'</span><span class="en">'+en+'</span>';
const models = {codex:'Astra',agy:'Neon'};
const suites = {
  tb:['Terminal-Bench 2.1','Terminal-Bench 2.1',
    '官方题库的离线子集。保留每题的原定时限，额外限制回复轮数。仅供本地策略对照，不能与官方榜单直接排名。',
    'Offline subset with the original task deadlines and an additional reply cap. This local comparison is outside the official leaderboard.'],
  journey:['多步任务','Multi-step tasks',
    '自建工作流，包含多文件修改和数据处理。模型执行后，在独立环境检查交付物。',
    'Custom workflows include multi-file changes and data processing. An independent environment checks the resulting files.'],
  reset:['会话重启','Session reset',
    '两组在第二条命令返回后切换会话，保留磁盘。基准组接收最后一次观察，干预组接收近期动作与结果摘要。未到切换点的尝试也计入总数。',
    'Both arms reset after the second command returns. Files persist. Baseline receives the last observation, while Guard receives a recent action summary. Trials ending early still count.'],
  pressure:['90 秒限时','90 s deadline',
    '在自建任务中将两组总时限都压缩到 90 秒，单独观察时间紧张时的结果。此组与常规条件分开计分。',
    'A separate stress test caps both arms at 90 seconds on the custom tasks. Scores are kept separate from regular runs.']
};
const stops = {
  done:['主动结束','Model ended'], turns:['回复用尽','Reply cap'], deadline:['整题截止','Deadline'],
  cancelled:['取消','Cancelled'], transport:['连接中断','Connection lost'], protocol:['格式异常','Protocol'],
  limit:['额度或速率','Rate or usage limit'], access:['授权异常','Access error'], client:['客户端异常','Client error'],
  'shell-infra':['终端环境异常','Shell error']
};
const n = x => x == null ? '—' : x.toLocaleString('en-US');
const time = ms => ms == null ? '—' : (ms/1000).toLocaleString('en-US',{minimumFractionDigits:1, maximumFractionDigits:1})+' s';
const pc = p => (p*100).toFixed(1)+'%';
const signed = x => (x>0?'+':x<0?'−':'')+Math.abs(x).toFixed(1);
const number = x => Number.isSafeInteger(x) && x>=0;
const arms = ['base','guard'];
const outcome = r => (r.pass?0:2)+(r.stop==='deadline'?1:0);
const type = p => p.base.pass === p.guard.pass ? (p.base.pass ? 'both':'neither') : (p.guard.pass?'gain':'loss');
const labels = {
  gain:['新增通过','Gained'], loss:['新增失败','Lost'],
  both:['均通过','Both pass'], neither:['均未通过','Both fail'], all:['全部','All'], timed:['触及截止','Deadline']
};
const arm = key => key==='base' ? both('基准','Baseline') : both('干预','Guard');
const codes = [
  ['通过，未触及截止','Pass before cutoff'],['通过，触及截止','Pass at cutoff'],
  ['未通过，未触及截止','Fail before cutoff'],['未通过，触及截止','Fail at cutoff']
];

// Missing partners are counted separately and excluded from both sides.
// Abort on duplicates or a mismatched pair instead of choosing a run.
function groupRows({rows}) {
  if (!Array.isArray(rows) || !rows.length) throw Error('No trial rows');
  const pairs = new Map(), groups = [];
  for (const r of rows) {
    if (!r || !Object.hasOwn(models,r.provider) || !Object.hasOwn(suites,r.suite) ||
        !arms.includes(r.arm) || typeof r.id!=='string' || !/^[a-z0-9-]{1,150}$/.test(r.id) ||
        !number(r.rep) || r.rep<1 || typeof r.pass!=='boolean' || !Object.hasOwn(stops,r.stop) ||
        !number(r.ms) || !number(r.budget) || !r.budget || !number(r.maxTurns) || !r.maxTurns ||
        ![r.commands,r.errors,r.sends,r.forced,r.restarts].every(number) || r.restarts<r.forced ||
        (r.tokens!=null && !number(r.tokens))) throw Error('Invalid long-task row');
    const key = [r.provider,r.suite,r.id,r.rep].join('/');
    const pair = pairs.get(key)||{id:r.id,rep:r.rep,provider:r.provider,suite:r.suite};
    if (pair[r.arm]) throw Error('Duplicate trial in a pair');
    pair[r.arm] = r;
    pairs.set(key,pair);
  }
  for (const provider of Object.keys(models)) for (const suite of Object.keys(suites)) {
    const set = [...pairs.values()].filter(p=>p.provider===provider && p.suite===suite);
    const matched = set.filter(p=>p.base && p.guard);
    if (!matched.length) continue;
    for (const {base,guard} of matched) {
      for (const k of ['model','budget','maxTurns','goalHash','controller'])
        if (base[k]!==guard[k]) throw Error('Mismatched trial '+k);
    }
    const rank = {gain:0,loss:1,neither:2,both:3};
    matched.sort((a,b)=>rank[type(a)]-rank[type(b)] || a.id.localeCompare(b.id,'en') || a.rep-b.rep);
    groups.push(summarize(provider,suite,matched));
  }
  if (!groups.length) throw Error('No complete pairs');
  return {groups,unmatched:rows.length-2*groups.reduce((acc,g)=>acc+g.pairs.length,0)};
}

function summarize(provider,suite,pairs) {
  const ids = [...new Set(pairs.map(p=>p.id))];
  const full = pairs.filter(p=>arms.every(a=>number(p[a].tokens)));
  const counts = Object.fromEntries(Object.keys(labels).map(k=>[k,pairs.filter(p=>
    k==='all' || (k==='timed' ? arms.some(a=>p[a].stop==='deadline') : type(p)===k)).length]));
  const summary = {provider,suite,pairs,counts,tasks:ids.length,full:full.length};
  for (const a of arms) {
    const rows = pairs.map(p=>p[a]);
    const count = fn => rows.filter(fn).length;
    const sum = k => rows.reduce((acc,r)=>acc+r[k],0);
    const passed = count(r=>r.pass);
    const rates = ids.map(id=>count(r=>r.id===id && r.pass)/count(r=>r.id===id));
    summary[a] = {
      rate:rates.reduce((acc,x)=>acc+x,0)/rates.length,passed,segments:codes.map((_,i)=>count(r=>outcome(r)===i)),
      time:sum('ms'),perPass:passed?sum('ms')/passed:null,cap:count(r=>r.stop==='turns'),
      deadlines:count(r=>r.stop==='deadline'),forced:count(r=>r.forced>0),reconnect:sum('restarts')-sum('forced'),
      withErrors:count(r=>r.errors>0),afterError:count(r=>r.errors>0&&r.pass),
      sends:sum('sends'),commands:sum('commands'),tokens:full.length?full.reduce((acc,p)=>acc+p[a].tokens,0):null
    };
  }
  return summary;
}

function comparison(g) {
  const delta = Math.round((g.guard.rate-g.base.rate)*1000)/10;
  const win = g.counts;
  return `<div class="scope"><h2>${both(...suites[g.suite].slice(0,2))}</h2>
    <span>${g.tasks} ${both('题','tasks')} &nbsp; / &nbsp; ${g.pairs.length} ${both('组配对','pairs')}</span></div>
    <p class="sub">${both(...suites[g.suite].slice(2))}</p>
    <div class="overview">
      <div class="delta"><div class="eyebrow">${both('按题平均通过率变化','Change in mean task pass rate')}</div>
        <strong class="${delta>0?'up':delta<0?'down':''}">${signed(delta)}<small>${both('个百分点','pp')}</small></strong>
        <div class="rate">${arm('base')} <b>${pc(g.base.rate)}</b> <i>→</i> ${arm('guard')} <b>${pc(g.guard.rate)}</b></div>
        <div class="wins">${['gain','loss','both','neither'].map(k=>`<span class="${k}"><b>${win[k]}</b> ${both(...labels[k])}</span>`).join('')}</div>
      </div>
      <div class="chart"><div class="eyebrow">${both('产物验收与整题截止','Artifact checks and task deadlines')}</div>
      ${arms.map(a=>`<div class="chart-row"><span>${arm(a)}</span><strong>${g[a].passed} / ${g.pairs.length} ${both('通过','passed')}</strong></div>
        <div class="bar" aria-hidden="true">${g[a].segments.map((c,i)=>c?`<span class="c${i}" style="flex:${c}"></span>`:'').join('')}</div>`).join('')}
      <div class="legend">${codes.map((c,i)=>`<div><i class="c${i}"></i>${both(...c)}<b>${g.base.segments[i]} → ${g.guard.segments[i]}</b></div>`).join('')}</div>
      </div>
    </div>`;
}

function table(rows,css='') {
  return `<table class="${css}"><thead><tr><th scope="col">${both('统计项','Metric')}</th>${arms.map(a=>'<th scope="col">'+arm(a)+'</th>').join('')}</tr></thead><tbody>${rows.map(([label,base,guard])=>
    `<tr><th scope="row">${label}</th><td>${base}</td><td>${guard}</td></tr>`).join('')}</tbody></table>`;
}
function metrics(g) {
  const m = (z,e,fn)=>[both(z,e),...arms.map(a=>fn(g[a]))];
  const reliability = [
    m('产物通过','Artifacts passed',x=>x.passed+' / '+g.pairs.length),
    m('触及整题截止','Task deadlines reached',x=>x.deadlines),
    m('截止时仍通过','Passed at cutoff',x=>x.segments[1]),
    m('达到回复上限','Reply cap reached',x=>x.cap),
    m('有命令报错后通过¹','Passed after error¹',x=>x.withErrors?x.afterError+' / '+x.withErrors:'—'),
    ...(g.suite==='reset'?[m('实际触发重启','Resets triggered',x=>x.forced+' / '+g.pairs.length)]:[]),
    m('额外重连尝试','Other reconnect attempts',x=>x.reconnect)
  ];
  const resources = [
    m('执行总时长','Total execution time',x=>time(x.time)),
    m('每次成功摊销耗时²','Time per success²',x=>time(x.perPass)),
    m('模型发送','Model sends',x=>n(x.sends)),
    m('命令批次','Shell batches',x=>n(x.commands)),
    m('Token 合计³','Total tokens³',x=>n(x.tokens)),
    m('完整计量配对','Fully metered pairs',()=>g.full+' / '+g.pairs.length)
  ];
  return `<div class="matrices">
    <section><h3>${both('执行结果','Execution outcomes')}</h3>${table(reliability)}</section>
    <section><h3>${both('时间和用量','Time and usage')}</h3>${table(resources)}</section></div>
    <div class="footnotes">
    <p>1 &nbsp;${both('分母为至少有一次命令非零退出的尝试。错误可能来自预期内的检查，两组也可能遇到不同错误。','The denominator counts runs with a nonzero shell exit. A planned check can fail, and the arms may encounter different errors.')}</p>
    <p>2 &nbsp;${both('全部尝试的执行总时长除以通过数。时间包含重连，环境准备和独立验收另计。','Total execution time across all attempts divided by passes. Reconnects count. Setup and grading are excluded.')}</p>
    <p>3 &nbsp;${both('仅合计两侧计量都完整的配对。缺失显示为横线，两个客户端的 Token 口径可能不同。','Totals include pairs metered in full on both sides. A dash means unavailable. Client counting conventions may differ.')}</p>
    </div>`;
}

function verdict(r) {
  return '<span class="verdict"><i class="c'+outcome(r)+'"></i>'+both(...codes[outcome(r)])+'</span>';
}
function pairDetails(p) {
  const line = (zh,en,fn) => [both(zh,en),...arms.map(a=>fn(p[a]))];
  const metric = [
    line('停止原因','Stop reason',r=>both(...stops[r.stop])),
    line('执行时间','Execution',r=>time(r.ms)),
    line('模型发送','Model sends',r=>r.sends+' / '+r.maxTurns),
    line('终端批次','Shell batches',r=>r.commands),
    line('非零退出','Nonzero exits',r=>r.errors),
    line('受控重启','Planned resets',r=>r.forced),
    line('其他重连尝试','Other reconnect attempts',r=>r.restarts-r.forced),
    line('Token','Tokens',r=>n(r.tokens))
  ];
  if (arms.every(a=>Array.isArray(p[a].rows)&&p[a].rows.length===p[a].sends)) {
    metric.splice(5,0,line('命令超时标记','Shell timeout flags',r=>r.rows.filter(x=>x.timed===true).length));
  }
  if (p.base.pending || p.guard.pending)
    metric.push(line('有命令未确认','Pending command',r=>r.pending?both('是','Yes'):both('否','No')));
  return `<div class="inside"><div><h4>${both('时间预算使用情况','Deadline use')}</h4>
      <p>${both('单次总预算','Budget per run')} &nbsp; <b>${time(p.base.budget)}</b></p>
      ${arms.map(a=>`<div class="chart-row"><span>${arm(a)}</span><strong>${time(p[a].ms)}</strong></div>
        <div class="bar thin" aria-hidden="true"><span class="c${outcome(p[a])}" style="width:${Math.min(100,p[a].ms*100/p[a].budget).toFixed(2)}%"></span></div>`).join('')}
      <p class="inline-note">${both('进度条最多显示整个预算。整题截止与单条命令超时分别记录，停止原因以执行器报告为准。','Bars end at the budget limit. Task deadlines and shell timeouts are distinct. Stop reasons come from the controller.')}</p>
    </div>${table(metric,'pair-metrics')}</div>`;
}
function trials(g) {
  const entries = g.pairs.map(p=>`<details class="pair" data-outcome="${type(p)}" data-timed="${arms.some(a=>p[a].stop==='deadline')}">
    <summary>
      <span class="task"><span>${p.id}</span><small>#${p.rep}</small></span>
      <span class="badge ${type(p)}">${both(...labels[type(p)])}</span>
      ${arms.map(a=>`<span class="score"><span class="mobile">${arm(a)}</span>${verdict(p[a])}<b>${time(p[a].ms)}</b></span>`).join('')}
      <svg class="arrow" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 7l6 6 6-6"/></svg>
    </summary>${pairDetails(p)}</details>`).join('');
  return `<section class="trials"><h3>${both('逐题对照','Paired results')}</h3>
    <p class="sub">${both('每行对应同题同轮的两次尝试。展开查看截止原因、命令和用量。','Each row pairs two attempts on the same task and repetition. Expand for stops, commands and usage.')}</p>
    <div class="filters">${['all','gain','loss','timed','neither','both'].map(k=>
      `<button data-filter="${k}" aria-pressed="${k==='all'}" ${g.counts[k]?'':'disabled'}>${both(...labels[k])} <b>${g.counts[k]}</b></button>`).join('')}</div>
    <div class="column-head"><span>${both('任务 / 轮次','Task / repeat')}</span><span>${both('变化','Outcome')}</span>${arms.map(a=>'<span>'+arm(a)+'</span>').join('')}</div>
    ${entries}</section>`;
}

// Static markup for all groups keeps the interactivity independent of input data.
function init() {
  const doc=document.documentElement;
  const get=id=>document.getElementById(id);
  const all=sel=>Array.from(document.querySelectorAll(sel));
  const language=get('langToggleBtn'),theme=get('themeToggleBtn');
  const providers=all('[data-provider]'),suites=all('[data-suite]'),panels=all('[data-panel]');
  const available=new Set(panels.map(el=>el.dataset.panel));
  let provider=providers[0].dataset.provider,suite=suites[0].dataset.suite;
  function show(){
    if(!available.has(provider+'/'+suite))
      suite=suites.find(el=>available.has(provider+'/'+el.dataset.suite)).dataset.suite;
    for(const el of providers)el.setAttribute('aria-pressed',String(el.dataset.provider===provider));
    for(const el of suites) {
      el.setAttribute('aria-pressed',String(el.dataset.suite===suite));
      el.disabled=!available.has(provider+'/'+el.dataset.suite);
    }
    for(const el of panels)el.hidden=el.dataset.panel!==provider+'/'+suite;
  }
  function titles(){
    const zh=doc.lang==='zh-CN';
    document.title='Foreshadow 2.0.2 · '+(zh?'长任务对照':'Long-task comparison');
    theme.setAttribute('aria-label',zh?'切换配色':'Toggle theme');
    language.setAttribute('aria-label',zh?'Switch to English':'切换至中文');
  }
  theme.addEventListener('click',()=>{doc.dataset.theme=doc.dataset.theme==='dark'?'light':'dark';});
  language.addEventListener('click',()=>{doc.lang=doc.lang==='zh-CN'?'en':'zh-CN';titles();});
  for(const el of providers)el.addEventListener('click',()=>{provider=el.dataset.provider;show();});
  for(const el of suites)el.addEventListener('click',()=>{suite=el.dataset.suite;show();});
  for(const panel of panels){
    const filters=panel.querySelectorAll('[data-filter]');
    for(const el of filters)el.addEventListener('click',()=>{
      for(const item of filters)item.setAttribute('aria-pressed',String(item===el));
      const key=el.dataset.filter;
      for(const pair of panel.querySelectorAll('.pair'))
        pair.hidden=key!=='all'&&(key==='timed'?pair.dataset.timed!=='true':pair.dataset.outcome!==key);
    });
  }
  titles();show();
}

function render(data) {
  const {groups,unmatched}=groupRows(data);
  const css=fs.readFileSync(path.join(__dirname,'long-view.css'),'utf8');
  const providers=[...new Set(groups.map(g=>g.provider))];
  const active=Object.keys(suites).filter(k=>groups.some(g=>g.suite===k));
  const mark='<svg aria-hidden="true" viewBox="0 0 96 96"><path fill="#467dff" d="M4 81 41 15H93L81 36H50L25 81Z"/><path fill="#92caff" d="M4 81 41 15H93L46 22Z"/><path fill="#2458da" d="M46 22 50 36 25 81Z"/><path fill="#4d9aff" d="M31 81 52 43H80L69 62H62L51 81Z"/><path fill="#84e1ff" d="M31 81 52 43H80L57 49Z"/></svg>';
  return `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Foreshadow 2.0.2 · 长任务对照</title><style>${css}</style></head>
<body><div class="wrap">
<header><div class="brand">${mark}Foreshadow <small>2.0.2</small></div>
<div class="tools"><button id="themeToggleBtn" aria-label="切换配色">
  <svg class="day" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/></svg>
  <svg class="night" aria-hidden="true" viewBox="0 0 24 24"><path d="M21 14A9 9 0 1 1 10 3a8 8 0 0 0 11 11Z"/></svg>
</button><button id="langToggleBtn" aria-label="Switch to English">${both('EN','中文')}</button></div></header>
<main>
<div class="intro">
  <div class="eyebrow">${both('执行策略实验','Execution policy study')}</div>
  <h1>${both('长任务的成功率与恢复','Long-task success and recovery')}</h1>
  <p>${both('同一终端执行器，两种策略。基准组根据命令结果自行推进。干预组额外获得预算提醒、错误提示和有限的断线恢复。','Both arms share a terminal controller. Baseline works from shell results. Guard adds budget reminders, error guidance and limited session recovery.')}</p>
</div>
<div class="controls">
  <div id="trialModels">${providers.map((p,i)=>`<button data-provider="${p}" aria-pressed="${!i}">${models[p]}</button>`).join('')}</div>
  <div id="trialSuites">${active.map(k=>`<button data-suite="${k}" aria-pressed="${k===groups[0].suite}">${both(...suites[k].slice(0,2))}</button>`).join('')}</div>
</div>
${unmatched?`<p class="warning">${both('未配对记录','Unpaired records')} · ${unmatched} &nbsp; ${both('已排除','excluded')}</p>`:''}
${groups.map((g,i)=>`<article data-panel="${g.provider}/${g.suite}" ${i?'hidden':''}>${comparison(g)}${metrics(g)}${trials(g)}</article>`).join('')}
</main>
<footer><h3>${both('如何解读这些结果','Reading these results')}</h3>
<p>${both('对每道题先计算各轮的产物通过率，再对题目等权平均。柱形图和其他计数按尝试统计。每组只比较同模型、同题、同轮且两侧均有结果的记录。','Headline rates average each task’s fraction of passing runs with equal task weight. Bars and counts use attempts. Each pair matches model, task and repetition within a suite.')}</p>
<p>${both('触及整题截止后，验收器仍可检查已有产物。新增通过和新增失败表示配对结果不同，单次差异不能证明由某条干预导致。','After the deadline, the verifier can still pass the files left on disk. Gains and losses are paired differences. A single trial cannot identify the effect of a specific intervention.')}</p>
<p>${both('这项实验在 Foreshadow 2.0.2 内比较策略。旧版客户端未参与本页对照。','This study compares policies within Foreshadow 2.0.2. Earlier desktop builds are outside this comparison.')}</p>
</footer></div>
<script>(${init.toString()})();</script></body></html>\n`;
}

module.exports={render,groupRows};
