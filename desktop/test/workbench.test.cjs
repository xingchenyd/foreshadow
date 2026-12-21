'use strict';
const {test} = require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createCipheriv,createDecipheriv,randomBytes}=require('node:crypto');
const {Workbench}=require('../workbench.cjs');
const {validateServer}=require('../storage.cjs');

const ask={text:'first',provider:'codex',mode:'read-only',model:'',prefetch:'smart',taskType:'debug',gitHistory:true};
const write={...ask,mode:'workspace-write'};
function fakeVault() {
  const key=randomBytes(32);
  return {
    isEncryptionAvailable:()=>true,
    encryptString(s) {
      const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);
      const data=Buffer.concat([c.update(s,'utf8'),c.final()]);
      return Buffer.concat([iv,c.getAuthTag(),data]);
    },
    decryptString(b) {
      const d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
      d.setAuthTag(b.subarray(12,28));
      return Buffer.concat([d.update(b.subarray(28)),d.final()]).toString();
    }
  };
}
async function fixture(t,answer=()=> 'ok') {
  const selected=fs.mkdtempSync(path.join(os.tmpdir(),'fs-wb-'));
  const tmp=fs.realpathSync.native(selected);
  const a=path.join(tmp,'alpha'),b=path.join(tmp,'beta');
  fs.mkdirSync(a);fs.mkdirSync(b);
  const file=path.join(a,'cart.ts');
  fs.writeFileSync(file,'existing edits\n');
  const all=[],submitted=[],starts=[],vault=fakeVault();
  const historyFile=path.join(tmp,'state','history.json');
  async function boot() {
    const wb=new Workbench({historyFile,vault,update(){},createCodex(emit) {
      let settings;
      return {
        connect:async()=>({ready:true,auth:'chatgpt',models:[]}),
        async start(o) { starts.push(o);settings=o;return {model:'sample'}; },
        async send(prompt) {
          submitted.push(prompt);
          const text=await answer(prompt,settings,emit);
          return {text,status:'completed'};
        },
        stop(){},close(){}
      };
    }});
    all.push(wb);
    await wb.reconnect();
    return wb;
  }
  t.after(async()=>{for(const s of all) await s.close();fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5});});
  const wb=await boot();
  // TEMP can contain a short user directory on Windows runners. Exercise
  // selection with the original spelling, but compare against the native path.
  await wb.selectProject(path.join(selected,'alpha'));
  assert.equal(wb.getState().cwd, a);
  return {wb,boot,a,b,file,historyFile,submitted,starts,tmp,vault};
}
async function run(wb,options=ask) {
  wb.run(options);
  await wb.active.pending.done;
  return wb.getState();
}

