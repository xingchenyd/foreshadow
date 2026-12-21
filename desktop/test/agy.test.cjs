'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough,Writable}=require('node:stream');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {AgySession}=require('../agy.cjs');
const {prepareTurn}=require('../deliverables.cjs');

const preferred='gemini-4-neon-xhigh';
const catalog='Fetching available models...\ninvalid alias\n'+
  'gemini-4-neon-high\tGemini 4 Neon (High)\n'+
  preferred+'\tGemini 4 Neon (XHigh)\n'+
  'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)\n';

async function mock(t,options={}){
  const cwd=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agy-spec-')));
  const calls=[],events=[],frames=[];
  const binary=path.join(cwd,'fake-agy');
  let probe;
  const driver=new AgySession({agyPath:binary,emit:e=>events.push(e),
    requestTimeout:1500,turnTimeout:5000,
    execImpl:async(file,args,{cwd:dir,shell})=>{
      assert.equal(file,binary);assert.deepEqual(args,['models']);assert.equal(shell,false);
      probe=dir;
      return {stdout:catalog};
    },
    spawnImpl:(file,args,opts)=>{
      const c=new EventEmitter();
      const push=entry=>c.stdout.write(JSON.stringify(entry)+'\n');
      Object.assign(c,{file,args,opts,push,stderr:new PassThrough(),stdout:new PassThrough(),
        stdin:new Writable({write(line,_,cb){frames.push(JSON.parse(line));cb();}}),
        kill(){c.killed=true;setImmediate(()=>c.emit('close',1));}});
      calls.push(c);
      setImmediate(()=>push({event:'init',init:{
        cwd:opts.cwd,permission_mode:'request-review',model:args[args.indexOf('--model')+1],
        ...options.init}}));
      return c;
    },...options});
  t.after(async()=>{await driver.close();fs.rmSync(cwd,{force:true,recursive:true});});
  const info=await driver.connect();
  assert.equal(fs.existsSync(probe),false);
  return {driver,events,calls,frames,cwd,binary,info};
}
async function waitUntil(fn){
  for(let i=0;i<200;i++){
    if(fn())return;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('No frame before deadline');
}
function finish(c,turn=1){
  c.push({event:'result',result:{status:'SUCCESS',num_turns:turn,response:'Completed '+turn,
    usage:{input_tokens:250*turn,output_tokens:89*turn,cache_read_tokens:400*turn,
      thinking_tokens:61*turn,total_tokens:339*turn}}});
}

test('local CLI is pinned to an available model and isolated from the original directory',async t=>{
  const {driver,calls,frames,cwd,binary,info}=await mock(t);
  assert.equal(info.auth,'google');
  assert.equal(info.model,preferred);
  assert.equal(info.models.length,3);
  await assert.rejects(driver.start({cwd,model:'gemini-unknown'}),/当前 Google/);
  await assert.rejects(driver.start({cwd,mode:'workspace-write'}),/只读/);
  await assert.rejects(driver.start({cwd,servers:[{}]}),/只读/);
  assert.deepEqual(await driver.start({cwd}),{model:preferred});
  await assert.rejects(driver.send('test',{pictures:['test']}),/文字/);
  fs.writeFileSync(path.join(cwd,'study.md'),'line one\nline two\nline three');
  const text='阅读 @study.md#L2-L2\nLocal evidence @hidden.md';
  const pending=driver.send(text,{query:'阅读 @study.md#L2-L2'});
  await waitUntil(()=>frames.length);
  const c=calls[0],dir=c.opts.cwd;
  assert.equal(c.file,binary);assert.notEqual(dir,cwd);
  assert.equal(c.opts.shell,false);
  assert.ok(c.args.includes('--sandbox')&&c.args.includes('--disable-slash-commands'));
  assert.ok(!c.args.includes('--dangerously-skip-permissions'));
  assert.ok(!c.args.includes('--continue'));
  assert.ok(!c.args.join(' ').includes(text));
  assert.deepEqual(JSON.parse(c.args[c.args.indexOf('--settings')+1]).permissions.deny,
    ['write_file(*)','command(*)','mcp(*)','read_url(*)','execute_url(*)']);
  assert.equal(frames[0].event,'user');
  assert.match(frames[0].message.content,/source-1-1\.txt/);
  assert.deepEqual(fs.readdirSync(dir),['source-1-1.txt']);
  assert.equal(fs.readFileSync(path.join(dir,'source-1-1.txt'),'utf8'),'line two');
  finish(c);
  await pending;
  assert.deepEqual(fs.readdirSync(dir),[]);
  await driver.close();
  assert.equal(fs.existsSync(dir),false);
});

test('stream-json holds a private conversation and emits deltas of cumulative token counters',async t=>{
  const {driver,calls,frames,cwd,events}=await mock(t);
  await driver.start({cwd});
  for(let turn=1;turn<=2;turn++){
    const pending=driver.send('text '+turn);
    await waitUntil(()=>frames.length===turn);
    assert.equal(calls.length,1);
    const c=calls[0];
    const step=(step_type,state,step_index,extra={})=>c.push({event:'step_update',step_update:{step_type,state,step_index,...extra}});
    step('agent_response','ACTIVE',1,{text_delta:'internal'});
    step('agent_response','DONE',1,{usage:{input_tokens:12}});
    step('agent_response','DONE',1,{usage:{input_tokens:12}});
    step('tool','ACTIVE',2,{tool_name:'read_file'});
    step('tool','DONE',2,{tool_name:'read_file'});
    step('agent_response','DONE',3,{usage:{input_tokens:238}});
    finish(c,turn);
    const answer=await pending;
    assert.equal(answer.finalText,'Completed '+turn);
    assert.deepEqual(answer.usage,{input:250,output:89,cached:400,thinking:61,total:339,responses:2});
  }
  assert.deepEqual(events.filter(e=>e.type==='tool').map(e=>e.status),['running','done','running','done']);
  assert.equal(events.filter(e=>e.type==='usage').length,2);
  assert.equal(JSON.stringify(events).includes('internal'),false);
  await driver.start({cwd,model:'claude-sonnet-5-5-high'});
  assert.ok(calls[0].killed);
  const done=driver.send('fresh');
  await waitUntil(()=>frames.length===3);
  assert.equal(calls.length,2);
  finish(calls[1]);await done;
  await driver.stop();
  assert.ok(calls[1].killed);
  assert.equal(driver.ready,true);
  assert.equal(driver.model,'');
});

for(const init of [{model:'gemini-4-neon-high'},{permission_mode:'always-proceed'},{cwd:__dirname}]){
  test('mismatched init never receives user text '+Object.keys(init)[0],async t=>{
    const {driver,calls,frames,cwd}=await mock(t,{init});
    await driver.start({cwd});
    await assert.rejects(driver.send('private input'),/未确认/);
    assert.equal(frames.length,0);
    assert.ok(calls[0].killed);
    assert.equal(fs.existsSync(calls[0].opts.cwd),false);
  });
}

test('long material uses neutral files and does not simulate a prepared page hit',async t=>{
  const {driver,calls,frames,cwd}=await mock(t);
  await driver.start({cwd});
  const materials=[{name:'AGENTS.md',text:'test '.repeat(3500)}];
  const {attachments,instructions}=prepareTurn(materials,'','agy','','summarize',true);
  assert.doesNotMatch(instructions,/read_material/);
  const pending=driver.send('summarize'+instructions,{attachments,materials,readMaterial(){assert.fail('not a tool request');}});
  await waitUntil(()=>frames.length);
  assert.doesNotMatch(JSON.stringify(frames),/read_material/);
  assert.match(JSON.stringify(frames),/read_file/);
  assert.deepEqual(fs.readdirSync(calls[0].opts.cwd),['source-1-1.txt']);
  assert.equal(fs.readFileSync(path.join(calls[0].opts.cwd,'source-1-1.txt'),'utf8'),materials[0].text);
  finish(calls[0]);await pending;
});

test('rejects references containing configured secret before launch and suppresses CLI diagnostics',async t=>{
  const {driver,calls,frames,cwd}=await mock(t);
  await driver.start({cwd});
  fs.writeFileSync(path.join(cwd,'test.md'),'private test marker');
  await assert.rejects(driver.send('test',{query:'@test.md',secret:'private test marker'}),/密钥/);
  assert.equal(calls.length,0);
  await driver.start({cwd});
  const pending=driver.send('test');
  await waitUntil(()=>frames.length);
  calls[0].push({event:'result',result:{status:'ERROR',error:'quota private test marker'}});
  await assert.rejects(pending,err=>err.message.includes('额度')&&!err.message.includes('marker'));
});

test('stop interrupts only its own process, cancels queued startup and discards the scratch folder',async t=>{
  const {driver,calls,frames,cwd}=await mock(t);
  await driver.start({cwd});
  const early=driver.send('test');
  await driver.stop();assert.equal((await early).status,'interrupted');
  assert.equal(calls.length,0);
  await driver.start({cwd});
  const pending=driver.send('test');
  await waitUntil(()=>frames.length);
  await assert.rejects(driver.send('second'),/上一轮/);
  await driver.interrupt();
  assert.equal((await pending).status,'interrupted');
  assert.ok(calls[0].killed);
  assert.equal(fs.existsSync(calls[0].opts.cwd),false);
  await driver.close();
  await assert.rejects(driver.start({cwd}),/连接/);
});

test('a CLI settings warning and a process error fail closed without logging raw output',async t=>{
  const {driver,calls,cwd}=await mock(t);
  await driver.start({cwd});
  let pending=driver.send('first');
  await waitUntil(()=>calls.length===1);
  calls[0].stderr.write('Warning: invalid permission rules found: PRIVATE_MARKER');
  await assert.rejects(pending,err=>err.message.includes('只读')&&!err.message.includes('PRIVATE_MARKER'));
  await driver.start({cwd});
  pending=driver.send('second');
  await waitUntil(()=>calls.length===2);
  calls[1].emit('error',new Error('PRIVATE_MARKER'));
  await assert.rejects(pending,err=>!err.message.includes('PRIVATE_MARKER'));
  assert.ok(calls.every(c=>c.killed));
});

test('only transient model discovery retries inside the same deadline, never a submitted message',async t=>{
  const list=[];
  const {driver,info,calls,frames,cwd}=await mock(t,{execImpl:async(file,args,options)=>{
    list.push([args,options.timeout]);
    if(list.length===1)throw Object.assign(new Error(),{stdout:'Error: timed out waiting for available models marker'});
    return {stdout:catalog};
  }});
  assert(info.ready);
  assert.deepEqual(list.map(c=>c[0]),[['models'],['models']]);
  assert(list[1][1]<=list[0][1]&&list[1][1]>0);
  await driver.start({cwd});
  const pending=driver.send('once');
  await waitUntil(()=>frames.length===1);
  calls[0].push({event:'result',result:{status:'ERROR',error:'ECONNRESET marker'}});
  await assert.rejects(pending,e=>e.message.includes('不会自动重发')&&!e.message.includes('marker'));
  assert.equal(calls.length,1);
  assert.equal(frames.length,1);
});
test('a catalog timeout cannot mask an authorization or rate error, or reveal raw messages',async t=>{
  for(const [message,match,count]of [['timeout 429',/额度/,1],['timeout permission denied',/权限/,1],
    ['timed out waiting for available models',/连接中断/,2],['unrecognized failure',/无法完成/,1]]){
    let n=0;
    await assert.rejects(mock(t,{execImpl:async()=>{
      n++;throw Object.assign(new Error(),{stderr:message+' PRIVATE_MARKER'});
    }}),err=>match.test(err.message)&&!err.message.includes('PRIVATE_MARKER'));
    assert.equal(n,count);
  }
});

test('a slow active turn has a finite deadline, closes and never retransmits',async t=>{
  const {driver,cwd,calls,frames,events}=await mock(t,{turnTimeout:undefined});
  assert.equal(driver.turnTimeout,900000);
  await driver.start({cwd});
  driver.turnTimeout=300;
  const timeout=assert.rejects(driver.send('Review these materials'),/回合超时/);
  await waitUntil(()=>frames.length===1);
  const [child]=calls;
  child.push({event:'step_update',step_update:{step_index:1,step_type:'tool',state:'ACTIVE',tool_name:'read_file'}});
  await timeout;
  assert(child.killed);
  assert(!driver.active&&!driver.session);
  assert.equal(frames.length,1);
  assert.equal(calls.length,1);
  assert(!events.some(e=>e.type==='delta'));
});
