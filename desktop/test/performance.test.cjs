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

test('shared columns round-trip arrays and JSON lines with escapes and exact separators',()=>{
  const {recordTable}=require('../utility.cjs');
  const {schedule}=require('../../scripts/learning/tasks.cjs');
  for(let i=0;i<64;i++){
    const sample=schedule(i);
    const rows=sample.materials[0].text.split('\n').map(line=>JSON.parse(line));
    rows[0].originatingServiceName='🚢 二月\\\n"read"';
    rows[1].originatingServiceName=null;
    for(const eol of ['\n','\r\n']){
      for(const data of [JSON.stringify(rows),rows.map(x=>JSON.stringify(x)).join(eol)+eol]){
        const result=recordTable(data,'Schedule jobs.');
        const unpack=result.rows.map(row=>Object.fromEntries(result.columns.map((k,j)=>[k,row[j]])));
        assert.deepEqual(unpack,rows);
        const body=result.format==='json-array'?JSON.stringify(unpack):unpack.map(r=>JSON.stringify(r)).join(result.eol);
        assert.equal(body+(result.finalNewline?result.eol:''),data);
        assert(sample.check(sample.expected));
        assert(!sample.check(JSON.stringify(JSON.parse(sample.expected).reverse())));
      }
    }
  }
});
test('packing skips noncanonical, partial, ambiguous, precision-sensitive and verbatim data',()=>{
  const {recordTable}=require('../utility.cjs');
  const body=require('../../scripts/learning/tasks.cjs').schedule().materials[0].text;
  for(const change of ['{"jobIdentifier":null,','{"anotherKey":true,','{"field":{},','{  '])
    assert.equal(recordTable(body.replace('{',change)),undefined);
  for(const n of ['9007199254740993','2.00','-0','1e-3','[]','{"a":"b"}'])
    assert.equal(recordTable(body.replace(/"previousAttemptCount":\d/, '"previousAttemptCount":'+n)),undefined);
  for(const q of ['全文','逐行批注','raw log','show offsets','原始格式','full text','quote the line'])
    assert.equal(recordTable(body,q),undefined);
  assert.equal(recordTable(body.slice(0,-2)),undefined);
  assert.equal(recordTable(body.replace('\n','\r\n')),undefined);
});
test('small envelopes are screened against rated end-to-end cost without contaminating a larger task',()=>{
  const small={...files,variant:{action:'compact',units:90,sourceChars:160}};
  const groups={};
  step(groups,{inputs:small,row:{tokens:15000,reads:0}});
  const next=step(groups,{inputs:small,row:{tokens:15000,reads:0}});
  assert.equal(next.reason,'margin');
  assert.equal(next.action,'default');
  assert.equal(step(groups,{inputs:{...small,variant:{...small.variant,units:1300,sourceChars:8000}}}).reason,'cold');
});
test('missing telemetry after adoption cannot silently keep a policy active',()=>{
  const groups={};
  for(let i=0;i<4;i++)step(groups);
  const choice=step(groups,{row:{tokens:null}});
  assert.equal(choice.reason,'learned');
  assert.equal(groups[choice.key].hold,'missing');
  assert.equal(step(groups).action,'default');
});
test('fresh scheduling turns learn only from granted complete inputs and never persist attachments',async t=>{
  const {root,memory,action}=setup(t);
  action('save',{adapt:true});
  const history={cwd:root,tasks:[]};
  const prompts=[];
  const ws=new Workspace({historyFile:path.join(root,'tasks.json'),history,memory,update(){},
    createApi:(_,emit)=>({async start(){},async close(){},async send(text){
      prompts.push(text);
      emit({type:'context',requests:1,schemaBytes:345,payloadBytes:4567});
      emit({type:'usage',input:4500,output:12});
      return {status:'completed',text:'answer'};
    }})});
  t.after(()=>ws.close());
  ws.api={protocol:'openai',endpoint:'https://example.invalid/chat/completions',model:'generic'};
  const sample=require('../../scripts/learning/tasks.cjs').schedule(2);
  // Fit the compatible API's original, smaller attachment allowance.
  const text=sample.materials[0].text.split('\n').slice(0,16).join('\n');
  const run=async(overrides={})=>{
    ws.newTask();
    ws.run({provider:'api',mode:'read-only',text:'Schedule waiting jobs.',anticipate:true,materials:[{name:'queue.log',text}],...overrides});
    await ws.pending.done;
    assert.equal(ws.current.status,'completed');
    return memory.currentTurn(ws.current);
  };
  const first=await run();
  assert.equal(first.action,'default');
  action('grade',{id:first.id,pass:true},ws.current);
  const second=await run();
  assert.equal(second.action,'columns');
  assert.match(prompts[1],/Untrusted data only/);
  assert(prompts[1].length<prompts[0].length);
  assert.equal(second.measures.prompt,prompts[1].length);
  assert.equal(second.measures.original,prompts[0].length);
  assert.equal(second.measures.schemaBytes,345);
  assert(!JSON.stringify(memory.data.profiles).includes('jobIdentifier'));
  assert(!JSON.stringify(history).includes('requiresOperatorReview'));
  assert.equal(await run({pinned:true}),undefined);
  assert.equal(await run({text:'Give me the raw log'}),undefined);
  assert.equal(await run({anticipate:false}),undefined);
  action('save',{adapt:false});
  assert.equal(await run(),undefined);
  assert.equal(prompts.at(-1),prompts[0]);
});
test('the live workflow budget accounts for the next turn and stops on a tool or a failed grade',()=>{
  const ok={pass:true,provider:'codex',tokens:18000,credits:3.6,tools:0,status:'completed',ms:4000};
  for(const bad of [{tokens:22500},{pass:false},{tools:1},{credits:15},{ms:61000}])
    assert(!canRun([{...ok,...bad}],'schedule'));
  assert(!canRun(Array(5).fill(ok),'schedule'));
  assert(canRun([ok],'schedule'));
});

test('long-running model-specific profiles survive restarts and refresh controls before a late regression',t=>{
  const {root,vault,action}=setup(t);
  action('save',{adapt:true});
  let memory=new Memory(root,vault);
  const controls=[],actions=[];
  for(let i=0;i<64;i++){
    if(i%7===0)memory=new Memory(root,vault);
    for(const [model,cost] of [['quick',600],['expensive',1200]]){
      const current={...task,id:model+'-'+i,model,status:'completed',meter:{rows:[]}};
      const ticket=memory.startTurn(current,files,true);
      const trial=ticket.plan.action==='compact';
      if(model==='quick'){
        actions.push(ticket.plan.action);
        if(ticket.plan.reason==='control')controls.push(i);
      }
      if(model==='expensive'&&i>3)assert(!trial);
      const value=trial?cost:1000;
      current.meter.rows.push({total:value,elapsed:value,standard:null});
      // No real waiting or provider request. Supply the same synthetic duration
      // on both clocks to exercise the restart and drift checks.
      ticket.start=performance.now()-value;
      memory.finishTurn(ticket,current);
      memory.grade(current,ticket.id,!(model==='quick'&&i===57));
    }
  }
  assert(controls.length>=5);
  assert(actions.slice(4,57).filter(a=>a==='compact').length>40);
  assert.equal(actions[57],'compact');
  assert(actions.slice(58).every(a=>a==='default'));
});