test('encrypted review survives a restart, restores pre-existing edits, stores decisions, and protects newer edits',async t=>{
  const {wb,boot,a,file,historyFile}=await fixture(t,()=>{
    fs.writeFileSync(file,'model changed this file\n');
    fs.writeFileSync(path.join(a,'new.ts'),'code sample\n');
    return 'success';
  });
  const s=await run(wb,write);
  assert.equal(s.review.files.length,2);
  wb.saveCheckpoint();
  const id=wb.getState().checkpointActive;
  const checkpoint=path.join(path.dirname(historyFile),'checkpoints',id+'.point');
  const bytes=fs.readFileSync(checkpoint);
  assert(!bytes.includes('model changed'));
  assert(!bytes.includes('cart.ts'));
  assert(!fs.readFileSync(historyFile,'utf8').includes('existing edits'));
  await wb.close();
  const second=await boot();
  assert.equal(second.getState().checkpoints[0].count,2);
  fs.writeFileSync(path.join(a,'new.ts'),'external edits');
  await second.openCheckpoint(id);
  const [edit,created]=second.getState().review.files;
  assert.equal(created.canUndo,false);
  assert.equal(edit.canUndo,true);
  await second.resolveChange({id:edit.id,action:'undo'});
  assert.equal(fs.readFileSync(file,'utf8'),'existing edits\n');
  assert.equal(fs.readFileSync(path.join(a,'new.ts'),'utf8'),'external edits');
  await second.openCheckpoint(id);
  assert.equal(second.getState().review.files[0].status,'undone');
  second.deleteCheckpoint(id);
  assert(!fs.existsSync(checkpoint));
});
test('checkpoints are project-specific and fail closed when encryption is unavailable',async t=>{
  const {wb,file,vault,b}=await fixture(t,()=>{fs.writeFileSync(file,'changed');return 'ok';});
  await run(wb,write);
  vault.isEncryptionAvailable=()=>false;
  assert.throws(()=>wb.saveCheckpoint(),/加密/);
  vault.isEncryptionAvailable=()=>true;
  wb.saveCheckpoint();
  const id=wb.getState().checkpointActive;
  await wb.selectProject(b);
  assert.deepEqual(wb.getState().checkpoints,[]);
  await assert.rejects(wb.openCheckpoint(id),/检查点/);
  assert.throws(()=>wb.deleteCheckpoint(id));
});
test('history resumes into a read-only draft, includes a bounded excerpt only on explicit send',async t=>{
  const {wb,boot,starts,submitted}=await fixture(t,()=> 'reply'.repeat(2400));
  const s=await run(wb,write);
  assert.equal(starts[0].taskType,'debug');
  assert.equal(starts[0].gitHistory,true);
  await wb.close();
  const other=await boot();
  other.openTask(s.activeId);
  other.resumeTask();
  assert.equal(submitted.length,1);
  assert.equal(other.getState().sessions[0].mode,'read-only');
  assert.equal(other.getState().sessions[0].status,'draft');
  assert.equal(other.getState().canContinue,true);
  const second=await run(other,{text:'again'});
  assert.notEqual(second.activeId,s.activeId);
  assert.equal(starts[1].gitHistory,false);
  assert.match(submitted[1],/reply/);
  assert.ok(submitted[1].length<5300);
  assert.ok(submitted[1].endsWith('again'));
  assert.ok(second.elapsedMs>=0);
});
test('separate projects run concurrently, reject nested roots and preserve ownership of replies',async t=>{
  const waiting=new Map();
  const {wb,a,b}=await fixture(t,(_,settings)=>new Promise(resolve=>waiting.set(settings.cwd,resolve)));
  const sub=path.join(a,'nested');fs.mkdirSync(sub);
  wb.run(ask);
  const first=wb.active.pending;
  await wb.selectProject(sub);
  await wb.reconnect();
  assert.throws(()=>wb.run(ask),/已有任务/);
  await wb.selectProject(b);
  wb.run({...ask,text:'second'});
  const second=wb.active.pending;
  await new Promise(r=>setImmediate(r));
  assert.equal(wb.getState().activeCount,2);
  await wb.newTask();
  const next=wb.active;
  assert(!wb.getState().busy);
  assert.equal(wb.getState().activeId,null);
  assert.throws(()=>wb.run(ask),/已有任务|执行位置/);
  assert.equal(wb.activeCount,2);
  assert.equal(wb.slots.length,3);
  await wb.newTask();
  assert.equal(wb.active,next);
  assert.equal(wb.slots.length,3);
  wb.openTask(first.task.id);
  assert.equal(wb.getState().cwd,a);
  waiting.get(b)('only beta');
  await second.done;
  assert(!wb.getState().messages.some(m=>m.text==='only beta'));
  waiting.get(a)('only alpha');
  await first.done;
  assert.equal(wb.getState().messages.at(-1).text,'only alpha');
  wb.openTask(second.task.id);
  assert.equal(wb.getState().messages.at(-1).text,'only beta');
});
test('file tree, capped UTF-8 preview and protected paths',async t=>{
  const {wb,a}=await fixture(t);
  fs.writeFileSync(path.join(a,'.env'),'hidden');
  fs.mkdirSync(path.join(a,'src'));
  fs.writeFileSync(path.join(a,'src','data.ts'),'文'.repeat(90100));
  assert.deepEqual((await wb.listFiles('')).map(f=>f.name),['src','cart.ts']);
  const data=await wb.previewFile('src/data.ts');
  assert.equal(data.truncated,true);
  assert(!data.content.includes('\uFFFD'));
  for(const name of ['.env','../other','/etc/test','C:/invalid']) await assert.rejects(wb.previewFile(name));
  assert.equal(await wb.gitInfo(),null);
});
test('file finder ranks names, paths and abbreviations without returning content, private entries or links',async t=>{
  const {wb,a,b}=await fixture(t);
  const writeFile=(file,contents='private text')=>{
    const name=path.join(a,file);
    fs.mkdirSync(path.dirname(name),{recursive:true});
    fs.writeFileSync(name,contents);
  };
  for(const file of ['README.md','src/cart-helper.ts','src/订单.ts','src/cart.ts','src/oldcart.ts',
    'src/.env.prod','node_modules/deps/library.js','.git/config','dist/generated.js','.ssh/config',
    'src/secret.pem','.npmrc','src/private.key','src/.foreshadow-data/a.ts','.aws/credentials']) writeFile(file);
  fs.writeFileSync(path.join(b,'outside.ts'),'not in this project');
  fs.symlinkSync(b,path.join(a,'external'),process.platform==='win32'?'junction':'dir');
  fs.linkSync(path.join(b,'outside.ts'),path.join(a,'alias.ts'));
  const all=await wb.findFiles({});
  assert.equal(all.truncated,false);
  assert.equal(all.paths[0],'README.md');
  assert.deepEqual(all.paths.sort(),['README.md','cart.ts','src/cart-helper.ts','src/cart.ts','src/oldcart.ts','src/订单.ts']);
  assert.deepEqual(await wb.findFiles({query:'CART.TS',limit:2}),{paths:['cart.ts','src/cart.ts'],truncated:true});
  assert.deepEqual(await wb.findFiles({query:'src\\订单'}),{paths:['src/订单.ts'],truncated:false});
  assert.deepEqual(await wb.findFiles({query:'crthlpr'}),{paths:['src/cart-helper.ts'],truncated:false});
  assert.deepEqual((await wb.findFiles({query:'outside'})).paths,[]);
  await assert.rejects(wb.findFiles({query:'X'.repeat(513)}));
  await assert.rejects(wb.findFiles({query:{}}));
  await assert.rejects(wb.findFiles({limit:0}));
});
test('a superseded search or a changed root never returns another project’s paths',async t=>{
  const {wb,a,b}=await fixture(t);
  for(let i=0;i<100;i++) fs.writeFileSync(path.join(a,'item-'+i+'.ts'),'');
  const first=wb.findFiles({query:'item'});
  const latest=wb.findFiles({limit:200});
  assert.deepEqual(await first,{paths:[],truncated:true});
  const result=await latest;
  assert.equal(result.paths.length,80);
  assert(result.truncated);
  const changed=wb.findFiles({query:'cart'});
  await wb.selectProject(b);
  assert.deepEqual(await changed,{paths:[],truncated:true});
  assert.deepEqual(await wb.findFiles({query:'cart'}),{paths:[],truncated:false});
});
test('recent projects use task ids, reopen an empty view and never inherit a write grant or send a turn',async t=>{
  const {wb,boot,a,b,submitted,starts}=await fixture(t);
  const old=await run(wb,write);
  await wb.selectProject(b);
  await wb.close();
  const next=await boot();
  for (const invalid of [a,{id:old.activeId},'missing',null]) await assert.rejects(next.openProjectFromTask(invalid));
  assert.equal(next.cwd,b);
  await next.openProjectFromTask(old.activeId);
  const view=next.getState();
  assert.equal(view.cwd,a);
  assert.equal(view.activeId,null);
  assert(!view.canContinue);
  assert.deepEqual(view.messages,[]);
  assert.equal(view.sessions.length,1);
  assert.equal(submitted.length,1);
  assert.equal(starts.length,1);
  const fresh=await run(next,ask);
  assert.notEqual(fresh.activeId,old.activeId);
  assert.equal(starts[1].mode,'read-only');
  assert.equal(starts[1].cwd,a);
  next.openTask(old.activeId);
  assert.equal(next.getState().messages.at(-1).text,'ok');
});
test('recent projects preserve background turns and reject history paths replaced with links',async t=>{
  let done;
  const {wb,a,b,tmp}=await fixture(t,prompt=>prompt==='wait'?new Promise(resolve=>{done=resolve;}):'ready');
  const previous=await run(wb);
  await wb.selectProject(b);
  wb.run({...ask,text:'wait'});
  const pending=wb.active.pending;
  await wb.openProjectFromTask(previous.activeId);
  assert.equal(wb.cwd,a);
  assert.equal(wb.getState().activeCount,1);
  assert.equal(wb.getState().activeId,null);
  wb.openTask(pending.task.id);
  assert.equal(wb.cwd,b);
  done('finished');
  await pending.done;
  assert.equal(wb.getState().messages.at(-1).text,'finished');
  fs.renameSync(a,path.join(tmp,'old-alpha'));
  await assert.rejects(wb.openProjectFromTask(previous.activeId));
  fs.symlinkSync(b,a,process.platform==='win32'?'junction':'dir');
  await assert.rejects(wb.openProjectFromTask(previous.activeId));
  assert.equal(wb.getState().activeId,pending.task.id);
});
test('branch listing and switching preserve dirty changes and never auto-stash',async t=>{
  const {wb,a,file}=await fixture(t);
  const git=(...args)=>execFileSync('git',args,{cwd:a,windowsHide:true,stdio:'pipe'});
  git('init','-b','main'); git('add','cart.ts');
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-m','fixture');
  assert.equal((await wb.gitInfo()).branch,'main');
  assert.equal((await wb.switchBranch({name:'codex/check',create:true})).branch,'codex/check');
  assert.equal((await wb.switchBranch({name:'main'})).branch,'main');
  fs.writeFileSync(file,'uncommitted');
  assert.equal((await wb.gitInfo()).changes[0].path,'cart.ts');
  await assert.rejects(wb.switchBranch({name:'codex/check'}),/改动/);
  assert.equal(fs.readFileSync(file,'utf8'),'uncommitted');
});
test('manual shell runs in the chosen project and can stop a long command',async t=>{
  const {wb}=await fixture(t);
  wb.runCommand('echo FORESHADOW_TEST');
  await wb.terminal.done;
  assert.match(wb.getState().terminal.output,/FORESHADOW_TEST/);
  wb.runCommand(process.platform==='win32'?'Start-Sleep -Seconds 20':'sleep 20');
  assert.throws(()=>wb.run(ask));
  await wb.stopCommand();
  assert.equal(wb.getState().terminal.running,false);
});
test('MCP registration persists outside the project and is applied to new sessions only',async t=>{
  const {wb,boot,starts}=await fixture(t);
  const server={name:'sample',command:process.execPath,args:['example.js'],enabled:true};
  for(const bad of [{name:'foreshadow'},{command:'node'},{args:['--api-key']}]) assert.throws(()=>validateServer({...server,...bad}));
  wb.saveServer(server);
  const other=await boot();
  await run(other);
  assert.deepEqual(starts[0].servers,[server]);
  other.removeServer('sample');
  assert.deepEqual(other.getState().servers,[]);
});

