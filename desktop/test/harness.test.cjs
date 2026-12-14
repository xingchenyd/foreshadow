'use strict';

// Offline harness coverage. Build the core from the repository root first.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomBytes,createCipheriv,createDecipheriv}=require('node:crypto');
const {createDirectMcp}=require('../../dist/index.js');
const {group,parseHabits,favor}=require('../../dist/mcp/habits.js');
const {Memory,profile}=require('../recall.cjs');
const {focusWindow}=require('../focus.cjs');
const {prepareTurn}=require('../deliverables.cjs');
const {Workspace}=require('../workspace.cjs');

function temporary(t) {
  const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'foreshadow-harness-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}));
  return root;
}

// The desktop app supplies Electron safeStorage. Here each temporary fixture
// has a distinct key, so we can check the app's lock and persistence behavior.
function storage() {
  const key=randomBytes(32);
  return {
    isEncryptionAvailable:()=>true,
    encryptString(text) {
      const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
      const body=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
      return Buffer.concat([iv,cipher.getAuthTag(),body]);
    },
    decryptString(data) {
      const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
      cipher.setAuthTag(data.subarray(12,28));
      return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString();
    }
  };
}
const ask={role:'user',text:'A private prompt'};
const read=detail=>({role:'tool',name:'read_file',status:'done',detail});
const source='src/service.ts', target='src/api/billing.ts';
function history(n) {
  return Array.from({length:n},(_,i)=>({
    id:'task-'+i,cwd:'private-project-'+i,provider:i%2?'api':'codex',status:'completed',
    updatedAt:Date.now()-1000-i,messages:[ask,read(source),read(target)]
  }));
}
const save=(memory,cwd,tasks,values={})=>memory.action({
  action:'save',cwd,global:'General preference',project:'Local style',learn:true,...values
},cwd,tasks);

test('habits are bounded coarse transitions with Windows, Unix, and test path support',()=>{
  const files=['src/agent.ts','src\\__tests__\\agent.ts','types.d.ts','src/main.py','pages/Panel.tsx','src/api/list.ts'];
  assert.deepEqual(files.map(group),[0,1,2,3,4,5]);
  assert.equal(group('api/worker.spec.ts'),1);
  assert.equal(group('src\\storage\\document.py'),5);
  const counts=Array(36).fill(0); counts[5]=3;
  assert.deepEqual(parseHabits(JSON.stringify(counts)),counts);
  for(const invalid of ['','{}','null','[3]','not JSON',' '.repeat(181),...[256,-1,2.5,'1',null].map(
    v=>JSON.stringify([v,...counts.slice(1)]))])assert.deepEqual(parseHabits(invalid),[]);
});

test('one vote per transition per completed task, with no transitions across user turns',()=>{
  const [good,local,busy,error,split,unrelated,stale]=history(7);
  good.messages.push(read(target),read(source),read(target),ask,read(source),read(target));
  local.provider='local';busy.status='running';error.status='error';
  split.messages.splice(2,0,ask);
  unrelated.messages=[ask,read(source),read('notes.md'),{...read(target),name:'write_file'},
    {...read(target),status:'error'}];
  stale.updatedAt=1;
  const {counts,used}=profile([good,local,busy,error,split,unrelated,stale],100);
  assert.equal(used,1);
  assert.equal(counts[5],1);
  assert.equal(counts[30],1);
  assert.equal(counts.reduce((a,b)=>a+b,0),2);
  assert.equal(profile(history(45)).counts[5],40);
});

test('weak and divided history cannot create candidates or override strong direct evidence',()=>{
  const candidates=[
    {path:'src/called.ts',rank:1,candidates:2,score:90,reasons:['import','call']},
    {path:target,rank:2,candidates:2,score:62,reasons:['import']}
  ];
  const original=structuredClone(candidates);
  const row=(data,tests=0)=>{const a=Array(36).fill(0);a[5]=data;a[1]=tests;return a;};
  for(const none of [[],row(2),row(3,3),row(0,4)])assert.deepEqual(favor(source,candidates,none),original);
  const scored=favor(source,candidates,row(3));
  assert.deepEqual(candidates,original);
  assert.equal(scored.length,2);
  assert.equal(scored[0].path,'src/called.ts');
  assert.equal(scored[1].score,74);
  assert.deepEqual(scored[1].reasons,['import','habit']);
  assert.equal(favor(source,[candidates[0],{...candidates[1],score:99}],row(8))[0].score,100);
});

