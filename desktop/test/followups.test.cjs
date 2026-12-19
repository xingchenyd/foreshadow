'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {setImmediate:tick}=require('node:timers/promises');
const {Workbench}=require('../workbench.cjs');
const {CodexSession}=require('../codex.cjs');

const ask={text:'first',provider:'codex',mode:'read-only',model:'',prefetch:'adaptive'};
async function fixture(t) {
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fs-follow-')));
  const cwd=path.join(dir,'project'),historyFile=path.join(dir,'session','history.json');
  fs.mkdirSync(cwd);
  const key=crypto.randomBytes(32),vault={
    isEncryptionAvailable:()=>true,
    encryptString(msg) {
      const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
      const b=Buffer.concat([c.update(msg,'utf8'),c.final()]);
      return Buffer.concat([iv,c.getAuthTag(),b]);
    },
    decryptString(b) {
      const c=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
      c.setAuthTag(b.subarray(12,28));
      return Buffer.concat([c.update(b.subarray(28)),c.final()]).toString();
    }
  };
  const hosts=[],turns=[],starts=[],steers=[];
  async function boot() {
    const h=new Workbench({historyFile,vault,update(){},createCodex(){
      let call;
      return {
        async connect(){return {ready:true,auth:'chatgpt',models:[]};},
        async start(opts){starts.push(opts);return {model:'example'};},
        async send(text,options){
          const {promise,resolve,reject}=Promise.withResolvers();
          call={text,options,finish:()=>resolve({status:'completed',text:'ok'}),reject,resolve};
          turns.push(call);
          return promise;
        },
        get canSteer(){return !!call;},
        async steer(text){
          const {promise,resolve,reject}=Promise.withResolvers();
          steers.push({text,resolve,reject});
          return promise;
        },
        stop(){call?.resolve({status:'interrupted'});},close(){this.stop();}
      };
    }});
    hosts.push(h);
    await h.reconnect();
    return h;
  }
  t.after(async()=>{
    for(const h of hosts)await h.close();
    assert.equal(path.dirname(fs.realpathSync.native(dir)),fs.realpathSync.native(os.tmpdir()));
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
  });
  const h=await boot();
  await h.selectProject(cwd);
  return {h,boot,turns,starts,steers,historyFile,cwd,vault};
}
const data=h=>h.getState().followUps;
const action=(h,action,fields={})=>h.followUp({taskId:h.active.activeId,turn:data(h).turn,action,...fields});
const add=(h,text)=>action(h,'add',{text});
const resume=h=>action(h,'resume',{id:data(h).items[0].id});

test('follow-ups edit, reorder and drain once on the same read-only conversation',async t=>{
  const {h,turns,starts}=await fixture(t);
  h.run(ask);
  const key=data(h).turn;
  add(h,'later'); add(h,'earlier'); add(h,'remove');
  const [a,b,c]=data(h).items;
  action(h,'remove',{id:c.id});
  action(h,'up',{id:b.id});
  action(h,'pause');
  action(h,'edit',{id:a.id,text:'revised'});
  assert.deepEqual(data(h).items.map(m=>m.text),['earlier','revised']);
  resume(h);
  await tick();
  turns[0].finish();await tick();
  assert.throws(()=>action(h,'add',{turn:key,text:'stale'}),/变化/);
  assert.throws(()=>h.stop({taskId:h.active.activeId,turn:key}),/变化/);
  turns[1].finish();await tick();
  turns[2].finish();await tick();
  assert.equal(h.active.pending,null);
  assert.equal(data(h).items.length,0);
  assert.equal(starts.length,1);
  assert.deepEqual(turns.map(r=>r.text),['first','earlier','revised']);
  assert.equal(turns[1].options.browsePage,undefined);
  assert.equal(turns[1].options.runApproved,undefined);
});

