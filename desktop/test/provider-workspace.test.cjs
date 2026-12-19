'use strict';

// Real workbench, workspace and adapters. Only the two CLI processes are in memory.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough,Writable}=require('node:stream');
const {setTimeout:delay}=require('node:timers/promises');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {Workbench}=require('../workbench.cjs');
const {CodexSession}=require('../codex.cjs');
const {AgySession}=require('../agy.cjs');

const astra={provider:'codex',model:'gpt-6.3-astra',effort:'xhigh',mode:'read-only',text:'Draft a summary.'};
const neon={provider:'agy',model:'gemini-4-neon-xhigh',mode:'read-only',text:'Summarize this report.'};

function pipe(onInput){
  const child=new EventEmitter();
  child.stdout=new PassThrough();
  child.stderr=new PassThrough();
  child.push=value=>child.stdout.write(JSON.stringify(value)+'\n');
  child.stdin=new Writable({write(data,_encoding,done){
    const frame=JSON.parse(data);
    queueMicrotask(()=>onInput(frame,child));
    done();
  }});
  child.kill=()=>{
    if(child.killed)return;
    child.killed=true;
    queueMicrotask(()=>child.emit('close',0));
  };
  child.stdin.once('finish',child.kill);
  return child;
}

async function fixture(t,{confirmation={},probe}={}){
  const temp=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(temp,'fs-provider-integration-'));
  const cwd=path.join(root,'reports');
  fs.mkdirSync(cwd);
  const historyFile=path.join(root,'profile','history.json');
  const calls=[],children=[],frames=[],probes=[];
  const method=name=>calls.filter(m=>m.method===name).map(m=>m.params);
  function rpc(frame,child){
    calls.push(frame);
    if(frame.id==null)return;
    const reply=result=>child.push({id:frame.id,result});
    switch(frame.method){
      case 'initialize':return reply({userAgent:'fixture/1.0.0'});
      case 'account/read':return reply({account:{type:'chatgpt'}});
      case 'model/list':return reply({data:[
        {model:astra.model,supportedReasoningEfforts:[{reasoningEffort:'xhigh'},{reasoningEffort:'high'},null,{reasoningEffort:'invalid'}]},
        {model:'reader',supportedReasoningEfforts:[{reasoningEffort:'low'}]},
        {model:'unknown-effort'},
        {model:'hidden-model',hidden:true,supportedReasoningEfforts:[{reasoningEffort:'xhigh'}]}
      ]});
      case 'thread/start':return reply({thread:{id:'thread-'+method('thread/start').length},
        model:frame.params.model,reasoningEffort:frame.params.config.model_reasoning_effort,
        approvalPolicy:'never',sandbox:{type:'readOnly'},...confirmation});
      case 'thread/unsubscribe':return reply({status:'unsubscribed'});
      case 'mcpServerStatus/list':return reply({data:[{name:'foreshadow',tools:{read_file:{},list_dir:{},grep_search:{}}}]});
      case 'turn/start':return reply({turn:{id:'turn-'+method('turn/start').length,status:'completed',
        items:[{type:'agentMessage',id:'final',text:'Summary ready.'}]}});
      default:assert.fail('Unexpected RPC '+frame.method);
    }
  }
  const wb=new Workbench({
    historyFile,update(){},vault:{isEncryptionAvailable:()=>false},
    createCodex:emit=>new CodexSession({emit,codexPath:path.join(root,'no-codex'),nodePath:process.execPath,
      cliPath:__filename,probeWindows:null,spawnImpl:()=>pipe(rpc),requestTimeout:4000}),
    createAgy:emit=>new AgySession({emit,agyPath:path.join(root,'no-agy'),turnTimeout:6000,
      execImpl:async(_file,args,options)=>{
        probes.push({args,dir:options.cwd});
        await probe?.(probes.length,options.signal);
        return {stdout:neon.model+'  Gemini 4 Neon (XHigh)\ngemini-4-neon-high  Gemini 4 Neon (High)\n'};
      },
      spawnImpl:(_file,args,options)=>{
        const child=pipe(frame=>frames.push(frame));
        child.cwd=options.cwd;
        children.push(child);
        queueMicrotask(()=>child.push({event:'init',init:{cwd:options.cwd,
          permission_mode:'request-review',model:args[args.indexOf('--model')+1]}}));
        return child;
      }})
  });
  t.after(async()=>{
    await wb.close();
    assert.equal(path.dirname(fs.realpathSync.native(root)),temp);
    assert(path.basename(root).startsWith('fs-provider-integration-'));
    fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
    for(const dir of [...probes.map(p=>p.dir),...children.map(c=>c.cwd)])assert(!fs.existsSync(dir));
  });
  await wb.selectProject(cwd);
  async function run(input){
    wb.run(input);
    await wb.active.pending?.done;
    return wb.getState();
  }
  async function next(n){
    for(let i=0;i<400&&frames.length<n;i++)await delay(5);
    assert.equal(frames.length,n);
    return children.at(-1);
  }
  return {wb,cwd,method,calls,children,frames,probes,run,next,history:()=>JSON.parse(fs.readFileSync(historyFile,'utf8'))};
}

