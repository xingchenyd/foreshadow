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