test('memory stores notes under local encryption and separates project preference from cross-project counts',t=>{
  const dir=temporary(t),vault=storage(),tasks=history(3);
  const a=path.join(dir,'project-A'), b=path.join(dir,'project-B');
  const memory=new Memory(dir,vault);
  assert.equal(memory.context(a,tasks,true).content,'');
  assert.equal(memory.context(a,tasks,false).habits,undefined);
  save(memory,a,tasks);
  assert.equal(memory.context(a,history(2),false).habits,undefined);
  assert.equal(memory.context(a,tasks,false).content,'');
  assert.equal(memory.context(a,tasks,true).content,'General preference\nLocal style');
  const next=new Memory(dir,vault);
  assert.equal(next.context(b,tasks,true).content,'General preference');
  assert.equal(next.context(b,tasks,false).content,'');
  assert.equal(parseHabits(next.context(b,tasks,false).habits)[5],3);
  assert.doesNotMatch(next.context(b,tasks,true).habits,/style|private|src|project|billing/);
  assert.throws(()=>save(next,a,tasks,{cwd:b}),/工作区/);
  assert.throws(()=>save(next,b,tasks,{project:'a'.repeat(901)}),/900/);
  assert.deepEqual(fs.readdirSync(dir),['preferences.bin']);
  const encrypted=fs.readFileSync(path.join(dir,'preferences.bin'));
  assert(!encrypted.includes('Local style'));
  assert(!vault.decryptString(encrypted).includes('project-A'));
  const locked=new Memory(dir,storage());
  assert.equal(locked.action({action:'inspect'},a,tasks).available,false);
  assert.throws(()=>save(locked,a,tasks),/不可用/);
  assert.deepEqual(fs.readFileSync(path.join(dir,'preferences.bin')),encrypted);
  const reset=next.action({action:'reset',cwd:b},b,tasks);
  assert.equal(reset.learn,false); assert.equal(reset.used,0);
  assert.equal(new Memory(dir,vault).context(a,tasks,true).content,'');
});

test('reset survives follow-up turns in old tasks and permits learning in newly created tasks',t=>{
  const root=temporary(t),vault=storage(),memory=new Memory(root,vault),old=history(4);
  old[0].createdAt=old[0].updatedAt;
  save(memory,root,old);
  memory.action({action:'reset',cwd:root},root,old);
  const later=Date.now()+5;
  for(const task of old) {
    task.updatedAt=later;
    task.messages.push(ask,read(source),read(target));
  }
  const restart=new Memory(root,vault);
  assert.equal(save(restart,root,old).used,0);
  assert.equal(restart.context(root,old,false).habits,undefined);
  const fresh=history(3).map(t=>({...t,id:'new-'+t.id,updatedAt:later,createdAt:later}));
  const combined=[...old,...fresh];
  assert.equal(restart.action({action:'inspect'},root,combined).used,3);
  assert.equal(parseHabits(restart.context(root,combined,false).habits)[5],3);
});

test('focused head and region never split a UTF-16 surrogate pair and retain original offsets',()=>{
  const query='分析实验室合并';
  const samples=[
    '0'.repeat(2199)+'😀'+'1'.repeat(5500)+'实验室合并统计'+'2'.repeat(2700),
    ('x'.repeat(3887)+'😀'+'x'.repeat(900)+'实验室合并统计').padEnd(5688,'z')+'😀'+'2'.repeat(3000)
  ];
  for (const text of samples){
    const input=prepareTurn([{name:'材料.txt',text}],'','api',undefined,query);
    const row=JSON.parse(input.instructions.split('\n').find(line=>line.startsWith('{')));
    const {excerpt,matchedRegion}=row;
    assert(excerpt.isWellFormed());
    assert(matchedRegion.text.isWellFormed());
    assert.equal(excerpt,text.slice(0,row.included));
    assert.equal(matchedRegion.text,text.slice(matchedRegion.offset,matchedRegion.offset+row.focus.chars));
    assert(matchedRegion.text.includes('实验室合并'));
    assert(excerpt.length+matchedRegion.text.length<=4000);
  }
});

