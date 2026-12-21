'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Workbench}=require('../workbench.cjs');
const {excerpt}=require('../branches.cjs');

const ask={provider:'codex',model:'a',mode:'read-only',prefetch:'adaptive',text:'primary objective',effort:'xhigh'};
const api={endpoint:'https://example.test/api/v1',apiKey:'private-key-for-test',protocol:'openai',model:'mini'};
const preview=(w,index=1)=>w.branch({action:'preview',id:w.active.activeId,index});
function create(w,data,changes={}){
  const {stamp,id,index,reference}=data;
  return w.branch({action:'create',stamp,id,index,reference,route:data.start,...changes});
}
async function fixture(t,onSend=()=> 'first conclusion'){
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'foreshadow-branch-')));
  const cwd=path.join(dir,'work');
  fs.mkdirSync(cwd);fs.mkdirSync(path.join(cwd,'child'));
  const historyFile=path.join(dir,'tasks.json');
  const calls=[],started=[],all=[],writes=[];
  function engine(provider,emit){
    const abort=new AbortController();
    return {
      async connect(){
        return {ready:true,auth:'chatgpt',models:provider==='agy'?[{id:'n',name:'N'}]:[{id:'a',name:'A',efforts:['xhigh','low']}]};
      },
      async start(settings){started.push({provider,settings});return {model:settings.model};},
      async send(text,options){
        calls.push({provider,text,options});
        return {text:await onSend({provider,text,emit,signal:abort.signal}),status:'completed'};
      },
      async stop(){abort.abort();},async close(){abort.abort();}
    };
  }
  async function boot(){
    const w=new Workbench({historyFile,update(){},
      createCodex:emit=>engine('codex',emit),createApi:(_,emit)=>engine('api',emit),createAgy:emit=>engine('agy',emit),
      validateApi:x=>x,approveApiWrite:(dir,origin)=>{writes.push([dir,origin]);return false;}});
    all.push(w);await w.reconnect();await w.connectGoogle();await w.configureApi(api);
    return w;
  }
  const w=await boot();
  await w.selectProject(cwd);
  t.after(async()=>{for(const host of all)await host.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6});});
  return {w,cwd,boot,calls,started,historyFile,writes};
}
async function run(w,input=ask){
  w.run(input);await w.active.pending.done;
  assert.equal(w.active.current.status,'completed');
  return w.active.current;
}
test('fork from an earlier answer is local until send, bounded and explicit about the target',async t=>{
  const {w,calls,started,historyFile}=await fixture(t);
  const first=await run(w,{...ask,materials:[{name:'budget.txt',text:'attachment-private'}]});
  await run(w,{text:'later content'});
  first.messages.splice(1,0,{role:'tool',text:'tool-private',name:'read_file'});
  const data=preview(w,2);
  assert.equal(data.turn,1);
  assert.equal(data.effort,'xhigh');
  assert.equal(data.reference,'user: primary objective\nassistant: first conclusion');
  assert.doesNotMatch(JSON.stringify(data),/attachment-private|tool-private|later content|private-key-for-test/);
  const target=data.options.findIndex(o=>o.provider==='agy');
  assert.throws(()=>create(w,data,{route:target,allowWrite:true}),/只读/);
  assert.throws(()=>create(w,data,{route:target,effort:'xhigh'}),/推理/);
  const draft=create(w,data,{route:target,reference:'Reviewed excerpt @notShared.txt'});
  assert.equal(w.getState().canContinue,true);
  assert.equal(w.active.current.status,'draft');
  assert.equal(w.active.current.branchOf,first.id);
  assert.equal(w.active.current.mode,'read-only');
  assert.equal(calls.length,2);
  assert.equal(started.length,1);
  assert.doesNotMatch(fs.readFileSync(historyFile,'utf8'),/private-key-for-test|attachment-private/);
  assert.ok(!JSON.stringify(w.getState().sessions).includes('rootBinding'));
  await new Promise(setImmediate);
  await run(w,{text:'actual follow-up'});
  assert.equal(calls[2].provider,'agy');
  assert.match(calls[2].text,/Reviewed excerpt/);
  assert.doesNotMatch(calls[2].text,/later content|tool-private|primary objective/);
  assert.equal(calls[2].options.query,'actual follow-up');
  assert.equal(w.active.current.title,'actual follow-up');
  w.openTask(first.id);
  assert.equal(w.getState().canContinue,true);
  assert.equal(preview(w,2).children[0].id,draft);
  assert.equal(preview(w,4).children.length,0);
  await run(w,{text:'keep going in the original'});
  assert.equal(started.length,2);
  w.openTask(draft);
  assert.equal(w.getState().canContinue,true);
});
test('reject stale previews, invalid roles, changed endpoints and unlisted models',async t=>{
  const {w,calls}=await fixture(t);
  const task=await run(w);
  assert.throws(()=>preview(w,0),/回复/);
  const data=preview(w);
  for(const invalid of [{reference:' '},{reference:'x'.repeat(5001)},{reference:api.apiKey},
    {route:-1},{route:11},{effort:'missing'},{stamp:'invalid'}])assert.throws(()=>create(w,data,invalid));
  task.messages[1].text='updated';
  assert.throws(()=>create(w,data),/变化/);
  const next=preview(w);
  await w.configureApi({...api,endpoint:'https://example.test/api/v2'});
  assert.throws(()=>create(w,next),/变化/);
  const changed=preview(w);
  const draft=create(w,changed,{route:changed.options.findIndex(o=>o.provider==='api')});
  await w.configureApi(api);
  w.openTask(draft);
  assert.throws(()=>w.run({text:'send'}),/地址/);
  assert.equal(calls.length,1);
  w.openTask(task.id);task.model='unavailable';
  assert.equal(preview(w).start,-1);
  assert.throws(()=>create(w,preview(w)),/可用/);
});
test('draft writes need explicit confirmation and lose authority on restart',async t=>{
  const {w,cwd,writes,calls,boot}=await fixture(t);
  await run(w);
  const data=preview(w);
  const id=create(w,data,{allowWrite:true,route:data.options.findIndex(o=>o.provider==='api')});
  assert.throws(()=>w.run({text:'update'}),/授权/);
  assert.deepEqual(writes,[[cwd,'https://example.test']]);
  await w.close();
  const restored=await boot();
  restored.openTask(id);
  assert.equal(restored.active.current.mode,'read-only');
  assert.equal(calls.length,1);
  fs.renameSync(cwd,cwd+'-old');fs.mkdirSync(cwd);
  assert.throws(()=>restored.run({text:'go'}),/更换/);
  assert.equal(calls.length,1);
});
test('source excerpts exclude hidden messages and clip unicode without dropping the opening goal',()=>{
  const body=excerpt([{role:'user',text:'预算'}, {role:'notice',text:'hidden'},
    {role:'assistant',text:'📚'.repeat(5001)+'total'}]);
  assert.match(body,/^user: 预算/);assert.match(body,/total$/);assert.ok(body.length<=5000);
  assert.ok(body.isWellFormed());assert.doesNotMatch(body,/hidden/);
});
test('two user-submitted reads can share a root, while a writer, custom tools or nested roots cannot',async t=>{
  let unlock;
  const gate=new Promise(r=>{unlock=r;});
  const {w,cwd}=await fixture(t,async({signal})=>{
    await Promise.race([gate,new Promise(r=>signal.addEventListener('abort',r,{once:true}))]);return 'OK';
  });
  w.run(ask);
  const first=w.active.pending.done;
  w.newTask();
  await w.reconnect();
  assert.throws(()=>w.run({...ask,mode:'workspace-write'}),/运行/);
  await w.selectProject(path.join(cwd,'child'));
  assert.throws(()=>w.run(ask),/运行/);
  await w.selectProject(cwd);
  w.storage.servers=[{enabled:true}];
  assert.throws(()=>w.run(ask),/运行/);
  w.storage.servers=[];
  w.run({...ask,text:'second view'});
  const second=w.active.pending.done;
  assert.equal(w.activeCount,2);
  await w.newTask();
  assert.equal(w.activeCount,2);
  assert.equal(w.getState().activeId,null);
  assert.throws(()=>w.run(ask),/执行位置/);
  assert.throws(()=>w.demo(),/执行位置/);
  unlock();await Promise.all([first,second]);
  assert.equal(w.activeCount,0);
});
test('persist a pending request before a reply and do not replay it after a restart',async t=>{
  let release;
  const wait=new Promise(r=>{release=r;});
  const {w,boot,historyFile,calls}=await fixture(t,async()=>{await wait;return 'done';});
  w.run(ask);const live=w.active.pending.done;
  try{
    await new Promise(setImmediate);
    const interrupted=JSON.parse(fs.readFileSync(historyFile,'utf8')).tasks[0];
    assert.equal(interrupted.status,'running');
    const after=await boot();after.openTask(interrupted.id);
    assert.equal(after.getState().canContinue,false);
    assert.equal(after.active.current.status,'interrupted');
    assert.equal(after.active.current.messages[0].text,ask.text);
    assert.equal(calls.length,1);
  }finally{release();await live;}
});