test('Codex sends the confirmed effort on every turn and restored draft, without changing the service tier',async t=>{
  const {wb,method,run,history}=await fixture(t);
  await wb.reconnect();
  const models=wb.getState().connection.models;
  assert.deepEqual(models.map(m=>m.id),[astra.model,'reader','unknown-effort']);
  assert.deepEqual(models[0].efforts,['xhigh','high']);
  const first=await run(astra);
  assert.equal(first.sessions[0].status,'completed');
  assert.equal(first.canContinue,true);
  await run({text:'Shorten it.',effort:'high'});
  assert.equal(history().tasks[0].effort,'xhigh');
  await wb.reconnect();
  assert.equal(wb.getState().canContinue,false);
  wb.resumeTask();
  await run({text:'Recheck.',effort:'high'});
  assert.equal(history().tasks[0].resumedFrom,first.activeId);
  assert.deepEqual(method('thread/start').map(p=>p.config.model_reasoning_effort),['xhigh','xhigh']);
  const turns=method('turn/start');
  assert.deepEqual(turns.map(p=>p.effort),['xhigh','xhigh','xhigh']);
  assert.deepEqual(turns.map(p=>p.threadId),['thread-1','thread-1','thread-2']);
  assert(turns.every(p=>p.serviceTierForTurn==='default'));
  await wb.newTask();
  await run({...astra,effort:''});
  assert(!Object.hasOwn(method('thread/start').at(-1).config,'model_reasoning_effort'));
  assert(!Object.hasOwn(method('turn/start').at(-1),'effort'));
});

for(const confirmation of [{reasoningEffort:'high'},{reasoningEffort:undefined},{model:'reader'}]){
  test('Codex rejects unconfirmed model/effort before sending user input '+JSON.stringify(confirmation),async t=>{
    const {wb,method,run,calls}=await fixture(t,{confirmation});
    await wb.reconnect();
    const state=await run(astra);
    assert.equal(state.sessions[0].status,'error');
    assert.match(state.messages.at(-1).text,/未确认/);
    assert.equal(state.canContinue,false);
    assert.deepEqual(method('thread/unsubscribe'),[{threadId:'thread-1'}]);
    assert.equal(method('turn/start').length,0);
    assert(!JSON.stringify(calls).includes(astra.text));
  });
}

test('Codex never opens a thread for an effort absent from the selected model catalog',async t=>{
  const {wb,method,run}=await fixture(t);
  await wb.reconnect();
  for(const change of [{model:'reader'},{model:'unknown-effort'},{effort:'invalid'}]){
    wb.newTask();
    const result=await run({...astra,...change});
    assert.equal(result.sessions[0].status,'error');
    assert.match(result.messages.at(-1).text,/推理强度/);
  }
  assert.equal(method('thread/start').length,0);
  assert.equal(method('turn/start').length,0);
});