test('navigation pauses pending text, never delivers it to another task, or on returning',async t=>{
  const {h,turns}=await fixture(t);
  h.run(ask);
  await tick();
  const taskId=h.active.activeId,turn=data(h).turn;
  add(h,'private follow-up');
  h.newTask();
  assert.equal(data(h).items.length,0);
  assert(!JSON.stringify(h.getState()).includes('private follow-up'));
  assert.throws(()=>h.followUp({action:'add',text:'old',taskId,turn}),/变化/);
  h.openTask(taskId);
  turns[0].finish();await tick();
  assert.equal(turns.length,1);
  assert.equal(data(h).reason,'switch');
  resume(h);
  assert.equal(turns[1].text,'private follow-up');
});

test('stop preserves encrypted unsent text and never restarts it without an explicit resume',async t=>{
  const {h,boot,historyFile,turns}=await fixture(t);
  h.run(ask);await tick();
  const id=h.active.activeId;
  add(h,'held after stop');
  await h.stop();await tick();
  assert.equal(data(h).reason,'stop');
  assert.equal(turns.length,1);
  await h.close();
  for (const f of [historyFile,path.join(path.dirname(historyFile),'followups.bin')]) {
    assert(!fs.readFileSync(f).includes('held after stop'));
  }
  const again=await boot();
  again.openTask(id);
  assert.equal(data(again).reason,'restore');
  assert.throws(()=>resume(again),/变化/);
  again.resumeTask();
  assert.equal(data(again).items[0].text,'held after stop');
  assert.equal(turns.length,1);
  resume(again);await tick();
  assert(turns[1].text.endsWith('held after stop'));
  again.openTask(id);
  assert.equal(data(again).items.length,0);
});

test('failed turns, replaced roots, stale edits and secret material fail closed',async t=>{
  const {h,turns,cwd}=await fixture(t);
  h.run(ask);await tick();
  assert.throws(()=>add(h,'password=examplevalue'),/凭据/);
  assert.throws(()=>action(h,'add',{text:'grant',browserTicket:'ticket'}),/变化/);
  assert.throws(()=>action(h,'steer',{text:'grant',mode:'workspace-write'}),/变化/);
  assert.throws(()=>add(h,' '.repeat(8)),/12,000/);
  add(h,'retry?');
  assert.throws(()=>action(h,'edit',{id:data(h).items[0].id,text:'new'}),/变化/);
  turns[0].reject(new Error('fail'));await tick();
  assert.equal(data(h).reason,'failed');
  assert.equal(turns.length,1);
  resume(h);
  add(h,'leave on hold');
  fs.renameSync(cwd,cwd+'.old');
  fs.mkdirSync(cwd);
  turns[1].finish();await tick();
  assert.equal(turns.length,2);
  assert.equal(data(h).reason,'blocked');
});

test('recovery survives a first-turn crash and the history cap without sending an extra turn',async t=>{
  const {h,boot,turns}=await fixture(t);
  h.run(ask);await tick();
  const id=h.active.activeId;
  add(h,'hold this');
  const restart=await boot();
  restart.openTask(id);
  assert.equal(data(restart).reason,'restore');
  assert.equal(data(restart).items[0].text,'hold this');
  assert.equal(turns.length,1);
  h.newTask();
  turns[0].finish();await tick();
  for(let i=0;i<44;i++) {
    const task=h.active.makeTask({cwd:h.cwd,mode:'read-only',provider:'codex'},'task'+i);
    task.status='completed';
  }
  h.notify();
  assert.equal(h.active.history.tasks.length,40);
  assert(h.active.history.tasks.some(r=>r.id===id));
  assert(h.followUps.queues.has(id));
});

test('the queue is bounded and a vault outage never falls back to plaintext drafts',async t=>{
  const {h,historyFile,vault}=await fixture(t);
  vault.encryptString=()=>{throw new Error('locked');};
  h.run(ask);await tick();
  for(let i=0;i<8;i++)add(h,'temporary note '+i);
  assert.equal(data(h).persistent,false);
  assert.throws(()=>add(h,'excess'),/已满/);
  assert(!fs.existsSync(path.join(path.dirname(historyFile),'followups.bin')));
  await h.stop();await tick();
  assert.equal(data(h).items.length,8);
  assert(!fs.readFileSync(historyFile,'utf8').includes('temporary note'));
});