test('query-aware Chinese and English excerpts spend the same text budget and keep exact follow-up offsets',()=>{
  for(const [request,term] of [['对比两区实验室到场率','实验室到场率'],['Find the enrollment breakdown','enrollment breakdown']]){
    const text='0'.repeat(8000)+term+'1'.repeat(5000);
    const material={name:'table.txt',text};
    assert.equal(focusWindow(text,'please read this document',4000),null);
    assert.equal(focusWindow(term+text,request,4000),null);
    assert.equal(focusWindow(text.slice(0,4200),request,4000),null);
    const prompt=prepareTurn([material],'','api',undefined,request);
    const [item]=prompt.attachments;
    const row=JSON.parse(prompt.instructions.split('\n').find(line=>line.startsWith('{')));
    assert(row.matchedRegion.text.includes(term));
    assert.equal(row.matchedRegion.offset,item.focus.offset);
    assert.equal(item.included+item.focus.chars,4000);
    assert.equal(row.excerpt,text.slice(0,item.included));
    assert.equal(row.matchedRegion.text,text.slice(item.focus.offset,item.focus.offset+item.focus.chars));
    const offset=7999,length=term.length+2;
    const next=JSON.parse(prompt.readMaterial({id:'M1',offset,length}));
    assert.equal(next.text,text.slice(offset,offset+length));
    assert.equal(next.next,offset+length);
    assert(!JSON.stringify(item).includes(term));
  }
});

test('Workspace injects preference text only on approved turns and never saves it as a user prompt',async t=>{
  const root=temporary(t),memory=new Memory(root,storage()),tasks=history(3);
  const starts=[],prompts=[];
  const engine={async connect(){return {ready:true,models:[]};},async start(options){starts.push(options);},
    async send(prompt){prompts.push(prompt);return {status:'completed',text:'Done'};},async close(){}};
  const workspace=new Workspace({historyFile:path.join(root,'history.json'),history:{cwd:root,tasks},memory,
    update(){},createCodex:()=>engine});
  t.after(()=>workspace.close());
  await workspace.reconnect();
  save(memory,root,tasks);
  async function run(useNotes,prefetch='adaptive') {
    workspace.run({text:'Summarize',provider:'codex',mode:'read-only',model:'',prefetch,useNotes});
    await workspace.pending.done;
  }
  await run(true); await run(false);
  assert.equal(parseHabits(starts[0].habits)[5],3);
  assert.match(prompts[0],/General preference\nLocal style/);
  assert.equal(prompts[1],'Summarize');
  assert.doesNotMatch(fs.readFileSync(workspace.file,'utf8'),/General preference|Local style/);
  workspace.newTask(); await run(false,'off');
  assert.equal(starts[1].habits,undefined);
});

test('real smart and adaptive MCP reads rerank competing imports and reuse the chosen file',async t=>{
  const root=temporary(t),memory=new Memory(root,storage()),tasks=history(3);
  const old=process.env.FORESHADOW_HABITS;
  t.after(()=>{
    if(old===undefined)delete process.env.FORESHADOW_HABITS;
    else process.env.FORESHADOW_HABITS=old;
  });
  fs.mkdirSync(path.join(root,'src','api'),{recursive:true});
  fs.writeFileSync(path.join(root,source),'import { format } from "./format.js";\nimport { billing } from "./api/billing.js";\n');
  fs.writeFileSync(path.join(root,'src/format.ts'),'export const format = 1;');
  fs.writeFileSync(path.join(root,target),'export const billing = 2;');
  save(memory,root,tasks);
  async function trial(prefetch,learned) {
    process.env.FORESHADOW_HABITS=learned?memory.context(root,tasks,false).habits:'';
    const ranks=[];
    const peer=createDirectMcp({workspaceRoot:root,prefetch,onPrediction:items=>ranks.push(items)});
    async function invoke(id,file) {
      const resp=await peer.server.handleJsonRpc({jsonrpc:'2.0',id,method:'tools/call',
        params:{name:'read_file',arguments:{path:file}}});
      assert(!resp.error,resp.error?.message);
      await peer.waitForPrefetch();
      return resp.result.structuredContent;
    }
    try {
      await invoke(1,source);
      return {turn:await invoke(2,target),ranking:ranks[0]};
    } finally {await peer.close();}
  }
  for(const mode of ['smart','adaptive']){
    const before=await trial(mode,false),after=await trial(mode,true);
    assert.equal(before.ranking[0].path,'src/format.ts');
    assert.equal(before.ranking[1].score,62);
    assert.equal(before.turn.source,'direct_execution');
    assert.deepEqual(after.ranking.map(x=>x.path).sort(),before.ranking.map(x=>x.path).sort());
    assert.equal(after.ranking[0].path,target);
    assert.equal(after.ranking[0].score,74);
    assert.equal(after.turn.source,'swan_completed_hit');
    assert.equal(after.turn.prediction.rank,1);
    assert.deepEqual(after.turn.prediction.reasons,['import','habit']);
    assert.deepEqual(after.turn.result,before.turn.result);
  }
});