test('Antigravity requires an explicit connection and an advertised model, and rejects privileged options before launch',async t=>{
  const {wb,children,probes,history}=await fixture(t);
  assert.throws(()=>wb.run(neon),/Antigravity/);
  const connecting=wb.connectGoogle();
  assert.equal(wb.getState().google.checking,true);
  assert.throws(()=>wb.run(neon),/Antigravity/);
  await Promise.all([connecting,wb.connectGoogle()]);
  assert.deepEqual(probes.map(p=>p.args),[['models']]);
  const state=wb.getState();
  assert.equal(state.google.ready,true);
  assert.equal(state.google.auth,'google');
  assert.equal(state.google.model,neon.model);
  assert.equal(state.connection.ready,false);
  assert.throws(()=>wb.run({...neon,model:'missing-model'}),/已列出/);
  for(const invalid of [{mode:'workspace-write'},{browserTicket:'ticket'},{commandApproval:true}]){
    assert.throws(()=>wb.run({...neon,...invalid}),/只读/);
  }
  assert.throws(()=>wb.run({...neon,materials:[{name:'test.jpg',image:'fake'}]}),/图片/);
  assert.equal(children.length,0);
  assert.deepEqual(history().tasks,[]);
});

function complete(child,turn,usage){
  child.push({event:'result',result:{status:'SUCCESS',num_turns:turn,response:'Summary '+turn,usage}});
}

test('Neon tracks per-turn deltas separately from API requests, preserves live state on Codex reconnect and clears it on Google reconnect',async t=>{
  const {wb,cwd,next,run,frames,history,method}=await fixture(t);
  fs.writeFileSync(path.join(cwd,'notes.md'),'not shared\nselected passage\nafter');
  await wb.connectGoogle();
  const pending=run({...neon,effort:'high',anticipate:true,text:'Review @notes.md#L2-L2'});
  const child=await next(1);
  assert.notEqual(child.cwd,cwd);
  assert.equal(fs.readFileSync(path.join(child.cwd,'source-1-1.txt'),'utf8'),'selected passage');
  assert.match(frames[0].message.content,/selected passage/);
  assert.doesNotMatch(frames[0].message.content,/not shared/);
  const step={event:'step_update',step_update:{step_type:'agent_response',state:'DONE',step_index:1,usage:{input_tokens:51}}};
  child.push(step);child.push(step);
  complete(child,1,{input_tokens:51,output_tokens:16,thinking_tokens:7,total_tokens:67,cache_read_tokens:96});
  const state=await pending;
  assert.deepEqual(state.usage,{input:51,output:16,thinking:7,total:67,cached:96,responses:1});
  assert.equal(state.requests,null);
  assert.equal(state.canContinue,true);
  assert(!Object.hasOwn(state.sessions[0],'effort'));
  assert.deepEqual(fs.readdirSync(child.cwd),[]);
  assert(!JSON.stringify(history()).includes('selected passage'));
  await wb.reconnect();
  assert.equal(wb.getState().canContinue,true);
  const follow=run({text:'Condense it.'});
  assert.equal(await next(2),child);
  complete(child,2,{input_tokens:70,output_tokens:21,thinking_tokens:12,total_tokens:91,cache_read_tokens:140});
  const nextState=await follow;
  assert.deepEqual(nextState.usage,{input:19,output:5,thinking:5,total:24,cached:44});
  assert.equal(nextState.requests,null);
  assert.equal(history().tasks[0].messages.filter(m=>m.role==='assistant').length,2);
  assert.equal(method('turn/start').length,0);
  await wb.connectGoogle();
  assert.equal(child.killed,true);
  assert.equal(wb.getState().canContinue,false);
  assert.throws(()=>wb.run({text:'Follow up'}),/历史记录/);
});

