'use strict';
// Offline preparation costs on the first question of every selected SCBench
// book. No model, sleep or simulated typing. Keep the full preparation time
// separate from the interval following submission.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {advance}=require('./live.cjs');
const {cases}=require('./selection.json');
const hash=s=>createHash('sha256').update(s).digest('hex');
const us=start=>Math.round((performance.now()-start)*1000);
const modes=['demand','ready','immediate'];
const orders=['012','120','201','210','102','021'];
const ids=cases.S.map(i=>'S'+i);

async function one({materials,text},mode) {
  const {Preparation}=require('../../desktop/preparation.cjs');
  const {prepareTurn}=require('../../desktop/deliverables.cjs');
  const {Planner}=require('../../desktop/anticipation.cjs');
  const before=performance.now();
  const draft=mode==='demand'?null:new Preparation();
  draft?.stage(materials,'');
  const staged=draft?.jobs.size??0;
  if(mode==='ready')await Promise.all([...draft.jobs.values()].map(job=>job.promise));
  const preUs=draft?us(before):0;
  const start=performance.now();
  try {
    const inputs={query:text,preparation:draft?.claim(),...prepareTurn(materials,'','codex',null,text,true)};
    const planner=new Planner({inputs,task:{provider:'codex',model:'gpt-6.3-astra',status:'completed',messages:[]},
      history:[],seen:new Map(),signal:new AbortController().signal});
    const original=text+inputs.instructions;
    const result=await planner.prepare(original);
    const submitUs=us(start);
    const prompt=result?.prompt||original;
    planner.finish();
    const metric=planner.trace.prepared?.[0];
    return {sha:hash(prompt),preUs,submitUs,staged,used:Number(!!metric),early:Number(!!metric?.early),
      buildUs:metric?Math.round((metric.buildMs??metric.workerMs)*1000):null,waitUs:metric?Math.round(metric.waitMs*1000):null};
  } finally {
    draft?.close();
  }
}
function verify(data) {
  const results=[];
  assert.deepEqual(data.map(r=>r.id),ids);
  for(const mode of modes){
    const time=orders.map(()=>0),prep=time.slice(),cost=time.slice();
    let staged=0,hits=0,early=0;
    for(const row of data){
      assert.match(row.sha,/^[a-f0-9]{64}$/);
      assert.equal(row[mode].length,orders.length);
      for(const [p,r] of row[mode].entries()){
        assert.equal(r.sha,row.sha);
        for(const k of ['preUs','submitUs','staged','used','early'])assert(Number.isSafeInteger(r[k])&&r[k]>=0);
        assert(r.early<=r.used&&r.used<=r.staged&&r.staged<=1);
        if(mode==='demand')assert(!r.staged&&!r.preUs);
        if(mode==='ready')assert.equal(r.used,r.early);
        time[p]+=r.submitUs;prep[p]+=r.preUs;cost[p]+=r.submitUs+r.preUs;
        staged+=r.staged;hits+=r.used;early+=r.early;
      }
    }
    const medianMs=a=>{const sorted=[...a].sort((a,b)=>a-b);return (sorted[2]+sorted[3])/2000;};
    results.push({mode,staged,hits,early,preMs:medianMs(prep),submitMs:medianMs(time),allMs:medianMs(cost)});
  }
  console.table(results);
}
async function main(){
  const name='preparation.json';
  if(process.argv[2]==='--check'){
    const current=require(path.join(__dirname,'../../docs',name));
    const initial=require('../../docs/preparation-before.json');
    assert.deepEqual(current.map(r=>r.sha),initial.map(r=>r.sha));
    console.log('Initial prototype, ca5a578');
    verify(initial);
    console.log('Incremental preparation');
    verify(current);
    return;
  }
  const data=ids.map(id=>({id,demand:[],ready:[],immediate:[]}));
  const inputs=ids.map(id=>advance(id+'-on-1',[],'codex'));
  for(const mode of modes)await one(inputs[0],mode);
  for(let p=0;p<orders.length;p++){
    for(const [i,job] of inputs.entries())for(const code of orders[(p+i)%orders.length]){
      const mode=modes[code],row=data[i];
      const result=await one(job,mode);
      row.sha??=result.sha;
      assert.equal(result.sha,row.sha,row.id+' changed the model prompt');
      row[mode].push(result);
    }
    console.log('pass',p+1);
  }
  verify(data);
  fs.writeFileSync(name,JSON.stringify(data)+'\n',{flag:'wx'});
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
