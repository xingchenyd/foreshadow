'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {finishUsage,addUsage,standard}=require('../usage.cjs');

function fresh(provider='codex'){
  return {provider,model:'gpt-6.3-astra',messages:[{text:'do not copy personal data'}],status:'completed',elapsedMs:50};
}
const turn={input:2000,cached:1000,output:25};

test('only 24 numeric receipts remain in view while complete totals survive a reload',()=>{
  const task=fresh();
  for(let i=0;i<68;i++){
    const job={task};
    task.usage=null;
    addUsage(job,turn);
    finishUsage(job);
  }
  const m=JSON.parse(JSON.stringify(task.meter));
  assert.equal(m.rows.length,24);
  assert.equal(m.rows[0].n,45);
  assert.equal(m.turns,68);
  assert.equal(m.sums.input,136000);
  assert.equal(m.sums.standard,15.98);
  assert.equal(m.sums.total,137700);
  assert.equal(m.sums.requests,null);
  assert.doesNotMatch(JSON.stringify(m),/personal|gpt|codex/);
});

test('duplicate accounting is avoided when cache and thinking are independent Google counters',()=>{
  const task=fresh('agy'),job={task};
  addUsage(job,{...turn,cached:17000,responses:1,thinking:9,total:2025});
  finishUsage(job);
  assert.equal(task.meter.sums.total,2025);
  assert.equal(task.meter.sums.cached,17000);
  assert.equal(task.meter.sums.standard,null);
  assert.equal(standard(task),null);
});
test('missing counters and interruptions do not create fabricated totals',()=>{
  const task=fresh(),job={task};
  addUsage(job,turn);
  addUsage(job,{input:600,output:22});
  assert.equal(standard(task),null);
  finishUsage(job);
  assert.equal(task.meter.sums.total,2647);
  assert.equal(task.meter.sums.cached,null);
  task.status='interrupted';
  finishUsage({task});
  assert.equal(task.meter.sums.total,null);
  assert.equal(task.meter.reported,1);
  task.status='completed';
  task.usage=turn;
  finishUsage({task});
  assert.equal(task.meter.sums.total,null);
  assert.equal(task.meter.reported,2);
  assert.equal(task.meter.rows[2].total,2025);
});
test('an API turn with fewer usage reports than requests retains attempts only',()=>{
  const task=fresh('api'),job={task};task.requests=2;
  addUsage(job,turn);
  finishUsage(job);
  assert.equal(task.meter.sums.requests,2);
  assert.equal(task.meter.sums.total,null);
  assert.equal(task.meter.reported,0);
  assert.equal(task.meter.sums.standard,null);
});

test('cache reads have a distinct share of input and of estimated credits',()=>{
  const {cacheCost}=require('../usage.cjs');
  const task=fresh();
  task.usage={input:17702,cached:14848,output:366};
  finishUsage({task});
  assert.deepEqual(cacheCost(task),{turn:{input:17702,cached:14848,share:.14848,total:1.08528},sum:null});
  for(const [input,cached,output] of [[20027,17699,413],[21884,20024,317],[22396,21881,446]]){
    task.usage={input,output,cached};
    finishUsage({task});
  }
  const totals=cacheCost(JSON.parse(JSON.stringify(task)));
  assert.deepEqual(totals.turn,{input:22396,cached:21881,share:.21881,total:.76781});
  assert.deepEqual(totals.sum,{input:82009,cached:74452,share:.74452,total:3.79792});
  assert.equal((100*totals.sum.cached/totals.sum.input).toFixed(1),'90.8');
  assert.equal((100*totals.sum.share/totals.sum.total).toFixed(1),'19.6');
  task.meter.sums.standard=.77;
  assert.equal(cacheCost(task).sum,null);
  assert.equal(cacheCost({...task,provider:'api'}),null);
  assert.equal(cacheCost({...task,provider:'agy'}),null);
  assert.equal(cacheCost({...task,model:'other'}),null);
});

test('missing prices never become an apparent zero cache share',()=>{
  const {cacheCost}=require('../usage.cjs');
  const task=fresh();
  assert.equal(cacheCost(null),null);
  for(const usage of [null,{input:1,output:2},{input:1,cached:2,output:1},{input:0,cached:0,output:1}]){
    assert.equal(cacheCost({...task,usage}),null);
  }
  task.status='interrupted';task.usage=turn;
  finishUsage({task});
  assert.equal(cacheCost(task),null);
  task.status='completed';task.usage={input:100,cached:0,output:0};
  finishUsage({task});
  assert.deepEqual(cacheCost(task),{turn:{input:100,cached:0,share:0,total:.02},sum:null});
});
