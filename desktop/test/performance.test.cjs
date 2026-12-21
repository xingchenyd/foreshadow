'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {turnPlan,recordTurn,assess}=require('../utility.cjs');
const {Memory}=require('../recall.cjs');
const {Workspace}=require('../workspace.cjs');
const {make}=require('../../scripts/learning/tasks.cjs');
const {canRun}=require('../../scripts/learning/pilot.cjs');
const task={provider:'codex',model:'model-unseen',effort:'high',rootBinding:'project',mode:'read-only',prefetch:'adaptive'};
const files={pool:{},query:'Fix @bug.js from @tests.csv'};
const tools={query:'Explore the repository'};
const table={pool:{},attachments:[{name:'list.csv',included:12000,chars:15000}]};
function step(groups,options={}){
  const plan=turnPlan(options.task||task,options.inputs||files,true,groups,options.now??1);
  const g=groups[plan.key];
  const session='task-'+(g?.count||0);
  const small=plan.action!=='default';
  const value=small?700:1000;
  const row={ms:value,tokens:value,reads:2,ok:true,pass:true,session,...options.row};
  recordTurn(groups,plan,row,options.now??1);
  return plan;
}
function setup(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fs-history-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:2}));
  const vault={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
  const memory=new Memory(root,vault);
  function action(action,options={},current){return memory.action({action,cwd:root,global:'',project:'',...options},root,[],current);}
  return {root,vault,memory,action};
}