test('ordinary navigation retains two live threads and never replays a question on switch',async t=>{
  const {wb,submitted,starts,a,b}=await fixture(t);
  const first=await run(wb,{...ask,text:'First brief'});
  const slot=wb.active;
  await wb.newTask();
  assert.equal(wb.getState().activeId,null);
  assert.equal(wb.getState().cwd,a);
  assert.equal(submitted.length,1);
  assert.notEqual(wb.active,slot);
  const second=await run(wb,{...ask,text:'Second brief'});
  assert(second.sessions.find(s=>s.id===first.activeId).continuable);
  wb.openTask(first.activeId);
  assert(wb.getState().canContinue);
  assert.equal(wb.active,slot);
  assert(!wb.getState().messages.some(m=>m.text==='Second brief'));
  await run(wb,{text:'First follow-up'});
  wb.openTask(second.activeId);
  assert(wb.getState().canContinue);
  await run(wb,{text:'Second follow-up'});
  assert.equal(starts.length,2);
  assert.deepEqual(submitted,['First brief','Second brief','First follow-up','Second follow-up']);
  await wb.selectProject(b);
  const third=await run(wb,{...ask,text:'New project'});
  assert.equal(starts.length,3);
  assert.equal(third.cwd,b);
  assert.equal(wb.slots.length,2);
  wb.openTask(first.activeId);
  assert(!wb.getState().canContinue);
  wb.openTask(second.activeId);
  assert.equal(wb.cwd,a);
  assert(wb.getState().canContinue);
  wb.openTask(third.activeId);
  assert(wb.getState().canContinue);
});

