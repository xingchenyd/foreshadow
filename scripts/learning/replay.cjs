'use strict';
// Retrospective stress test of the adoption gate, not a hardware benchmark.
// Each whole conversation is one choice, unlike the live turn-level policy.
// Feed the adjudicator only the selected arm. Both arms, including failed
// runs, are kept separately for evaluation. Never seed any user's preferences.
const assert=require('node:assert/strict');
const {readRuns,comparisons}=require('../expanded/report.cjs');
const {recordTurn,turnPlan}=require('../../desktop/utility.cjs');
const families={S:'SCBench',F:'ConvFinQA',T:'tau2 retail',G:'GDPval',W:'SWE-bench'};
const sum=rows=>Object.fromEntries(['ms','tokens','correct','checks'].map(k=>
  [k,rows.reduce((s,r)=>s+r[k],0)]));
function replay(runs,provider,{legacy=false}={}){
  const pairs=comparisons(runs.filter(r=>families[r.id[0]]),provider);
  assert.equal(pairs.length,60);
  const selected=[],base=[],alternatives=[],familiesOut=[];
  for(const [type,name] of Object.entries(families)){
    const block=pairs.filter(p=>p.id[0]===type);
    const groups={},out=[];
    const task={rootBinding:name,provider,model:'archived',mode:'read-only'};
    // Hypothetical switch between the old suite's entire on/off
    // configurations, using the same gates but one bucket per family.
    const inputs={pool:{},attachments:[{name:'study',chars:1}]};
    let n=0;
    for(const pair of block){
      const plan=turnPlan(task,inputs,true,groups,++n);
      const r=plan.action==='preview'?pair.left:pair.right;
      recordTurn(groups,plan,{session:pair.id+'-'+pair.rep,ms:r.ms,tokens:r.tokens,
        credits:r.credits,ok:true,pass:!!r.passed,reads:r.reads},n);
      // Reproduce the archived 0.12.1 reset only in its historical report.
      if(legacy){
        const rows=groups[plan.key].rows;
        if(rows.length===16&&rows.every(r=>r.action==='default'))delete groups[plan.key];
      }
      out.push({action:plan.action,reason:plan.reason,identical:pair.identical,row:r});
      selected.push(r);base.push(pair.right);alternatives.push(pair.left);
    }
    familiesOut.push({name,pairs:block.length,samePrompt:block.filter(r=>r.identical).length,
      probes:out.filter(r=>r.reason==='probe').length,
      learned:out.filter(r=>r.reason==='learned').length,
      fixed:sum(block.map(r=>r.right)),simulated:sum(out.map(x=>x.row))});
  }
  return {provider,pairs:pairs.length,fixed:sum(base),off:sum(alternatives),simulated:sum(selected),families:familiesOut};
}
if(require.main===module){
  const rows=readRuns(process.argv[2]);
  console.log(JSON.stringify(['codex','agy'].map(p=>replay(rows,p)),null,2));
}
module.exports={replay};