test('search an overlong handoff by topic before sending, ignoring tools, later turns and another provider',async t=>{
  const {w,calls}=await fixture(t);
  const first=await run(w,ask);
  const row=first.messages[1];
  row.text='a'.repeat(9000)+'中文原文 🌙 quote [B-152] 到货日期为三月五日。'+'x'.repeat(8200);
  first.messages.push({role:'tool',text:'private details B-152'});
  await run(w,{text:'Include this turn'});
  const index=first.messages.length-1;
  await run(w,{text:'exclude later content B-152'});
  const data=preview(w,index);
  assert.equal(data.clipped,true);
  assert(!data.reference.includes('B-152'));
  const search=topic=>w.branch({action:'match',id:data.id,index,stamp:data.stamp,topic});
  const focused=search('[B-152]');
  assert.match(focused,/三月五日/);
  assert(focused.length<=5000&&focused.isWellFormed());
  assert.doesNotMatch(focused,/include this|later content|private details/i);
  assert.equal(search('x'.repeat(257)),'');
  assert.equal(search('unrelated keyword'),'');
  assert.equal(calls.length,3);
  first.updatedAt+=1;
  assert.throws(()=>search('[B-152]'),/变化/);
});

test('handoff search handles partial sentences, keeps speaker labels, and clips only whole Unicode characters',()=>{
  const {byTopic}=require('../branches.cjs');
  const questions=Array.from({length:25},(_,i)=>[
    {role:'user',text:i===3?'I asked for the cobalt kiln readings.':'bananas'},
    {role:'assistant',text:i===3?'The reading is 871 degrees.':'🍌'.repeat(1500)}
  ]).flat();
  const topic=byTopic(questions,'What did I say about my kiln?');
  assert.match(topic,/#4 user: I asked for the cobalt/);
  assert.match(topic,/#4 assistant: The reading is 871/);
  const punctuation='0???[A){}]';
  assert.match(byTopic([{role:'user',text:punctuation}],'{}'),/0\?/);
  const fruit=byTopic(questions,'🍌');
  assert(fruit.length<=5000&&fruit.isWellFormed());
  assert.equal(byTopic([{role:'error',text:'kiwi'},{role:'tool',text:'kiwi'}],'kiwi'),'');
});

test('a title on a draft survives the first send and recovery but is never forwarded', async t=>{
  const {w,calls,boot}=await fixture(t);
  const parent=await run(w);
  const id=create(w,preview(w));
  const name='private '.repeat(9).trim();
  w.organizeTask({action:'title',id,value:name});
  await w.active.connecting;
  await run(w,{text:'new investigation'});
  assert.equal(w.active.current.title,name);
  assert.equal(parent.title,ask.text);
  const next=await boot();
  next.openTask(id);
  next.resumeTask();
  assert.equal(next.active.current.title,name);
  await run(next,{text:'continue'});
  assert(!calls.some(c=>JSON.stringify(c.text).includes(name)));
});

const revise=(w,index)=>w.branch({action:'preview',id:w.active.activeId,index,revise:true});

test('editing turn one starts an empty branch with an unsent prompt and no file grants',async t=>{
  const {w,calls,started}=await fixture(t);
  const original=await run(w,{...ask,materials:[{name:'private.txt',text:'private contents'}]});
  const first=original.messages[0];
  first.format='docx';
  original.status='interrupted';
  w.active.liveId=null;
  const options=revise(w,0);
  assert.equal(options.turn,1);
  assert.equal(options.reference,'');
  assert.deepEqual(options.original,{text:ask.text,format:'docx',attachments:1});
  assert.doesNotMatch(JSON.stringify(options),/private|first conclusion/);
  assert.throws(()=>create(w,options,{revise:true,reference:'inserted'}));
  first.text+=' edit';
  assert.throws(()=>create(w,options,{revise:true}),/变化/);
  const updated=revise(w,0);
  const id=create(w,updated,{revise:true});
  assert.equal(id,w.active.current.id);
  assert.equal(w.active.current.branchOf,original.id);
  assert.equal(w.active.current.mode,'read-only');
  assert.equal(w.active.current.noExcerpt,true);
  assert.equal(w.active.current.branchTurn,0);
  assert.deepEqual(w.active.current.messages,[{role:'reference',text:''}]);
  assert.equal(started.length,1);assert.equal(calls.length,1);
  await run(w,{text:'revised only'});
  assert.equal(calls[1].text,'revised only');
  assert.equal(started.length,2);
  w.openTask(original.id);
  assert.equal(revise(w,0).children[0].id,id);
  assert.equal(original.messages[0].text,ask.text+' edit');
  assert.equal(original.messages[1].text,'first conclusion');
});

test('editing a later request keeps only prior visible exchanges even with topic search',async t=>{
  const {w,calls}=await fixture(t);
  const original=await run(w);
  await run(w,{text:'replacement target ZQ-6716'});
  original.messages[3].text='do not carry this answer';
  w.active.liveId=null;
  const options=revise(w,2);
  assert.equal(options.turn,2);
  assert.equal(options.reference,'user: primary objective\nassistant: first conclusion');
  assert.throws(()=>revise(w,1),/回复/);
  original.messages[2].steered=true;
  assert.throws(()=>revise(w,2));
  delete original.messages[2].steered;
  original.messages[1].text+=' detail'.repeat(900);
  const next=revise(w,2);
  assert.equal(next.clipped,true);
  assert.equal(w.branch({...next,action:'match',topic:'ZQ-6716'}),'');
  assert.throws(()=>create(w,next,{revise:true,reference:''}));
  create(w,next,{revise:true,reference:'keep the first conclusion'});
  assert.equal(w.active.current.branchTurn,1);
  await run(w,{text:'new request'});
  assert.match(calls[2].text,/keep the first conclusion/);
  assert.doesNotMatch(calls[2].text,/ZQ-6716|do not carry|detail/);
});

test('the reviewed restore excerpt retains the brief, excludes grants and delivers exactly the edited text once',async t=>{
  const {w,calls,started}=await fixture(t);
  const old=await run(w,{...ask,mode:'workspace-write'});
  old.messages[0].attachments=[{name:'source.txt',text:'file-private'}];
  for(let n=1;n<=20;n++){
    old.messages.push({role:'user',text:'Topic '+n},{role:'assistant',text:'item-'+n+' '+String(n%10).repeat(1400)});
  }
  old.messages.push({role:'tool',name:'read_file',detail:'path-private'});
  const id=old.id;
  const view=w.branch({action:'preview',id,restore:true});
  const {stamp,reference}=view;
  assert(view.clipped&&view.restore);
  assert(reference.startsWith('user: primary objective'));
  assert.match(reference,/item-20/);
  assert.doesNotMatch(reference,/item-7 |path-private|file-private/);
  assert.match(w.branch({action:'match',restore:true,stamp,id,topic:'item-7 '}),/item-7/);
  assert.throws(()=>w.resumeTask({id,stamp,reference:api.apiKey}),/密钥/);
  assert.throws(()=>w.resumeTask({id,stamp,reference:'a'.repeat(5001)}),/5,000/);
  assert.throws(()=>w.resumeTask({id,stamp,reference:'  '}),/5,000/);
  assert.equal(w.active.activeId,id);
  const edit='parent brief\nselected part';
  w.resumeTask({id,stamp,reference:edit,allowWrite:true,effort:'low'});
  assert.equal(calls.length,1);
  const draft=w.active.current;
  assert.equal(draft.mode,'read-only');
  assert.equal(draft.effort,ask.effort);
  assert.deepEqual(draft.messages,[{role:'reference',text:edit}]);
  await run(w,{text:'resume now'});
  assert.equal(started.at(-1).settings.mode,'read-only');
  assert.match(calls.at(-1).text,/\nparent brief\nselected part\n\nNew request:\nresume now$/);
  assert.doesNotMatch(calls.at(-1).text,/primary objective|item-|file-private|path-private/);
  await run(w,{text:'another'});
  assert.doesNotMatch(calls.at(-1).text,/selected part/);
});

test('task changes invalidate a restore review and a failed save leaves the original selected',async t=>{
  const {w,calls}=await fixture(t);
  const original=await run(w);
  const show=()=>w.branch({action:'preview',id:original.id,restore:true});
  const preview=show();
  original.messages.push({role:'assistant',text:'new version'});
  assert.throws(()=>w.resumeTask(preview),/变化/);
  const save=w.active.save;
  w.active.save=()=>{throw new Error('save error')};
  assert.throws(()=>w.resumeTask(show()),/save error/);
  w.active.save=save;
  assert.equal(w.active.current,original);
  assert.equal(w.active.history.tasks.length,1);
  assert.equal(calls.length,1);
});

test('opening a saved draft from an older release preserves the original conversation boundary',async t=>{
  const {w,calls}=await fixture(t);
  const parent=await run(w);
  w.resumeTask();
  w.active.current.messages=[{role:'user',text:'prior question'},{role:'assistant',text:'prior answer'},
    {role:'notice',text:'local-only notice'}];
  await run(w,{text:'continue'});
  assert.match(calls.at(-1).text,/user: prior question\nassistant: prior answer/);
  assert.doesNotMatch(calls.at(-1).text,/local-only notice|primary objective/);
  assert.notEqual(w.active.current.id,parent.id);
});

test('look up older answers while two requests run without submitting, stealing or stopping a thread',async t=>{
  const pending=[];
  const {w,calls}=await fixture(t,({text})=>text.includes('old question')?'old result':
    new Promise(resolve=>pending.push(resolve)));
  await run(w,{...ask,text:'old question'});
  const id=w.active.activeId;
  await w.newTask();
  w.run({...ask,text:'left'});
  const left=w.active.pending;
  await w.newTask();
  w.run({...ask,text:'right'});
  const right=w.active.pending;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending.length,2);
  w.openTask(id);
  assert.equal(w.getState().messages.at(-1).text,'old result');
  assert.equal(w.getState().activeCount,2);
  assert.equal(w.getState().busy,false);
  assert.equal(calls.length,3);
  const spare=w.active;
  for(const task of [left,right]){
    w.openTask(task.task.id);
    assert.equal(w.active.pending,task);
    await w.newTask();
    assert.equal(w.active,spare);
    assert.throws(()=>w.run(ask),/执行位置/);
  }
  pending[1]('right answer');await right.done;
  pending[0]('left answer');await left.done;
  assert.equal(w.active,spare);
  assert.equal(w.getState().activeId,null);
  assert.equal(w.slots.length,3);
  assert.equal(calls.length,3);
  w.openTask(left.task.id);assert.equal(w.getState().messages.at(-1).text,'left answer');
  w.openTask(right.task.id);assert.equal(w.getState().messages.at(-1).text,'right answer');
});
