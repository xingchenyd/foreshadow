'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createStream}=require('../stream.cjs');
const {transcriptUpdates}=require('../ui/stream.js');
const {Workbench}=require('../workbench.cjs');
const {Workspace}=require('../workspace.cjs');

function harness() {
  const pending=[],frames=[];
  let calls=0,view,resolve,recoveries=0;
  const task={id:'task',messages:[{role:'user',text:'hello'}]};
  const full={activeId:task.id,messages:task.messages,busy:true};
  const state=()=>{calls++;return structuredClone(full);};
  const receive=transcriptUpdates({
    getState:()=>{recoveries++;return new Promise(cb=>resolve=cb);},
    current:()=>view,render:v=>view=v,append:(v,i)=>{assert.equal(i,v.messages.length-1);view=v;},fail:assert.fail
  });
  const stream=createStream({getState:state,send:f=>{frames.push(f);receive(f);},schedule:f=>pending.push(f)});
  function flush(){assert.equal(pending.length,1);pending.shift()();}
  return {task,full,frames,stream,flush,receive,resolve:value=>resolve(value),
    get view(){return view;},get calls(){return calls;},get recoveries(){return recoveries;}};
}

test('only the streamed suffix crosses the bridge after a stable snapshot, with a full snapshot on completion',()=>{
  const h=harness(), {task,stream,flush,frames}=h;
  task.messages.unshift(...Array.from({length:160},()=>({role:'user',text:'a'.repeat(4096)})));
  stream.update();flush();
  const last={role:'assistant',text:'start'};
  task.messages.push(last);
  stream.text(task);flush();
  const previous=h.view;
  for(let i=0;i<100;i++){
    for(const part of ['表','\n','**a**','😀']){last.text+=part;stream.text(task);}
    flush();
  }
  assert.equal(previous.messages.at(-1).text,'start');
  assert.equal(h.calls,2);
  assert.equal(h.recoveries,0);
  assert.deepEqual(h.view,h.full);
  assert(frames.slice(2).every(frame=>frame.type==='assistant-text'&&JSON.stringify(frame).length<160));
  stream.text(task);flush();
  assert.equal(frames.length,102);
  h.full.busy=false;stream.text(task);stream.update();stream.text(task);flush();
  assert.deepEqual(h.view,h.full);
  assert.equal(h.calls,3);
});

test('a redaction, interleaved tool or task switch requires a fresh snapshot',()=>{
  const h=harness(), {task,stream,flush}=h;
  const last={role:'assistant',text:'notice'};
  task.messages.push(last);
  stream.update();flush();
  last.text='[已隐藏]';stream.text(task);flush();
  assert.deepEqual(h.view,h.full);
  task.messages.push({role:'tool',id:1},{role:'assistant',text:'new'});
  stream.text(task);flush();
  assert.equal(h.calls,3);
  stream.text(task);
  h.full.activeId='other';
  h.full.messages=[];
  stream.update();flush();
  assert.deepEqual(h.view,h.full);
  assert.equal(h.recoveries,0);
});

test('renderer can join midstream and stale recovery cannot overwrite navigation',async()=>{
  const h=harness();
  const patch={type:'assistant-text',id:'task',index:1,offset:3,append:' text'};
  h.receive(patch);h.receive(patch);
  assert.equal(h.recoveries,1);
  h.resolve({...h.full,messages:[...h.task.messages,{role:'assistant',text:'abc'}]});
  await Promise.resolve();
  h.receive(patch);
  assert.equal(h.view.messages.at(-1).text,'abc text');
  h.receive(patch);
  assert.equal(h.recoveries,2);
  const next={activeId:'other',messages:[],busy:false};
  h.receive(next);
  h.resolve(h.full);
  await Promise.resolve();
  assert.deepEqual(h.view,next);
});

test('the workbench skips invisible output without suppressing task state changes',()=>{
  const seen=[];
  const wb=Object.create(Workbench.prototype);
  wb.options={stream:t=>seen.push(t.id),update:()=>seen.push('all')};
  const w=wb.active=new Workspace({history:{tasks:[{id:'a'}]},invalidate:t=>t?wb.stream(t):wb.notify()});
  w.activeId='a';w.getState=()=>assert.fail('no eager view construction');
  w.notify({id:'hidden'});w.notify(w.current);w.notify();
  assert.deepEqual(seen,['a','all']);
});
