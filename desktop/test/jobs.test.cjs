'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createCipheriv,createDecipheriv,randomBytes}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {Workbench}=require('../workbench.cjs');
async function until(check){
  for(let i=0;i<160;i++){if(check())return; await delay(15);}
  throw new Error('timeout '+check);
}
async function fixture(t,handler=()=> 'ok'){
  const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fs-queue-')));
  const a=path.join(tmp,'a'),b=path.join(tmp,'b');
  fs.mkdirSync(a);fs.mkdirSync(b);
  const key=randomBytes(32);
  const vault={isEncryptionAvailable:()=>true,
    encryptString(clear){
      const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);
      const data=Buffer.concat([c.update(clear,'utf8'),c.final()]);
      return Buffer.concat([iv,c.getAuthTag(),data]);
    },
    decryptString(bytes){
      const d=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
      d.setAuthTag(bytes.subarray(12,28));
      return Buffer.concat([d.update(bytes.subarray(28)),d.final()]).toString();
    }};
  const hosts=[],calls=[];
  const engine=emit=>{
    const controller=new AbortController();
    let opts;
    return {async connect(){return {ready:true,auth:'chatgpt',models:[]};},
      async start(input){opts=input;return {};},
      async send(text,args){
        const call={text,opts,args,emit,signal:controller.signal};
        calls.push(call);
        return {status:'completed',text:await handler(call)};
      },
      async stop(){controller.abort();},async close(){controller.abort();}
    };
  };
  async function boot(){
    const host=new Workbench({vault,historyFile:path.join(tmp,'history.json'),update(){},
      createCodex:engine,createAgy:emit=>({...engine(emit),
        async connect(){return {ready:true,models:[{id:'neon'}]};}
      }),createApi:(_profile,emit)=>engine(emit),validateApi:input=>input});
    hosts.push(host);
    await host.reconnect();await host.selectProject(a);
    return host;
  }
  t.after(async()=>{
    await Promise.allSettled(hosts.map(h=>h.close()));
    for(const name of ['history.json','queue.bin','a/new.md']){
      const file=path.join(tmp,name);
      if(fs.existsSync(file))fs.unlinkSync(file);
    }
    for(const d of [a,b,a+'-old',tmp])if(fs.existsSync(d))fs.rmdirSync(d);
  });
  const h=await boot();
  const add=(text,opts={})=>h.jobAction({action:'add',cwd:h.cwd,provider:'codex',mode:'read-only',text,...opts});
  const state=id=>h.getState().jobs.items.find(i=>i.id===id);
  const start=()=>h.jobAction({action:'start'});
  return {a,b,h,add,state,start,boot,calls,vault};
}
test('Antigravity jobs bind to a listed read-only model and only trust user file references',async t=>{
  const {h,add,state,start,calls}=await fixture(t,()=> 'See @another/expense.csv');
  const agy={provider:'agy',model:'neon',team:true,confirmTeam:true};
  assert.throws(()=>add('first',agy),/Antigravity/);
  await h.connectGoogle();
  assert.throws(()=>add('second',{...agy,model:'not-listed'}),/Antigravity/);
  assert.throws(()=>add('third',{...agy,mode:'workspace-write',confirmWrite:true}),/只读/);
  const question='Summarize @public/prices.csv';
  const id=add(question,agy);
  start();
  await until(()=>state(id).status==='completed');
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c.args.query===question&&c.opts.mode==='read-only'&&c.opts.model==='neon'));
  assert.match(calls[2].text,/another\/expense/);
});
test('queue shares two slots, waits on the same repo and preserves the active view',async t=>{
  const gate=new Map();
  const {h,b,start,add,state}=await fixture(t,({text})=>new Promise(r=>gate.set(text,r)));
  h.run({provider:'codex',mode:'read-only',text:'foreground'});
  const fg=h.getState().activeId;
  const first=add('alpha');
  await h.selectProject(b);
  const second=add('beta');
  h.openTask(fg);
  start();await until(()=>gate.has('beta'));
  assert.equal(state(first).blocked,'slots');
  assert.equal(h.getState().activeCount,2);
  assert.equal(h.getState().activeId,fg);
  assert.throws(()=>h.demo());
  gate.get('beta')('beta done');
  await until(()=>state(second).status==='completed');
  h.jobAction({action:'pause'});
  gate.get('foreground')('front done');
  await until(()=>!h.pending);
  assert(!gate.has('alpha'));
  start();await until(()=>gate.has('alpha'));
  gate.get('alpha')('alpha done');
  await until(()=>state(first).status==='completed');
  assert.equal(h.getState().activeId,fg);
  assert.equal(h.getState().messages.at(-1).text,'front done');
});
test('two read-only agents analyze independently before synthesis',async t=>{
  const gate=[];
  const {h,add,state,start,calls}=await fixture(t,({text})=>text.includes('Synthesize')?'combined':new Promise(r=>gate.push(r)));
  const team={team:true,confirmTeam:true};
  assert.throws(()=>add('never',{team:true}));
  assert.throws(()=>add('never',{...team,mode:'workspace-write',confirmWrite:true}));
  assert.throws(()=>add('never',{materials:[{text:'not allowed'}]}));
  const id=add('team job',team);start();
  await until(()=>gate.length===2);
  assert.equal(h.getState().activeCount,2);
  assert.throws(()=>h.run({provider:'codex',mode:'read-only',text:'blocked'}));
  gate[0]('analysis notes');await delay(10);assert.equal(calls.length,2);
  gate[1]('review notes');await until(()=>state(id).status==='completed');
  assert.equal(calls.length,3);
  assert(calls.every(c=>c.opts.mode==='read-only'&&!c.opts.servers&&!c.args.runApproved&&!c.args.browserTicket));
  assert.match(calls[2].text,/analysis notes/);assert.match(calls[2].text,/review notes/);
  h.openTask(state(id).refs.at(-1).id);
  assert.equal(h.getState().messages.at(-1).text,'combined');
});
test('compare shows original answers and missing common numbers without extra requests',async t=>{
  const {h,start,add,state,calls}=await fixture(t,({text})=>text.startsWith('Synthesize')?'差 8':text.includes('analyst')?'156 和 8，-2.6% 及 30':'156，8，−2.6%');
  const id=add('numbers',{team:true,confirmTeam:true});
  assert.throws(()=>h.jobAction({action:'compare',id}));
  start();await until(()=>state(id).status==='completed');
  assert.equal(state(id).omissions,2);
  const view=h.jobAction({action:'compare',id});
  assert.deepEqual(view.rows.map(r=>r.role),['analysis','review','summary']);
  assert.deepEqual(view.missing,['156','-2.6%']);
  assert.equal(calls.length,3);
});
test('pending jobs are encrypted, stop at restart and reject new API routes',async t=>{
  const {h,boot,calls,add,vault}=await fixture(t);
  const api={model:'m',endpoint:'https://example.invalid/v1',protocol:'openai',apiKey:'fixture-credential'};
  await h.configureApi(api);
  assert.throws(()=>add(api.apiKey,{provider:'api'}));
  const id=add('confidential',{provider:'api',mode:'workspace-write',confirmWrite:true});
  const bytes=fs.readFileSync(h.jobs.file);
  assert(!bytes.toString().includes('confidential'));
  assert(!vault.decryptString(bytes).includes(api.apiKey));
  assert(!vault.decryptString(bytes).includes(api.endpoint));
  await h.close();
  const other=await boot();
  await other.configureApi({...api,endpoint:api.endpoint+'2'});
  other.jobAction({action:'start'});await delay(25);
  assert.equal(calls.length,0);
  assert.equal(other.getState().jobs.items[0].status,'paused');
  assert.throws(()=>other.jobAction({action:'resume',id}));
  await other.configureApi(api);
  other.jobAction({action:'resume',id});
  await until(()=>other.getState().jobs.items[0].status==='completed');
  assert.equal(calls.length,1);assert.equal(calls[0].opts.mode,'read-only');
});
test('interrupt and recover partial context without replaying writes',async t=>{
  const {h,add,start,state,calls,boot}=await fixture(t,({opts,signal,emit})=>{
    if(opts.mode==='read-only')return 'status report';
    emit({type:'delta',text:'partial answer'});
    return new Promise(r=>signal.addEventListener('abort',()=>r('stopped')));
  });
  const id=add('write task',{mode:'workspace-write',confirmWrite:true});
  start();await until(()=>calls.length===1);
  h.openTask(state(id).refs[0].id);assert(h.getState().busy);
  await h.stop();await until(()=>state(id).status==='interrupted');
  await h.close();const next=await boot();
  next.jobAction({action:'resume',id});await delay(20);
  assert.equal(calls.length,1);
  next.jobAction({action:'start'});
  await until(()=>next.getState().jobs.items[0].status==='completed');
  assert.equal(calls[1].opts.mode,'read-only');assert.match(calls[1].text,/partial answer/);
});
test('queued writes preserve review snapshots and block further turns until review',async t=>{
  const {a,h,add,start,state,calls}=await fixture(t,({opts})=>{
    if(opts.mode==='workspace-write')fs.writeFileSync(path.join(opts.cwd,'new.md'),'test');
    return 'success';
  });
  assert.throws(()=>add('bad',{mode:'workspace-write'}));
  const first=add('write',{mode:'workspace-write',confirmWrite:true});
  const second=add('check');
  start();await until(()=>state(first).status==='completed');
  assert.equal(calls.length,1);assert.equal(state(second).blocked,'review');
  assert(h.reviewPending);
  const id=state(first).refs[0].id;
  assert.throws(()=>h.deleteTask(id));
  h.openTask(id);
  const file=h.getState().review.files[0];
  assert.equal(file.path,'new.md');
  await h.resolveChange({id:file.id,action:'undo'});
  assert(!fs.existsSync(path.join(a,'new.md')));
  await until(()=>state(second).status==='completed');
  assert.equal(calls.length,2);assert(!h.reviewPending);
});
test('changed project roots, denied grants and removed jobs never send',async t=>{
  const {h,add,calls,start,state,a}=await fixture(t);
  assert.throws(()=>add('alien',{cwd:os.tmpdir()}));
  h.jobAction({action:'remove',id:add('discard')});
  await h.configureApi({model:'m',endpoint:'https://example.invalid/v1',protocol:'openai'});
  const denied=add('no write',{mode:'workspace-write',confirmWrite:true,provider:'api'});
  start();await until(()=>state(denied).status==='failed');
  h.jobAction({action:'pause'});
  const id=add('changed root');
  fs.renameSync(a,a+'-old');fs.mkdirSync(a);
  start();await until(()=>state(id).status==='failed');
  assert.equal(calls.length,0);
});