test('a write-enabled task requires review and separate consent for each follow-up',async t=>{
  const {h,turns,cwd}=await fixture(t);
  h.run({...ask,mode:'workspace-write'});
  const until=async check=>{for(let i=0;!check()&&i<100;i++)await new Promise(r=>setTimeout(r,10));assert(check());};
  await until(()=>turns.length===1);
  add(h,'one');add(h,'two');
  fs.writeFileSync(path.join(cwd,'sample.js'),'answer');
  turns[0].finish();
  await h.active.pending.done;
  const id=data(h).items[0].id;
  assert.equal(data(h).reason,'write');
  assert.equal(turns.length,1);
  assert.throws(()=>action(h,'resume',{id,confirmWrite:true}),/变化/);
  h.saveCheckpoint();
  assert.throws(()=>action(h,'resume',{id}),/变化/);
  action(h,'resume',{id,confirmWrite:true});
  await until(()=>turns.length===2);
  turns[1].finish();
  await h.active.pending.done;
  assert.equal(turns.length,2);
  assert.equal(data(h).reason,'write');
  assert.equal(data(h).items[0].text,'two');
});

test('steer records only acknowledged input and waits for late acknowledgements before draining',async t=>{
  const {h,steers,turns}=await fixture(t);
  h.run(ask);await tick();
  add(h,'next');
  const ack=action(h,'steer',{text:'check facts first'});
  assert.throws(()=>action(h,'steer',{text:'duplicate'}),/变化/);
  turns[0].finish();await tick();
  assert.equal(turns.length,1);
  steers[0].resolve();
  await ack;await tick();
  assert.equal(turns.length,2);
  assert.deepEqual(h.active.current.messages.filter(m=>m.steered).map(m=>m.text),['check facts first']);
  add(h,'held');
  const bad=action(h,'steer',{text:'not confirmed'});
  steers[1].reject(new Error('unsupported'));
  await assert.rejects(bad,/未确认/);
  turns[1].finish();await tick();
  assert.equal(turns.length,2);
  assert.equal(data(h).reason,'failed');
  assert(!JSON.stringify(h.getState()).includes('not confirmed'));
});

test('official Codex steer uses the exact current thread and expected turn, with no other capabilities',async()=>{
  const s=new CodexSession({codexPath:process.execPath,nodePath:process.execPath,cliPath:__filename});
  s.threadId='th1';
  s.active={id:'t2'};
  s._rpc=async(method,params)=>{
    assert.equal(method,'turn/steer');
    assert.deepEqual(params,{threadId:'th1',expectedTurnId:'t2',input:[{type:'text',text:'prompt',text_elements:[]}]});
    return {turnId:'t2'};
  };
  await s.steer('prompt');
  s._rpc=async()=>({turnId:'wrong'});
  await assert.rejects(s.steer('prompt'),/未确认/);
  s.active.cancel=true;
  await assert.rejects(s.steer('prompt'),/无法接收/);
});

const paper={name:'field-notes.txt',text:'Coloured moons are visible in autumn.'};
const withPin={...ask,materials:[paper],pinSlots:[0],pinned:true};
const pinned=(h,text='cite the source')=>action(h,'add',{text,pinned:true});
const provide=(h,materials=[paper],extra={})=>action(h,'providePins',
  {id:data(h).items[0]?.id,token:data(h).pinRequest,materials,...extra});

