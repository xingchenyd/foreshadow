'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validate,summarize,totals}=require('./r2-report.cjs');
const rows=require('../../docs/agent-v2/r2-trials.json');

test('all study receipts are unique and only the four known intact drafts avoid a model send',()=>{
  validate(rows);
  assert.equal(rows.filter(r=>!r.sends).length,4);
  assert(rows.filter(r=>!r.sends).every(r=>r.pass&&r.arm==='gated'));
  for(const p of ['codex','agy']){
    const items=rows.filter(r=>r.provider===p);
    assert.equal(items.length,120);
    assert.equal(items.filter(r=>r.kind==='train').length,16);
    assert.equal(items.filter(r=>r.kind==='test'&&r.arm==='sequence').length,16);
  }
});
test('privacy, missing records, mismatched tasks and unreported costs fail closed',()=>{
  for(const change of [
    data=>{data[1].artifacts={};},data=>{data[0].id=data[1].id;},data=>data.pop(),
    data=>{data[4].ms=null;},data=>{data.find(r=>r.kind==='test').seen=400;},
    data=>{data.find(r=>r.sends===0).tokens=77;}
  ]){
    const data=structuredClone(rows);
    change(data);
    assert.throws(()=>validate(data));
  }
});
test('the learning comparison shares exactly one cold and one frozen control with the other tables',()=>{
  const data=summarize(rows);
  for(const [provider,results] of Object.entries(data)){
    assert.deepEqual(results.learn.a,results.series.a);
    assert.deepEqual(results.learn.b,results.transfer.b);
    assert.deepEqual(results.series.b,totals(rows.filter(r=>r.provider===provider&&r.arm==='sequence')));
    assert.equal(results.public.a.n,6);assert.equal(results.repair.a.n,8);
    assert.equal(results.packing.a.n,6);assert.equal(results.learn.b.n,16);
    for(const pair of Object.values(results)){
      for(const name of ['ms95','tokens95']){
        assert(pair[name].every(Number.isFinite));assert(pair[name][0]<=pair[name][1]);
      }
    }
  }
});
