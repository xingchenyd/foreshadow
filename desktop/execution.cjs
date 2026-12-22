'use strict';
const {createHash,randomUUID}=require('node:crypto');
const delivery=require('./delivery.cjs');
const hash=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const LEVELS=['lite','balanced','heavy'];
const valid=n=>Number.isFinite(n)&&n>0;

// No file contents, command lines or arguments cross this observer's boundary.
// A modified file, a new successful read or a completed plan step resets the run.
class Progress {
  constructor(limits={}){
    this.ids=new Set();this.seen=new Set();this.tail=[];this.steps=0;
    this.tools=0;this.failures=0;this.alarms=0;this.limits=limits;
    this.signal='normal';this.consecutive=0;
  }
  observe(e){
    if(e.type==='plan'){
      const completed=e.steps.filter(s=>s.status==='completed').length;
      if(completed>this.steps){this.steps=completed;this.reset();}
      return;
    }
    if(e.type!=='tool'||!e.id||this.ids.has(e.id)||!['done','error'].includes(e.status))return;
    this.ids.add(e.id);this.tools++;
    const name=String(e.name||'').toLowerCase();
    const detail=String(e.detail||'').trim();
    const failed=e.status==='error';
    if(failed)this.failures++;
    const changed=!failed&&/^(?:write_file|apply_patch|edit_file|filechange|patch|update_file)$/.test(name);
    if(changed){this.seen.clear();return this.reset();}
    // A missing argument can hide multiple different calls. Count, never guess.
    if(!name||!detail||detail.length>=350)return this.reset();
    const id=hash([name,detail,e.status]);
    if(!failed&&!this.seen.has(id)){this.seen.add(id);this.reset();}
    this.tail.push(id);this.tail=this.tail.slice(-8);
    this.consecutive=this.tail.at(-2)===id?this.consecutive+1:1;
    const cycle=this.tail.length>=6&&this.tail.slice(-4).every((v,i)=>v===this.tail.at(i-6));
    const next=failed&&this.consecutive>=2?'failed-read':this.consecutive>=3||cycle?'loop':
      failed||this.consecutive>=2?'uncertain':'normal';
    if(next!==this.signal&&['failed-read','loop'].includes(next))this.alarms++;
    this.signal=next;
  }
  reset(){this.tail=[];this.consecutive=0;this.signal='normal';}
  snapshot(ms,tokens){
    const exhausted=this.tools>=this.limits.tools||ms>=this.limits.ms||tokens>=this.limits.tokens;
    return {tools:this.tools,failures:this.failures,alarms:this.alarms,steps:this.steps,
      repeat:this.consecutive,signal:exhausted?'budget':this.signal};
  }
}
function family(text,files){
  const q=text.split('<<<SOURCE ')[0].slice(0,4000);
  if(/(?:repository|source code|codebase|software|unit tests?|module[s]?|代码|源码|仓库|编程|测试用例)/i.test(q))return 'engineering';
  if(/(?:citation|references|cross[- ]doc|引用|文献|交叉核对)/i.test(q))return 'research';
  if(/(?:invoice|expense|reimburs|报销|发票|费用)/i.test(q))return 'audit';
  if(/(?:calendar|scheduling|meeting|appointment|日程|排期|会议)/i.test(q))return 'planning';
  if(/(?:email|customer|onboarding|邮件|客户|工单)/i.test(q))return 'communication';
  if(/(?:spreadsheet|\bcsv\b|dataset|表格|清洗|数据集)/i.test(q)||files.some(f=>/\.csv$/i.test(f)))return 'data';
  return files.length?'delivery':'general';
}
const checks={
  engineering:'Check public interfaces, dependencies and evidence. Distinguish observed behavior from untested assumptions.',
  research:'Check each claim against its cited source. Flag unsupported claims and conflicting versions.',
  audit:'Reconcile totals with the individual records and account for missing support and exceptions.',
  planning:'Recheck constraints, dates, time zones and overlaps. Distinguish tentative from confirmed items.',
  communication:'Reconcile chronology, duplicates, owners and unresolved commitments before drafting.',
  data:'Check the schema, row counts, exclusions and reconciled totals.',
  delivery:'Check coverage, formats and consistency between outputs.',
  general:'Verify each explicit requirement and flag what you could not verify.'
};
const lessons={
  missing:'Before submitting, compare the full set of requested names with your file headers.',
  json:'Check JSON quoting, delimiters and escaping in the final text.',
  table:'Check field counts on each row. Quote delimiters and escape embedded quotes.',
  framing:'Use only the requested file markers, once each. Do not wrap the response in Markdown.',
  read:'Use a verified source name from an earlier listing. Avoid guessing alternate paths.'
};
function reason(issues){
  const s=issues.join(' ');
  return /missing|empty/.test(s)?'missing':/invalid JSON/.test(s)?'json':/invalid table/.test(s)?'table':'framing';
}
function aggregate(rows){
  const passed=rows.filter(r=>r.pass);
  const cost=k=>passed.length&&rows.every(r=>valid(r[k]))?rows.reduce((a,r)=>a+r[k],0)/passed.length:null;
  return {n:rows.length,passes:passed.length,rate:passed.length/(rows.length||1),tokens:cost('tokens'),ms:cost('ms')};
}
function frontier(rows){
  const points=LEVELS.map(level=>({level,...aggregate(rows.filter(r=>r.level===level))}))
    .filter(v=>v.n>=2&&valid(v.ms)&&valid(v.tokens));
  return points.filter(x=>!points.some(y=>y.rate>=x.rate&&y.tokens<=x.tokens&&y.ms<=x.ms&&
    (y.rate>x.rate||y.ms<x.ms||y.tokens<x.tokens)));
}
function choose(group,base){
  if(!group||group.hold)return {level:base,why:group?.hold?'rollback':'cold'};
  const {rows}=group;
  const ref=rows.filter(r=>r.level===base);
  const stats=aggregate(ref);
  if(ref.length<2||ref.some(r=>!valid(r.tokens)||!valid(r.ms)))return {level:base,why:'baseline'};
  const eligible=frontier(rows).filter(x=>x.level!==base&&x.rate>=stats.rate&&
    (x.rate>stats.rate&&(!stats.passes||x.ms<=stats.ms*1.25&&x.tokens<=stats.tokens*1.25)||
      (stats.ms&&stats.tokens&&x.ms<=stats.ms&&x.tokens<=stats.tokens&&
      (x.ms<=.9*stats.ms||x.tokens<=.9*stats.tokens))));
  eligible.sort((a,b)=>b.rate-a.rate||a.tokens-b.tokens||a.ms-b.ms);
  if(eligible.length)return {level:eligible[0].level,why:'verified'};
  // Explicit opt-in only. Gather a limited number of trials before promotion.
  const candidate=stats.rate<1?'heavy':'lite';
  if(candidate!==base&&rows.filter(r=>r.level===candidate).length<2)return {level:candidate,why:'trial'};
  return {level:base,why:'baseline'};
}
function record(groups,ticket,pass){
  const {key,id,level,base,session,ms,tokens,recovery,validOutput,why}=ticket;
  if(typeof pass!=='boolean'||!LEVELS.includes(level)||!LEVELS.includes(base))throw Error('Invalid observation');
  const g=groups[key]??={rows:[],lessons:{},hold:false};
  if(g.rows.some(r=>r.id===id||r.session===session))return false;
  const ok=pass&&validOutput!==false;
  const baseline=aggregate(g.rows.filter(r=>r.level===base));
  const excess=baseline.passes&&(ms>baseline.ms*1.5||tokens>baseline.tokens*1.5);
  if((why==='trial'||why==='verified')&&(!ok||!valid(ms)||!valid(tokens)||excess)||!ok&&ticket.used)g.hold=true;
  if(recovery&&Object.hasOwn(lessons,recovery)){
    if(ok)g.lessons[recovery]=(g.lessons[recovery]||0)+1;
    else delete g.lessons[recovery];
  }
  if(!ok&&ticket.used)delete g.lessons[ticket.used];
  g.rows.push({id,session,level,pass:ok,ms,tokens});
  g.rows=g.rows.slice(-24);
  if(Object.keys(groups).length>128)delete groups[Object.keys(groups)[0]];
  return true;
}

