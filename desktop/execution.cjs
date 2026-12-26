'use strict';
const {createHash,randomUUID}=require('node:crypto');
const delivery=require('./delivery.cjs');
const verification=require('./verification.cjs');
const hash=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const LEVELS=['lite','balanced','heavy'];
const valid=n=>Number.isFinite(n)&&n>0;

// No file contents, command lines or arguments cross this observer's boundary.
// A modified file, a new successful read or a completed plan step resets the run.
class Progress {
  constructor(limits={}){
    this.abstained=0;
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
    // R2 live sessions never infer stasis from a tool name alone. Do not
    // persist the result fingerprint in history, receipts or preferences.
    if(this.limits.evidence&&(this.limits.sampling||!e.resultKey)){
      this.abstained++;return this.reset();
    }
    // A missing argument can hide multiple different calls. Count, never guess.
    if(!name||!detail||detail.length>=350)return this.reset();
    const id=hash([name,detail,e.status,e.resultKey]);
    if(!failed&&!this.seen.has(id)){this.seen.add(id);this.reset();}
    this.tail.push(id);this.tail=this.tail.slice(-8);
    this.consecutive=this.tail.at(-2)===id?this.consecutive+1:1;
    const cycle=this.tail.length>=6&&this.tail.slice(-4).every((v,i)=>v===this.tail.at(i-6));
    const next=failed&&this.consecutive>=(this.limits.evidence?3:2)?'failed-read':this.consecutive>=3||cycle?'loop':
      failed||this.consecutive>=2?'uncertain':'normal';
    if(next!==this.signal&&['failed-read','loop'].includes(next))this.alarms++;
    this.signal=next;
  }
  reset(){this.tail=[];this.consecutive=0;this.signal='normal';}
  snapshot(ms,tokens){
    const exhausted=this.tools>=this.limits.tools||ms>=this.limits.ms||tokens>=this.limits.tokens;
    return {abstained:this.abstained,tools:this.tools,failures:this.failures,alarms:this.alarms,steps:this.steps,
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
  if(/^rule /.test(s))return 'rule';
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
// Auto abstains by default. A short output protocol is the only automatic
// exploration on a successful baseline. More coaching requires observed errors.
function choose(group,base='lite',allowCompact=false){
  const stay=why=>({level:base,why});
  if(!group||group.hold)return stay(group?.hold?'rollback':'cold');
  const {rows}=group;
  const ref=aggregate(rows.filter(r=>r.level===base&&!r.compact));
  if(ref.n<2||rows.some(r=>!valid(r.tokens)||!valid(r.ms)))return stay('baseline');
  if(ref.passes===ref.n&&allowCompact){
    const trial=aggregate(rows.filter(r=>r.compact));
    if(trial.n<2)return {level:base,why:'trial',compact:true};
    if(trial.rate===1&&trial.ms<=ref.ms&&trial.tokens<=ref.tokens&&
       (trial.ms<=ref.ms*.9||trial.tokens<=ref.tokens*.95))
      return {level:base,why:'verified',compact:true};
    return stay('baseline');
  }
  if(ref.n-ref.passes<2)return stay('baseline');
  const help=aggregate(rows.filter(r=>r.level==='balanced'));
  if(!help.n||help.n<2&&help.rate===1)return {level:'balanced',why:'trial'};
  if(help.n>=2&&help.rate===1&&help.rate>ref.rate&&(!ref.passes||
      help.ms<=ref.ms*1.25&&help.tokens<=ref.tokens*1.25))return {level:'balanced',why:'verified'};
  return stay('baseline');
}
function record(groups,ticket,pass){
  const {key,id,level,base,session,ms,tokens,recovery,validOutput,why}=ticket;
  if(typeof pass!=='boolean'||!LEVELS.includes(level)||!LEVELS.includes(base))throw Error('Invalid observation');
  const g=groups[key]??={rows:[],lessons:{},hold:false};
  if(g.rows.some(r=>r.id===id||r.session===session||ticket.sample&&r.sample===ticket.sample))return false;
  const ok=pass&&validOutput!==false;
  const baseline=aggregate(g.rows.filter(r=>r.level===base&&!r.compact));
  const excess=baseline.passes&&(ms>baseline.ms*1.5||tokens>baseline.tokens*1.5);
  if((why==='trial'||why==='verified')&&(!ok||!valid(ms)||!valid(tokens)||excess)||!ok&&ticket.used)g.hold=true;
  if(recovery&&Object.hasOwn(lessons,recovery)){
    if(ok)g.lessons[recovery]=(g.lessons[recovery]||0)+1;
    else delete g.lessons[recovery];
  }
  if(!ok&&ticket.used)delete g.lessons[ticket.used];
  g.rows.push({id,session,level,pass:ok,ms,tokens,sample:ticket.sample,compact:!!ticket.compact});
  g.rows=g.rows.slice(-24);
  if(Object.keys(groups).length>128)delete groups[Object.keys(groups)[0]];
  return true;
}

function settings(value,mode,format,shared){
  if(!value||value.level==='off')return null;
  if(!['auto',...LEVELS].includes(value.level))throw Error('请选择有效的执行强度。');
  const {files,fields}=delivery.contract(value.files);
  if(files.length&&(mode!=='read-only'||format||shared))throw Error('文件清单只支持只读文本对话，请关闭网页和文档导出。');
  if(value.pack===true&&(mode!=='read-only'||format||shared))throw Error('材料压缩仅支持只读文本对话。');
  return {files,fields,minutes:require('./turn-budget.cjs').minutes(value.minutes),sampling:value.sampling===true,pack:value.pack===true,rules:verification.parseRules(value.rules,files),level:value.level,repair:files.length>0&&value.repair===true,lessons:value.lessons===true};
}
function plan(task,options,text,groups){
  const {files}=options;
  const category=family(text,files);
  const base='lite';
  const compactOK=files.length===1&&/\.json$/i.test(files[0])&&!options.rules?.length&&
    !Object.keys(options.fields||{}).length&&task.mode==='read-only'&&!text.includes('<<<FILE ');
  const bucket=text.length<1800?'short':text.length<8000?'medium':'long';
  // R1 observations and different contracts must never license intervention.
  const key=hash(['r2',task.provider,task.model,task.effort,task.apiBinding,task.mode,category,
    bucket,files,options.repair,options.fields||{},options.rules||[],compactOK,...(options.pack?[true]:[]),...(options.minutes?[options.minutes]:[]),...(options.sampling?['sampling']:[])]);
  const session=task.id?hash(task.id):null;
  const sample=hash([key,text.trim()]);
  const g=groups?.[key];
  const repeat=g?.rows.some(r=>r.session===session||r.sample===sample)===true;
  const decision=options.level!=='auto'?{level:options.level,why:'manual'}:
    repeat?{level:base,why:'repeat'}:choose(g,base,compactOK);
  const {level,why,compact=false}=decision;
  const trained=!repeat&&options.lessons===true&&options.level==='auto'&&!g?.hold?Object.keys(g?.lessons||{})
    .filter(k=>Object.hasOwn(lessons,k)&&g.lessons[k]>=2):[];
  return {id:randomUUID(),key,session,sample,minutes:options.minutes,base,level,why,category,trained,compact,
    seen:g?.rows.length||0,repeat,frontier:frontier((g?.rows||[]).filter(r=>!r.compact))};
}
function guidance(p,files,fields){
  if(p.compact)return '\n\nReturn only the JSON value for '+files[0]+'. No Markdown.';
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
  return 'Correct the preceding delivery once. The local delivery check found '+check.issues.slice(0,12).join(', ')+
    '. '+(learned?lessons[failure]+' ':'')+'Keep correct content. Return the complete replacement from the same evidence. No tools or external actions.'+delivery.instruction(files,fields);
}
function summary(p,progress){
  return {id:p.id,...(p.minutes?{minutes:p.minutes,nudge:p.nudge,expired:!!p.expired,nearLimit:!!p.nearLimit}:{}),level:p.level,why:p.why,packing:p.packing,compact:p.compact,restored:p.restored,format:p.format,verification:p.verification,retained:p.retained,category:p.category,learned:!!p.used,seen:p.seen,
    frontier:p.frontier,...progress,checks:p.checks,valid:p.validOutput,attempts:p.attempts,recovery:p.recovery,
    fixed:p.fixed,blocked:p.blocked,unmetered:p.unmetered,ms:p.ms,rateable:!!p.rateable,pass:p.pass};
}
const limits={lite:{tools:8,ms:120000,tokens:24000},balanced:{tools:18,ms:240000,tokens:48000},
  heavy:{tools:32,ms:480000,tokens:96000}};
function resultKey(args,body){
  if(!args||!body)return;
  try{
    const encoded=JSON.stringify([args,body]);
    if(encoded.length<=256*1024)return hash(encoded);
  }catch{/* Unavailable evidence only changes the observation count. */}
}
module.exports={Progress,resultKey,sessionKey:hash,levels:LEVELS,limits,settings,plan,guidance,correction,summary,reason,record,frontier,choose,aggregate};