test('Antigravity cancels an active task without reviving it on reconnect, and accepts a fresh task',async t=>{
  const {wb,run,next}=await fixture(t);
  await wb.connectGoogle();
  const pending=run(neon);
  const child=await next(1);
  await assert.rejects(wb.connectGoogle(),/先停止/);
  await wb.stop();
  const stopped=await pending;
  assert.equal(stopped.sessions[0].status,'interrupted');
  assert.equal(stopped.canContinue,false);
  assert.equal(child.killed,true);
  assert.equal(fs.existsSync(child.cwd),false);
  await wb.connectGoogle();
  wb.newTask();
  const another=run(neon);
  const fresh=await next(2);
  assert.notEqual(fresh,child);
  complete(child,1,{input_tokens:100});
  complete(fresh,1,{input_tokens:2,output_tokens:1,total_tokens:3});
  const state=await another;
  assert.deepEqual(state.usage,{input:2,output:1,total:3});
  assert.equal(state.sessions[0].status,'completed');
  assert.equal(state.canContinue,true);
});

test('A failed Google model lookup can be retried and never exposes its raw diagnostic or invalidates a Codex turn',async t=>{
  const {wb,run,children}=await fixture(t,{probe:i=>{if(i===1)throw {stderr:'not authenticated PRIVATE_MARKER'};}});
  await wb.reconnect();await run(astra);
  await wb.connectGoogle();
  const view=wb.getState();
  assert.equal(view.google.ready,false);
  assert.match(view.google.error,/登录/);
  assert(!JSON.stringify(view).includes('PRIVATE_MARKER'));
  assert.equal(view.canContinue,true);
  await wb.connectGoogle();
  assert.equal(wb.getState().google.ready,true);
  assert.equal(wb.getState().canContinue,true);
  await run({text:'One more'});
  assert.equal(children.length,0);
});

test('Idle Antigravity exit invalidates follow-up only after disposal and can recover from history',async t=>{
  const {wb,run,next,history}=await fixture(t);
  await wb.connectGoogle();
  const pending=run(neon);
  const child=await next(1);
  complete(child,1,{input_tokens:5,output_tokens:2,total_tokens:7});
  const previous=await pending;
  assert(previous.canContinue);
  const snapshots=[];
  wb.options.update=()=>{
    if(wb.getState().google.error)snapshots.push([wb.active.agy.model,wb.active.agy.session,fs.existsSync(child.cwd)]);
  };
  child.exitCode=1;
  child.emit('exit',1);
  child.emit('close',1);
  assert.deepEqual(snapshots,[['',null,false]]);
  const view=wb.getState();
  assert.equal(view.canContinue,false);
  assert.equal(view.google.ready,false);
  assert.match(view.google.error,/重新连接/);
  assert.equal(view.sessions[0].status,'completed');
  assert.deepEqual(view.messages,history().tasks[0].messages);
  await wb.connectGoogle();
  wb.resumeTask();
  const resumed=run({text:'Recheck'});
  const fresh=await next(2);
  assert.notEqual(fresh,child);
  complete(fresh,1,{input_tokens:8,output_tokens:4,total_tokens:12});
  const result=await resumed;
  assert.equal(result.canContinue,true);
  assert.equal(result.sessions[0].resumedFrom,previous.activeId);
});

test('Late exit from a replaced Antigravity process does not invalidate a newer conversation on the same adapter',async t=>{
  const {wb,run,next}=await fixture(t);
  await wb.connectGoogle();
  const first=run(neon);
  const old=await next(1);
  complete(old,1,{input_tokens:7,output_tokens:2});
  await first;
  wb.newTask();
  const second=run(neon);
  const current=await next(2);
  assert.notEqual(old,current);
  assert.equal(old.killed,true);
  complete(current,1,{input_tokens:10,output_tokens:5});
  await second;
  old.emit('exit',1);
  old.emit('close',1);
  assert.equal(wb.getState().canContinue,true);
  assert.equal(wb.getState().google.ready,true);
  const follow=run({text:'Continue'});
  assert.equal(await next(3),current);
  complete(current,2,{input_tokens:13,output_tokens:6});
  assert.deepEqual((await follow).usage,{input:3,output:1});
});