test('a queue can reference only the text subset pinned on this read-only turn',async t=>{
  const {h,turns,historyFile,vault}=await fixture(t);
  const other={name:'one-turn.txt',text:'this detail must not follow'};
  h.run({...ask,materials:[other,paper],pinSlots:[1]});
  assert.equal(data(h).pinCount,1);
  pinned(h);pinned(h,'check the source again');
  const queued=data(h);
  assert.equal(queued.items.length,2);
  const json=vault.decryptString(fs.readFileSync(path.join(path.dirname(historyFile),'followups.bin')));
  assert(!json.includes(paper.name)&&!json.includes(paper.text));
  assert.deepEqual(Object.keys(JSON.parse(json)[0].items[0]).sort(),['id','pinned','text']);
  assert(!JSON.stringify(queued).includes(paper.text));
  await tick();turns[0].finish();await tick();
  const token=data(h).pinRequest;
  assert(token);assert.equal(turns.length,1);
  assert.throws(()=>provide(h,[paper],{token:'expired'}),/变化/);
  assert.throws(()=>action(h,'remove',{id:queued.items[0].id}),/变化/);
  provide(h,[paper],{browserTicket:'discarded',commandApproval:true,format:'docx',anticipate:true});
  await tick();
  assert.equal(turns.length,2);
  assert(turns[1].text.includes(paper.text));
  assert(!turns[1].text.includes(other.text));
  assert(!turns[1].text.includes('DOCX'));
  assert.equal(h.active.pending.pin.anticipate,false);
  assert.equal(data(h).items.length,1);
  turns[1].finish();await tick();
  assert.notEqual(token,data(h).pinRequest);
  assert.throws(()=>provide(h,[paper],{token}),/变化/);
  provide(h);await tick();
  assert.equal(turns.length,3);
  assert(turns[2].text.includes(paper.text));
  assert.equal(data(h).items.length,0);
  assert.throws(()=>provide(h),/变化/);
  turns[2].finish();await tick();
});

test('a missing or replaced pin never becomes a plain automatic send',async t=>{
  const {h,turns}=await fixture(t);
  h.run(withPin);await tick();
  pinned(h);
  turns[0].finish();await tick();
  provide(h,[{...paper,text:'a different article'}]);
  assert.equal(turns.length,1);
  assert.equal(data(h).reason,'missing');
  const [{id,missing,text}]=data(h).items;
  assert(missing);
  assert.throws(()=>resume(h),/变化/);
  assert.throws(()=>action(h,'edit',{id,text}),/变化/);
  action(h,'edit',{id,text,asText:true});
  assert.equal(turns.length,1);
  assert(!data(h).items[0].pinned);
  resume(h);await tick();
  assert.equal(turns[1].text,text);
  turns[1].finish();await tick();
});

test('unpin, task switch, pause and restoration invalidate delivery requests',async t=>{
  const {h,turns,boot}=await fixture(t);
  h.run(withPin);await tick();pinned(h);
  const task=h.active.activeId;
  turns[0].finish();await tick();
  const token=data(h).pinRequest;
  action(h,'pause');
  assert.throws(()=>provide(h,[paper],{token}),/变化/);
  resume(h);
  assert(data(h).pinRequest);
  h.newTask();h.openTask(task);
  assert(!data(h).pinRequest);
  assert(data(h).items[0].missing);
  assert.throws(()=>resume(h),/变化/);
  await h.close();
  const again=await boot();
  again.openTask(task);again.resumeTask();
  assert(data(again).items[0].missing);
  assert.throws(()=>resume(again),/变化/);
  assert.equal(turns.length,1);
});

test('only previously attached text qualifies, never a write grant, steer, image or invented slot',async t=>{
  const {h,turns}=await fixture(t);
  const {pinProof}=require('../followups.cjs');
  const all=[paper,{...paper,name:'more.txt'}];
  assert.notEqual(pinProof(all,[0,1]),pinProof(all,[1]));
  for(const slots of [[],[1,0],[0,0],['1'],[-1],[2]])assert.equal(pinProof(all,slots),undefined);
  assert.equal(pinProof([{...paper,image:'image'}],[0]),undefined);
  h.run({...ask,materials:[paper]});await tick();
  assert.throws(()=>pinned(h),/变化/);
  turns[0].finish();await tick();
  await h.newTask();
  h.run({...withPin,mode:'workspace-write'});await tick();
  assert.equal(data(h).pinCount,0);
  assert.throws(()=>pinned(h),/变化/);
  assert.throws(()=>action(h,'steer',{text:'new',pinned:true}),/变化/);
  await h.stop();
});
