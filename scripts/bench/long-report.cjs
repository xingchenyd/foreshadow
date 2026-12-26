'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {audit,verifyReceipt}=require('./tb-audit.cjs');
const {plan,key,controller,policy}=require('./long-live.cjs');
const {groupRows,render}=require('./long-view.cjs');
const {cases}=require('./journey-cases.cjs');
const lock=require('./tb-lock.json');
const {models}=require('../../desktop/terminal.cjs');
const dest=path.resolve(__dirname,'../../docs/agent-v2');
const digest=s=>createHash('sha256').update(s).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const round=n=>Number.isFinite(n)?Number(n.toFixed(3)):null;
const total=(rows,f)=>rows.reduce((n,r)=>n+f(r),0);
const count=(rows,f)=>rows.filter(f).length;
const strict=r=>r.pass&&r.stop==='done'&&r.ms<=r.budget;
const expected=[
  ...plan(Object.keys(lock.tasks),'tb',1),...plan(Object.keys(lock.tasks),'tb',2),...plan(Object.keys(lock.tasks),'tb',3),
  ...['journey','reset','pressure'].flatMap(s=>plan(cases.map(c=>c.id),s,1))
];
function identicalKeys(rows){
  assert.deepEqual(rows.map(key).sort(),expected.map(key).sort(),'Missing, duplicate or unplanned trial');
}
function check(r){
  assert.equal(r.controller,controller);
  assert.equal(r.model,models[r.provider]);
  const task=r.suite==='tb'?lock.tasks[r.id]:cases.find(c=>c.id===r.id);
  const goalHash=r.suite==='tb'?task.files['instruction.md']:digest(task.instruction);
  assert.equal(r.goalHash,goalHash);
  const {budget,maxTurns,resetAfter}=policy(r,task);
  assert.equal(r.budget,budget);
  assert.equal(r.maxTurns,maxTurns);
  assert.equal(r.sends,r.rows.length);
  assert(r.sends<=maxTurns);
  assert(r.forced===0||r.forced===1&&resetAfter===2&&r.commands>=2);
  assert(r.restarts>=r.forced&&r.restarts-r.forced<=(r.arm==='guard'?1:0));
  assert.equal(r.completed,r.stop==='done');
  assert.equal(r.errors,count(r.rows,t=>Number.isInteger(t.exit)&&t.exit!==0));
  assert.equal(r.commands,count(r.rows,t=>Number.isInteger(t.exit)));
  assert.equal(r.reported,total(r.rows,t=>t.tokens??0));
  assert.equal(r.tokens,r.rows.length&&r.rows.every(t=>Number.isInteger(t.tokens))?r.reported:null);
  assert.equal(r.repeats,count(r.rows,t=>t.loop));
  assert.equal(r.malformed,count(r.rows,t=>t.invalid));
  for(const t of r.rows){
    assert(Object.keys(t).every(k=>['ms','tokens','error','credits','nativeTools','exit','shellMs','cut','timed','loop','invalid'].includes(k)));
    assert(Number.isInteger(t.ms)&&t.ms>=0);
  }
  if(r.suite==='tb'){
    const {verifier,pass,gradeMs,...exec}=r;
    const grade={...verifier,pass,ms:gradeMs};
    verifyReceipt(r,controller,exec,grade,{...exec,pass,gradeMs});
  }
}
function collect(root){
  const p=read(path.join(root,'plan.json'));
  assert.equal(p.sealed,true);assert.equal(p.controller,controller);identicalKeys(p.tasks);
  audit(root);
  const dir=path.join(root,'private');
  assert.deepEqual(fs.readdirSync(dir).sort(),p.tasks.map(key).sort());
  const rows=p.tasks.map(t=>{
    const folder=path.join(dir,key(t));
    assert(!fs.existsSync(path.join(folder,'infra.txt')));
    const r=read(path.join(folder,'result.json')),grade=read(path.join(folder,'grade.json'));
    assert.equal(key(r),key(t));
    assert.deepEqual(r,{...read(path.join(folder,'execution.json')),pass:grade.pass,gradeMs:grade.ms});
    if(t.suite==='tb'){
      const {pass,ms,...verifier}=grade;
      r.verifier=verifier;
    }else{
      assert(!/TimeoutExpired|No such container|OCI runtime exec failed/.test(grade.detail||''),'Investigate verifier '+key(t));
    }
    check(r);
    return r;
  });
  return {version:'2.0.2',revision:lock.revision,controller,fixtureHash:digest(JSON.stringify(cases)),rows};
}
// Repeated attempts for a task are one cluster. Both policies use the
// same resampled cluster indices, including their timeouts and failures.
function paired(pairs,fn){
  const ids=[...new Set(pairs.map(p=>p.id))].sort();
  const effects=ids.map(id=>{
    const cluster=pairs.filter(p=>p.id===id);
    return total(cluster,p=>Number(fn(p.guard))-Number(fn(p.base)))/cluster.length;
  });
  let seed=1357911;
  const sample=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return Math.floor(seed/4294967296*ids.length);};
  const values=Array.from({length:10000},()=>100*total(ids,()=>effects[sample()])/ids.length).sort((a,b)=>a-b);
  const point=100*total(effects,x=>x)/ids.length;
  const nonzero=effects.filter(Boolean).length;
  return {pp:round(point),ci95:[round(values[249]),round(values[9749])],informativeTasks:nonzero};
}
function overview(rows){
  const ok=count(rows,r=>r.pass),n=rows.length,ms=total(rows,r=>r.ms);
  const allTurns=rows.flatMap(r=>r.rows);
  const timed=rows.filter(r=>r.stop==='deadline'),afterError=rows.filter(r=>r.errors>0),forced=rows.filter(r=>r.forced);
  return {n,ok,strict:count(rows,strict),deadline:timed.length,deadlinePass:count(timed,r=>r.pass),
    deadlineFail:count(timed,r=>!r.pass),pending:count(rows,r=>r.pending),turnCap:count(rows,r=>r.stop==='turns'),
    stops:Object.fromEntries([...new Set(rows.map(r=>r.stop))].sort().map(k=>[k,count(rows,r=>r.stop===k)])),
    withShellErrors:afterError.length,passWithErrors:count(afterError,r=>r.pass),
    forced:forced.length,forcedPass:count(forced,r=>r.pass),reopens:total(rows,r=>r.restarts-r.forced),
    repeats:total(rows,r=>r.repeats),urgent:total(rows,r=>r.urgent),ms,msPerPass:ok?round(ms/ok):null,
    sends:allTurns.length,missingMeter:count(allTurns,t=>t.tokens===null),reported:total(rows,r=>r.reported),
    nativeTools:total(allTurns,t=>t.nativeTools||0),commands:total(rows,r=>r.commands),
    shellCut:count(allTurns,t=>t.cut),shell124or137:count(allTurns,t=>t.timed),
    setup:total(rows,r=>r.setupMs),verifier:total(rows,r=>r.gradeMs)};
}
const change=(a,b)=>a>0?round(100*(b/a-1)):null;
function summary(data){
  assert.equal(data.controller,controller);
  assert.equal(data.revision,lock.revision);
  assert.equal(data.fixtureHash,digest(JSON.stringify(cases)));
  identicalKeys(data.rows);data.rows.forEach(check);
  const {groups,unmatched}=groupRows(data);
  assert.equal(unmatched,0);
  assert.equal(groups.length,8);
  const reports=data.rows.filter(r=>r.verifier).map(r=>r.verifier.reportHash);
  assert.equal(reports.length,new Set(reports).size);
  return {total:overview(data.rows),groups:groups.map(g=>{
    const {pairs,provider,suite,counts}=g;
    const a=overview(pairs.map(p=>p.base)),b=overview(pairs.map(p=>p.guard));
    const allMeter=pairs.filter(p=>Number.isInteger(p.base.tokens)&&Number.isInteger(p.guard.tokens));
    const at=total(allMeter,p=>p.base.tokens),bt=total(allMeter,p=>p.guard.tokens);
    const breakdown=[...new Set(pairs.map(p=>p.id))].sort().map(id=>{
      const items=pairs.filter(p=>p.id===id);
      return {id,n:items.length,base:count(items,p=>p.base.pass),guard:count(items,p=>p.guard.pass)};
    });
    return {provider,suite,base:a,guard:b,delta:paired(pairs,r=>r.pass),strictDelta:paired(pairs,strict),
      deadlineDelta:paired(pairs,r=>r.stop==='deadline'),wins:counts.gain,losses:counts.loss,
      timePct:change(a.ms,b.ms),timePerPassPct:a.ok&&b.ok?change(a.msPerPass,b.msPerPass):null,
      metered:allMeter.length,baseTokens:at,guardTokens:bt,tokenPct:change(at,bt),breakdown};
  })};
}
if(require.main===module){
  const [op,arg]=process.argv.slice(2);
  const dataFile=path.join(dest,'r3-trials.json'),summaryFile=path.join(dest,'r3-summary.json');
  if(op==='--collect'&&path.isAbsolute(arg)){
    const data=collect(arg);
    const report=summary(data);
    // No prompts, commands, outputs, provider account IDs, paths or environment logs.
    const json=JSON.stringify(data);
    assert(!/Users[\\/]|Foreshadow-2\.0-R3|\w+@\w+|secret|bearer |https?:\/\//i.test(json));
    fs.writeFileSync(dataFile,json+'\n');
    fs.writeFileSync(summaryFile,JSON.stringify(report,null,2)+'\n');
    fs.writeFileSync(path.join(arg,'Foreshadow-2.0.2-Trials.html'),render(data));
  }else assert.equal(op,'--check');
  const result=summary(read(dataFile));assert.deepEqual(result,read(summaryFile));
  console.log(JSON.stringify(result.total));
  for(const g of result.groups)console.log(g.provider,g.suite,g.base.ok,g.guard.ok,g.delta,g.timePct,g.tokenPct,g.metered);
}
module.exports={overview,paired,check,collect,summary,expected,identicalKeys};