test('a live conversation cannot silently attach itself to a newly created folder of the same name',async t=>{
  const {wb,a,submitted}=await fixture(t);
  const first=await run(wb);
  await wb.newTask();
  fs.renameSync(a,a+'-before');
  fs.mkdirSync(a);
  wb.openTask(first.activeId);
  assert.throws(()=>wb.run({text:'continue'}),/目录已更换/);
  assert.equal(submitted.length,1);
});

test('a parked review stays reachable from a new task until checkpointed',async t=>{
  const {wb,file}=await fixture(t,()=>{fs.writeFileSync(file,'changed');return 'ok';});
  const first=await run(wb,write);
  await wb.newTask();
  assert.equal(wb.getState().activeId,null);
  assert(wb.getState().sessions.find(s=>s.id===first.activeId).unsavedReview);
  wb.openTask(first.activeId);
  assert.equal(wb.getState().review.files.length,1);
  wb.saveCheckpoint();
  assert(!wb.getState().sessions.find(s=>s.id===first.activeId).unsavedReview);
});

test('inspect only accepted attachment excerpts for the foreground turn without copying them into state or history',async t=>{
  const {wb,submitted,historyFile}=await fixture(t);
  const payload='Indigo cargo moved to Nacre House. <b>Literal</b>';
  const material='General ledger. '.repeat(1600)+payload+' Ordinary service. '.repeat(1500);
  const request={...ask,text:'Where did Indigo cargo move?',anticipate:true,materials:[{name:'cargo.txt',text:material}]};
  let state=await run(wb,request);
  assert.deepEqual(state.excerptPreview.available,[true]);
  const id=state.activeId,arg={id,key:state.excerptPreview.key,index:0};
  const picked=wb.inspectExcerpts(arg);
  const section=picked.spans.find(s=>s.text.includes(payload));
  assert(section);
  assert(submitted[0].includes(JSON.stringify(section)));
  assert.equal(section.text,material.slice(section.offset,section.offset+section.text.length));
  assert(!JSON.stringify(state).includes('Nacre House'));
  assert(!fs.readFileSync(historyFile,'utf8').includes('Nacre House'));
  for(const patch of [{key:''},{id:'another'},{index:-1},{index:1},{index:'0'},{index:0.1}])
    assert.equal(wb.inspectExcerpts({...arg,...patch}),null);
  picked.spans.length=0;
  assert(wb.inspectExcerpts(arg).spans.length);
  state=await run(wb,request);
  assert.equal(wb.inspectExcerpts(arg),null);
  assert(state.excerptPreview);
  arg.key=state.excerptPreview.key;
  wb.newTask();
  wb.openTask(id);
  assert.equal(wb.inspectExcerpts(arg),null);
  assert.equal(wb.getState().excerptPreview,undefined);
});
test('whole files and project references create no duplicate attachment preview',async t=>{
  const {wb}=await fixture(t);
  for(const extra of [{text:'inspect @cart.ts'}, {materials:[{name:'brief.txt',text:'read once.'}]}]){
    const state=await run(wb,{...ask,anticipate:true,...extra});
    assert.equal(state.excerptPreview,undefined);
  }
});
test('failed turns cannot expose proposed excerpts',async t=>{
  const {wb}=await fixture(t,()=>{throw Error('Provider disconnected');});
  const state=await run(wb,{...ask,text:'Inspect the Indigo entries',anticipate:true,
    materials:[{name:'note.txt',text:'Indigo moved to a new address. '.repeat(1200)}]});
  assert.equal(state.sessions[0].status,'error');
  assert.equal(state.excerptPreview,undefined);
});