test('new models can learn from four rated sessions without a model-specific preset',()=>{
  for(const provider of ['codex','api','agy']){
    const groups={},options={task:{...task,provider}};
    const plans=Array.from({length:5},()=>step(groups,options));
    assert.deepEqual(plans.map(p=>p.action),['default','compact','compact','default','compact']);
    assert.equal(plans[4].reason,'learned');
    assert.equal(step(groups,{...options,now:31*86400000}).reason,'cold');
  }
});
test('probe cost, tail risks, failed tools, missing counts and quality labels all matter',()=>{
  for(const [override,expected] of [[{pass:false},'quality'],[{ok:false},'quality'],[{tokens:1600},'tail'],
    [{ms:958},'regression'],[{tokens:960},'regression'],[{credits:3},'regression'],[{pass:undefined},undefined],
    [{tokens:null},undefined],[{session:'repeat'},undefined]]){
    const groups={};
    const plan=step(groups,{row:{credits:2}});
    for(let i=0;i<2;i++)step(groups,{row:{credits:2,...override}});
    step(groups,{row:{credits:2}});
    const g=groups[plan.key];
    assert.equal(g.active,false);
    assert.equal(g.hold,expected,JSON.stringify(override));
    assert.equal(step(groups).action,'default');
  }
});
test('active choices retain controls, withdraw on recent drift and never share versions',()=>{
  const groups={};
  for(let i=0;i<12;i++)step(groups);
  assert.equal(step(groups).reason,'control');
  for(const delta of [{provider:'api'},{rootBinding:'other'},{model:'updated'},{effort:'low'},
    {mode:'workspace-write'},{apiBinding:'other'}])assert.equal(step(groups,{task:{...task,...delta}}).reason,'cold');
  for(let i=0;i<3;i++)step(groups,{row:{ms:1200}});
  assert.equal(step(groups).reason,'withdrawn');
  const g=Object.values(groups)[0];
  assert.equal(g.hold,'drift');
});
test('no new reads, actions, privileges or tool modes outside the requested scope',()=>{
  for(const inputs of [{}, {pool:{},query:'entire file @code.js'}, {...files,query:'@file.js#L2-L4'},
    {...table,pinned:true}, {...table,browsePage:true},{...table,format:'xlsx'},
    {...table,pictures:[{}]}, {...files,pool:null}, {...table,attachments:[{truncated:true}]}]){
    assert.equal(turnPlan(task,inputs,true,{}),undefined);
  }
  for(const d of [{provider:'agy'},{gitHistory:true},{prefetch:'off'},{prefetch:'smart'}]){
    assert.equal(turnPlan({...task,...d},tools,true,{}),undefined);
  }
  assert.equal(turnPlan(task,tools,false,{}),undefined);
  const groups={};
  step(groups,{inputs:tools,row:{ms:4000,hits:1}});
  assert.equal(step(groups,{inputs:tools}).reason,'observe');
  assert.equal(step(groups,{inputs:tools}).action,'balanced');
  step(groups,{inputs:table,row:{ms:4000}});
  assert.equal(step(groups,{inputs:table}).action,'preview');
});
test('profiles and samples are bounded',()=>{
  const groups={};
  for(let i=0;i<70;i++)step(groups,{task:{...task,model:'m'+i},now:i});
  assert.equal(Object.keys(groups).length,64);
  for(let i=0;i<60;i++)step(groups,{now:100+i});
  for(const g of Object.values(groups))assert(g.rows.length<=16);
});
test('opt-in, reset during execution, duplicate grading and unavailable encryption',t=>{
  const {memory,action,root,vault}=setup(t);
  const current={...task,status:'completed',id:'session',meter:{rows:[{elapsed:5,total:3000}]}};
  assert.equal(memory.startTurn(current,files,true),undefined);
  action('save',{adapt:true,project:'my preference'});
  const first=memory.startTurn(current,files,true);
  assert(!memory.startTurn({...current,id:'other'},files,true));
  action('clearPerformance');
  memory.finishTurn(first,current);
  assert.equal(action('inspect').groups,0);
  const second=memory.startTurn(current,files,true);
  memory.finishTurn(second,current);
  const id=memory.currentTurn(current).id;
  assert.throws(()=>action('grade',{id,pass:true},{...current}));
  action('grade',{id,pass:true},current);
  assert.throws(()=>action('grade',{id,pass:true},current));
  const resumed=new Memory(root,vault);
  assert.equal(resumed.startTurn(current,files,true).plan.action,'compact');
  assert(!/bug\.js|model-unseen|session"|Fix |tests\.csv/.test(JSON.stringify(resumed.data.profiles).replaceAll('"session":','')));
  const reset=action('clearPerformance');
  assert.equal(reset.project,'my preference');assert(reset.adapt);assert(!reset.groups);
  action('save',{adapt:false});
  assert(!memory.startTurn(current,files,true));
  vault.isEncryptionAvailable=()=>false;
  assert.throws(()=>action('save',{adapt:true}));
});
test('failures to save learning and interrupted or suspended turns do not teach or break a task',t=>{
  const {memory,action}=setup(t);
  action('save',{adapt:true});
  const a={...task,id:'a',status:'interrupted',meter:{rows:[{elapsed:5,total:55}]}};
  memory.finishTurn(memory.startTurn(a,files,true),a);
  a.status='completed';a.meter.rows[0].elapsed=99999;
  memory.finishTurn(memory.startTurn(a,files,true),a);
  assert.equal(action('inspect').groups,0);
  a.meter.rows[0].elapsed=5;
  memory.persist=()=>{throw Error('offline');};
  assert.doesNotThrow(()=>memory.finishTurn(memory.startTurn(a,files,true),a));
  assert(!memory.startTurn(a,files,true));
  assert(memory.fault);
});
test('opted-in reading habits are separated by model, effort and API origin',t=>{
  const {action,memory}=setup(t);
  const history=[task,{...task,model:'new'},{...task,effort:'low'},{...task,apiBinding:'other'}];
  assert.equal(memory.matchingHistory(history,task).length,4);
  action('save',{learn:true,adapt:true});
  assert.deepEqual(memory.matchingHistory(history,task),[task]);
});
test('general workspace exploration on a fresh API session changes only prefetch, no additional calls',async t=>{
  const {root,action,memory}=setup(t);
  action('save',{adapt:true});
  const starts=[],sent=[];
  const ws=new Workspace({historyFile:path.join(root,'history.json'),memory,history:{cwd:root,tasks:[]},
    update(){},createApi:(_,emit)=>({
      start:async options=>starts.push(options),
      async send(q){
        sent.push(q);
        for(let id=1;id<3;id++)for(const status of ['running','done'])emit({type:'tool',id,name:'read_file',status});
        emit({type:'context',requests:1});
        emit({type:'usage',input:1400,output:50});
        return {status:'completed',text:'verified'};
      },async close(){}
    })});
  t.after(()=>ws.close());
  ws.api={model:'third-party',protocol:'openai',endpoint:'https://example.invalid/chat/completions'};
  for(let i=0;i<2;i++){
    ws.newTask();
    ws.run({provider:'api',mode:'read-only',text:tools.query,prefetch:'adaptive'});
    await ws.pending?.done;
    assert.equal(ws.current.status,'completed');
    assert.equal(ws.current.requests,1);
  }
  assert.deepEqual(starts.map(x=>x.prefetch),['adaptive','balanced']);
  assert.deepEqual(sent,[tools.query,tools.query]);
  assert(starts.every(x=>x.model==='third-party'&&x.mode==='read-only'));
  assert.equal(Object.values(memory.data.profiles)[0].rows[0].reads,2);
});
test('local graders reject invalid edits, overselling, missing reads and unsupported actions',t=>{
  const {root}=setup(t);
  for(let i=0;i<3;i++){
    const a=make('repair',i),b=make('dispatch',i);
    const tools=[{name:'read_file',status:'done'}];
    assert(a.check(a.expected,root));
    assert(!a.check('return 1',root));
    assert(!b.check(b.expected,root,[]));
    assert(b.check(b.expected,root,tools));
    assert(!b.check('["unknown"]',root,tools));
  }
  assert(!canRun([{tokens:79000,credits:16,status:'completed'}],'dispatch'));
  assert(!canRun([{tokens:12000,credits:1,status:'interrupted'}],'repair'));
  assert(canRun([],'repair'));
});
