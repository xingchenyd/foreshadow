'use strict';
// Offline, paired policy review. Only fixed actions already present in the
// runtime are eligible. Never imports traces as code or changes user settings.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {aggregate}=require('../../desktop/execution.cjs');
const actions=['none','repair','learned'];
const reasons=['missing','table','json','framing','read','loop','stable','other'];
const positive=x=>Number.isFinite(x)&&x>0;
function validate(rows){
  assert(Array.isArray(rows)&&rows.length>0&&rows.length<=60000,'Expected paired outcomes');
  const seen=new Set(),partitions=new Map(),pairs=new Map();
  for(const row of rows){
    const {project,instance,split,arm,failure,pass,ms,tokens}=row;
    assert(['train','validation','test'].includes(split)&&actions.includes(arm)&&reasons.includes(failure));
    for(const id of [project,instance])assert(typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id));
    assert(typeof pass==='boolean'&&positive(ms)&&positive(tokens),'Invalid or unmetered outcome');
    if(partitions.has(project))assert.equal(partitions.get(project),split,'Project leakage');
    partitions.set(project,split);
    const id=project+'/'+instance;
    assert(!seen.has(id+'/'+arm),'Duplicate outcome');seen.add(id+'/'+arm);
    if(!pairs.has(id))pairs.set(id,{});
    const group=pairs.get(id);
    group[arm]=row;
  }
  const all=[...pairs.values()];
  for(const g of all){
    assert(actions.every(k=>g[k]&&g[k].failure===g.none.failure),'Unpaired task or changed prefix');
  }
  return all;
}
function compare(pairs,reference,trial){
  assert(pairs.length,'Empty partition');
  const before=pairs.map(p=>p[reference]),after=pairs.map(p=>p[trial]);
  const repaired=pairs.filter(p=>!p[reference].pass&&p[trial].pass).length;
  const broken=pairs.filter(p=>p[reference].pass&&!p[trial].pass).length;
  const a=aggregate(before),b=aggregate(after);
  const savings=a.tokens&&b.tokens&&b.tokens<=a.tokens&&b.ms<=a.ms&&
    (b.tokens<=.9*a.tokens||b.ms<=.9*a.ms);
  const budget=!a.passes||b.tokens<=1.25*a.tokens&&b.ms<=1.25*a.ms;
  // Improvements must include a stable control and a genuine failure.
  const coverage=before.some(x=>x.pass)&&before.some(x=>!x.pass);
  const promote=!!(coverage&&!broken&&budget&&(repaired||savings));
  return {reference,trial,repaired,broken,before:a,after:b,promote};
}
function diagnose(rows){
  const pairs=validate(rows);
  const split=k=>pairs.filter(p=>p.none.split===k);
  const train=split('train'),validation=split('validation');
  const failures=Object.fromEntries(reasons.map(k=>[k,train.filter(p=>!p.none.pass&&p.none.failure===k).length]));
  const candidates=[];
  let selected='none';
  // Compare the extra cost of lessons with the best simpler treatment.
  for(const trial of actions.slice(1)){
    const discovery=compare(train,selected,trial);
    const assessment=compare(validation,selected,trial);
    candidates.push({discovery,assessment});
    if(discovery.promote&&assessment.promote)selected=trial;
  }
  // Freeze before opening the test partition. A regression can only
  // withdraw this recommendation. Do not search for another winner here.
  const holdout=split('test');
  const audit=compare(holdout,'none',selected);
  const rollback=selected!=='none'&&!audit.promote;
  return {failures,candidates,selected,audit,rollback,recommendation:rollback?'none':selected,
    holdout:{fixed:compare(holdout,'none','repair'),increment:compare(holdout,'repair','learned')}};
}
if(require.main===module)console.log(JSON.stringify(diagnose(JSON.parse(fs.readFileSync(process.argv[2],'utf8'))),null,2));
module.exports={validate,compare,diagnose};