test('a queued text collection is frozen for one read-only job, without a reusable permission or a saved copy',async t=>{
  const {h,add,calls,start,state,vault}=await fixture(t);
  const original='original-material-♥\n'+'A'.repeat(14500)+'END';
  const materials=[{name:'source.txt',text:original,ocr:true,unrecognized:'extra-authority'}];
  const grant={materials,confirmMaterials:true};
  for(const more of [{confirmMaterials:false},{mode:'workspace-write',confirmWrite:true},
    {team:true,confirmTeam:true},{browserTicket:'grant'},{commandApproval:true},{useNotes:true},
    {materials:[{image:'raw-image',name:'image.png'}]},{materials:[{name:'../bad',text:'x'}]},
    {materials:Array(7).fill(materials[0])}]){
    assert.throws(()=>add('blocked',{...grant,...more}));
  }
  const id=add('What follows?',grant);
  assert(h.jobs.hasCopies);
  assert(!h.jobs.volatileJobs);
  materials[0].text='other-content';
  assert.deepEqual(state(id).fileNames,['source.txt']);
  assert(!JSON.stringify(h.getState()).includes('original-material'));
  assert(!JSON.stringify(h.getState()).includes('proof'));
  const saved=vault.decryptString(fs.readFileSync(h.jobs.file));
  for(const text of ['original-material','other-content','extra-authority'])assert(!saved.includes(text));
  start();
  await until(()=>['completed','failed'].includes(state(id).status));
  assert.equal(state(id).status,'completed',state(id).error);
  assert.equal(calls.length,1);
  assert(calls[0].text.includes('original-material')&&!calls[0].text.includes('other-content'));
  assert.equal(JSON.parse(calls[0].args.readMaterial({id:'M1',offset:original.length-3})).text,'END');
  assert(!JSON.stringify(h.getState()).includes('original-material'));
  assert(!fs.readFileSync(path.join(h.cwd,'..','history.json'),'utf8').includes('original-material'));
  assert(!h.jobs.hasCopies);
  assert(!vault.decryptString(fs.readFileSync(h.jobs.file)).includes('source.txt'));
  const plain=add('plain');
  await until(()=>state(plain).status==='completed');
  assert.equal(calls[1].text,'plain');
  assert(!calls[1].args.readMaterial);
});
test('restart requires an explicit grant for the original text, origin, order and model',async t=>{
  const {a,b,h,boot,calls,add}=await fixture(t);
  const materials=[{name:'app.md',text:'provided A'},{name:'note.csv',text:'date,price\nMay,9',truncated:true}];
  const id=add('summary',{materials,confirmMaterials:true});
  await h.close();
  const next=await boot();
  const args={action:'resume',id,cwd:a,confirmMaterials:true,materials,provider:'codex',model:''};
  const act=extra=>next.jobAction({...args,...extra});
  next.jobAction({action:'start'});
  for(const extra of [{provider:'agy'},{model:'changed'},{cwd:b},{confirmMaterials:false},
    {materials:[]},{materials:[...materials].reverse()},{materials:[{...materials[0],text:'provided B'},materials[1]]},
    {materials:[materials[0],{...materials[1],truncated:false}]},{materials:[{...materials[0],ocr:true},materials[1]]}]){
    assert.throws(()=>act(extra));
  }
  await next.selectProject(b);
  assert.throws(()=>act({}));
  assert.equal(calls.length,0);
  await next.selectProject(a);
  act({});
  await until(()=>next.getState().jobs.items[0].status==='completed');
  assert.equal(calls.length,1);
  assert(calls[0].text.includes('provided A')&&calls[0].text.includes('May,9'));
});
test('queue size counts only pending parsed copies and removal releases capacity',async t=>{
  const {h,add,calls}=await fixture(t);
  const files={confirmMaterials:true,materials:Array.from({length:6},(_,i)=>({name:i+'.txt',text:'x'.repeat(400000)}))};
  const first=add('one',files);
  add('two',files);
  assert.throws(()=>add('overflow',files),/480/);
  h.jobAction({action:'remove',id:first});
  add('three',files);
  assert.equal(calls.length,0);
});
test('a single Antigravity job uses approved text during client startup, never image bytes or other fields',async t=>{
  const {h,add,calls,state,start}=await fixture(t);
  await h.connectGoogle();
  const source={name:'notes.md',text:'Beta note\n'.repeat(3000),other:'discard'};
  const id=add('find beta',{provider:'agy',model:'neon',anticipate:true,materials:[source],confirmMaterials:true});
  start();await until(()=>['failed','completed'].includes(state(id).status));
  assert.equal(state(id).status,'completed',state(id).error);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].args.materials,[{name:'notes.md',text:source.text,truncated:false,ocr:false}]);
});