test('bookmarks migrate once, survive history rotation and remain separate from messages after restart',async t=>{
  const {wb,boot,submitted}=await fixture(t);
  const id=(await run(wb)).activeId;
  wb.organizeTask({action:'migrate',ids:[id,'expired']});
  wb.organizeTask({action:'title',id,value:'  核查二季度数据  '});
  for(let i=0;i<42;i++){
    await wb.newTask();
    await run(wb,{...ask,text:'job '+i});
  }
  const next=await boot();
  const rows=next.getState().sessions;
  assert.equal(rows.length,41);
  assert.equal(rows.filter(s=>s.bookmarked).length,1);
  assert.equal(rows.find(s=>s.id===id).title,'核查二季度数据');
  assert(!rows.some(s=>s.title==='job 1'));
  next.openTask(id);
  assert.equal(next.getState().messages[0].text,ask.text);
  assert(!submitted.some(prompt=>JSON.stringify(prompt).includes('核查二季度数据')));
  next.organizeTask({action:'pin',id,value:false});
  next.organizeTask({action:'migrate',ids:[id]});
  assert.equal(next.active.current.bookmarked,false);
  await next.newTask();
  assert.equal((await run(next)).sessions.length,40);
});

test('invalid or unsaved titles do not rename the task, leak a key, or update activity',async t=>{
  const {wb}=await fixture(t);
  const id=(await run(wb)).activeId;
  const row=wb.active.current;
  const before={...row};
  wb.active.api={apiKey:'private-key-for-test'};
  const rename=value=>wb.organizeTask({action:'title',id,value});
  for(const v of [null,0,'',' ','x\ny','x\u202eok','\ud800','x'.repeat(101),'a private-key-for-test z'])
    assert.throws(()=>rename(v),error=>!error.message.includes('private-key-for-test'));
  wb.active.api=null;
  assert.throws(()=>wb.organizeTask({action:'title',id:'unknown',value:'x'}));
  assert.throws(()=>wb.organizeTask({action:'pin',id,value:1}));
  const save=wb.active.save;
  wb.active.save=()=>{throw Error('disk full');};
  assert.throws(()=>rename('after'),/保存失败/);
  assert.throws(()=>wb.organizeTask({action:'pin',id,value:true}),/保存失败/);
  assert.deepEqual(row,before);
  wb.active.save=save;
  rename('after');
  assert.equal(row.title,'after');
  assert.equal(row.updatedAt,before.updatedAt);
});