function settings(value,mode,format,shared){
  if(!value||value.level==='off')return null;
  if(!['auto',...LEVELS].includes(value.level))throw Error('请选择有效的执行强度。');
  const {files,fields}=delivery.contract(value.files);
  if(files.length&&(mode!=='read-only'||format||shared))throw Error('文件清单只支持只读文本对话，请关闭网页和文档导出。');
  return {files,fields,level:value.level,repair:files.length>0&&value.repair===true,lessons:value.lessons===true};
}
function plan(task,options,text,groups){
  const {files}=options;
  const category=family(text,files);
  const base=files.length>3?'heavy':(files.length||text.length>1800||task.mode==='workspace-write')?'balanced':'lite';
  const key=hash([task.provider,task.model,task.effort,task.apiBinding,task.mode,category,base,!!files.length,options.repair,!!Object.keys(options.fields||{}).length]);
  const session=task.id?hash(task.id):null;
  const g=groups?.[key];
  const {level,why}=options.level==='auto'?choose(g,base):{level:options.level,why:'manual'};
  const trained=options.lessons===true&&options.level==='auto'&&!g?.hold?Object.keys(g?.lessons||{})
    .filter(k=>Object.hasOwn(lessons,k)&&g.lessons[k]>=2):[];
  return {id:randomUUID(),key,session,base,level,why,category,trained,
    seen:g?.rows.length||0,repeat:g?.rows.some(r=>r.session===session)===true,frontier:frontier(g?.rows||[])};
}
function guidance(p,files,fields){
  const parts=[];
  if(p.level!=='lite')parts.push(checks[p.category]);
  if(p.level==='heavy')parts.push('Before answering, silently compare your proposed output with every explicit constraint, including edge cases and cross-file consistency. Correct any mismatches. Do not add a review section.');
  if(files.length&&p.level!=='lite')parts.push('Use exact field names and valid formats. Check every required file is present.');
  return (parts.length?'\n\nQuality checks, subordinate to the task. '+parts.join(' '):'')+delivery.instruction(files,fields);
}
function correction(check,files,policy,fields){
  const failure=reason(check.issues);
  const learned=policy?.trained?.includes(failure);
  if(learned)policy.used=failure;
  return 'Correct the preceding delivery once. The local format check found '+check.issues.slice(0,12).join(', ')+
    '. '+(learned?lessons[failure]+' ':'')+'Keep correct content. Return the complete replacement from the same evidence. No tools or external actions.'+delivery.instruction(files,fields);
}
function summary(p,progress){
  return {id:p.id,level:p.level,why:p.why,category:p.category,learned:!!p.used,seen:p.seen,
    frontier:p.frontier,...progress,checks:p.checks,valid:p.validOutput,attempts:p.attempts,recovery:p.recovery,
    fixed:p.fixed,blocked:p.blocked,ms:p.ms,rateable:!!p.rateable,pass:p.pass};
}
const limits={lite:{tools:8,ms:120000,tokens:24000},balanced:{tools:18,ms:240000,tokens:48000},
  heavy:{tools:32,ms:480000,tokens:96000}};
module.exports={Progress,sessionKey:hash,levels:LEVELS,limits,settings,plan,guidance,correction,summary,reason,record,frontier,choose,aggregate};