test('rotation keeps recently continued work, active reviews and queued follow-ups',()=>{
  const {addTask,organize}=require('../task-list.cjs');
  const tasks=Array.from({length:40},(_,i)=>({id:String(i),updatedAt:i?i:1000}));
  const lane={history:{tasks},save(){}};
  const pin=id=>organize(lane,{action:'pin',id:String(id),value:true});
  tasks[1].status='running';
  addTask(tasks,{id:'40',updatedAt:1001},id=>['2','3'].includes(id));
  assert.equal(tasks.length,40);
  assert(!tasks.some(t=>t.id==='4'));
  for(const t of tasks)pin(t.id);
  addTask(tasks,{id:'41',updatedAt:1002});
  assert.throws(()=>pin('41'),/40/);
  assert.equal(tasks[0].bookmarked,undefined);
  assert.equal(tasks.filter(t=>t.bookmarked).length,40);
});

test('unsent draft protection only covers known tasks, ends on clear or restart, and saves no draft content',async t=>{
  const {wb,boot,historyFile}=await fixture(t,()=> 'done');
  const {activeId:id}=await run(wb);
  await wb.newTask();
  wb.draftStatus({dirty:true,ids:['invented',id],text:'never save this draft',english:true});
  assert.equal(wb.unsent,true);
  assert.deepEqual([...wb.drafts],[id]);
  assert.equal(wb.active.keepTask(id),true);
  assert.equal(wb.english,true);
  assert.equal(wb.active.keepTask('invented'),false);
  wb.active.save();
  assert.doesNotMatch(fs.readFileSync(historyFile,'utf8'),/never save this draft/);
  const restarted=await boot();
  assert.equal(restarted.drafts.size,0);
  assert.ok(!restarted.unsent);
  wb.draftStatus({dirty:false,ids:[],english:false});
  assert.equal(wb.unsent,false);
  assert.equal(wb.drafts.size,0);
});

test('task search is literal, prefers the latest matching message and never reads other record fields',async()=>{
  const {findTaskText}=require('../task-list.cjs');
  const find='(a+)+[x].*?';
  const tasks=[{id:'1',provider:'api',messages:[
    {role:'user',text:find+' old'},
    {role:'assistant',text:'long begin '+'文'.repeat(112)+find+' 中文  \n\u202etest'+' tail'.repeat(60)+' other end',note:'private note'},
    {role:'assistant',text:find+' Provisional',partial:true},
    {role:'tool',text:find+' private tool',name:'read_file'},
    {role:'reference',text:find+' private excerpt'},
  ]},{id:'2',provider:'codex',messages:[{role:'user',text:'中文'}]},
  {id:'3',provider:'local',messages:[{role:'assistant',text:find}]},
  {id:'4',messages:[{role:'user',text:'aaaaxZZZ'}]}];
  const saved=structuredClone(tasks);
  const rows=await findTaskText(tasks,find.toUpperCase());
  assert.equal(rows.length,1);
  assert.equal(rows[0].index,1);
  assert.equal(rows[0].role,'assistant');
  assert.equal(rows[0].id,'1');
  assert(rows[0].snippet.includes('中文 test'));
  assert(rows[0].snippet.length<=find.length+82);
  assert.doesNotMatch(JSON.stringify(rows),/old|begin|other end|Provisional|private|\u202e/);
  assert.deepEqual((await findTaskText(tasks,' 中文 ')).map(r=>r.id),['1','2']);
  for(const q of [{},null,'','  ','\t','\u0000','\udc00','文'.repeat(161)]){
    assert.deepEqual(await findTaskText(tasks,q),[]);
  }
  assert.deepEqual(await findTaskText(tasks,find,AbortSignal.abort()),[]);
  assert.deepEqual(tasks,saved);
});

test('looking up a task by message does not open a thread, run a model, add a message or leave an index',async t=>{
  const {wb,historyFile,submitted}=await fixture(t,()=> '已交付 27 本书。');
  const result=await run(wb,{...ask,text:'清点库存。'});
  wb.newTask();
  const before=fs.readFileSync(historyFile);
  const [hit]=await wb.findTaskText('27 本');
  assert.equal(hit.id,result.activeId);
  assert.equal(hit.role,'assistant');
  assert.equal(wb.getState().activeId,null);
  assert.deepEqual(before,fs.readFileSync(historyFile));
  assert.equal(submitted.length,1);
  wb.deleteTask(result.activeId);
  assert.deepEqual(await wb.findTaskText('27 本'),[]);
});
