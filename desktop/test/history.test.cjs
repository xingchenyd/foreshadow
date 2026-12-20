'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {Workspace}=require('../workspace.cjs');
const {saveHistory,saveProgress}=require('../history.cjs');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'fs-progress-'));
  const historyFile=path.join(root,'history.json');
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const create=()=>new Workspace({historyFile,update(){},createCodex:()=>assert.fail('must not replay')});
  const task=id=>({id,provider:'codex',mode:'read-only',status:'running',cwd:root,
    messages:[{role:'user',text:'request '+id}]});
  const a=task('a'),b=task('b'),other=task('old');
  other.status='completed';
  other.messages.push({role:'assistant',text:'long previous output'.repeat(100000)});
  const data={cwd:root,tasks:[a,b,other]};
  saveHistory(historyFile,data);
  return {historyFile,journal:historyFile+'.progress',a,b,data,create};
}
test('checkpoints store only current replies and restore both slots as interrupted',t=>{
  const {historyFile:file,journal,a,b,data,create}=fixture(t);
  const original=fs.readFileSync(file);
  a.messages.push({role:'assistant',text:'partial A'});
  saveProgress(file,data);
  a.messages.at(-1).text+=' and more';
  a.usage={input:148,cached:50,output:24,unexpected:'private'};
  a.requests=2;
  b.messages.push({role:'tool',name:'read_file',detail:'report.md',status:'running'},
    {role:'user',text:'steered',steered:true},{role:'assistant',text:'部分回复'});
  saveProgress(file,data);
  assert.deepEqual(fs.readFileSync(file),original);
  assert(fs.statSync(journal).size<1024);
  assert.doesNotMatch(fs.readFileSync(journal,'utf8'),/long previous output|request |cwd|mode/);
  const w=create();
  for(const id of ['a','b']){
    w.openTask(id);
    assert.equal(w.current.status,'interrupted');
    assert.equal(w.getState().canContinue,false);
    assert.equal(w.current.messages[0].text,'request '+id);
  }
  assert.equal(w.current.messages[1].status,'error');
  assert.equal(w.current.messages[2].steered,true);
  assert.equal(w.current.messages.at(-1).text,'部分回复');
  w.openTask('a');
  assert.equal(w.current.messages.at(-1).text,'partial A and more');
  assert.deepEqual(w.current.usage,{input:148,cached:50,output:24});
  assert.equal(w.current.requests,2);
  w.save();
  assert(!fs.existsSync(journal));
  assert.equal(JSON.parse(fs.readFileSync(file)).progressKey,undefined);
});
test('a snapshot supersedes stale, invalid, broken and overlarge partial replies',t=>{
  const {historyFile:file,journal,a,data,create}=fixture(t);
  a.messages.push({role:'assistant',text:'older'});
  saveProgress(file,data);
  const stale=fs.readFileSync(journal);
  a.messages.at(-1).text='newer';
  saveHistory(file,data);
  const {progressKey:key}=JSON.parse(fs.readFileSync(file));
  for(const input of [stale,'{',JSON.stringify({key,rows:[{id:'a',from:1,messages:[{role:'reference',text:'unexpected'}]}]}),
     JSON.stringify({key,rows:[{id:'a',from:0,messages:[]}]}),'z'.repeat(8*1024*1024+1)]){
    fs.writeFileSync(journal,input);
    const w=create();w.openTask('a');
    assert.equal(w.current.messages.at(-1).text,'newer');
  }
  a.messages.push(...Array.from({length:241},()=>({role:'notice',text:'event'})));
  saveProgress(file,data);
  assert(!fs.existsSync(journal));
  assert.equal(create().history.tasks[0].messages.at(-1).text,'event');
});
test('new events after a full save replace the unfinished suffix without duplicating a partial message',t=>{
  const {historyFile:file,a,b,data,create}=fixture(t);
  a.messages.push({role:'assistant',text:'one'});
  saveProgress(file,data);
  b.status='completed';
  saveHistory(file,data);
  a.messages.at(-1).text+=' two';
  saveProgress(file,data);
  const w=create();
  assert.deepEqual(w.history.tasks[0].messages,a.messages);
  assert.equal(w.history.tasks[1].status,'completed');
});

const {retain}=require('../history.cjs');
const {excerpt,byTopic}=require('../branches.cjs');

test('the 240-entry limit frees older read traces first without changing the conversation or last turn',()=>{
  const rows=[{role:'reference',text:'original brief'}];
  for(let n=1;n<=24;n++){
    rows.push({role:'user',text:'question '+n});
    rows.push({role:'tool',status:'error',name:'read_file',id:n+'e'});
    rows.push({role:'tool',status:'done',name:'write_file',id:n+'w'});
    for(let i=0;i<7;i++)rows.push({role:'tool',status:'done',name:'read_file',id:n+'r'+i});
    rows.push({role:'assistant',text:'reply '+n});
  }
  const kept=retain(rows);
  assert.equal(kept.length,240);
  assert.equal(kept[0],rows[0]);
  assert.equal(kept[1],rows[1]);
  assert.deepEqual(kept[2],{role:'omitted',count:26,turns:0,dialogue:false});
  assert.deepEqual(kept.slice(-11),rows.slice(-11));
  assert.equal(excerpt(kept),excerpt(rows));
  assert.equal(retain(kept),kept);
  assert(rows.filter(m=>!kept.includes(m)).every(m=>m.name==='read_file'&&m.status==='done'));
});

test('rotations keep the initial goal and latest requests with original turn numbers and one gap',()=>{
  let kept=[];
  const rows=[];
  for(let n=1;n<=460;n++){
    const turn=[{role:'user',text:'question '+n},{role:'user',steered:true,text:'more '+n},
      {role:'assistant',text:'reply '+n}];
    rows.push(...turn);
    kept=retain(kept.concat(turn));
    assert(kept.length<=240);
  }
  const [gap]=kept.filter(m=>m.role==='omitted');
  assert.equal(kept[0],rows[0]);
  assert.equal(kept[1],gap);
  assert.equal(kept[2].role,'user');
  assert(!kept[2].steered);
  assert.equal(gap.count+kept.length-1,rows.length);
  assert(gap.dialogue);
  assert.equal(gap.turns+kept.filter(m=>m.role==='user'&&!m.steered).length,460);
  assert.deepEqual(kept.slice(-3),rows.slice(-3));
  assert.match(excerpt(kept),/^user: question 1\n\[…\]/);
  assert.match(byTopic(kept,'reply 460'),/#460 assistant: reply 460/);
  assert(!byTopic(kept,'reply 460').includes('#461'));
});

test('a very long latest turn preserves both the original and current requests even during recovery',t=>{
  const {historyFile:file,a,data,create}=fixture(t);
  const earlier=a.messages[0];
  a.messages.push({role:'assistant',text:'previous'},{role:'user',text:'current'});
  for(let i=0;i<380;i++)a.messages.push({role:'notice',text:String(i)});
  a.messages.push({role:'assistant',text:'interrupted'});
  saveProgress(file,data);
  const recovered=create().history.tasks.find(q=>q.id===a.id).messages;
  assert.equal(recovered.length,240);
  assert.deepEqual(recovered[0],earlier);
  assert.equal(recovered[1].role,'omitted');
  assert.equal(recovered[1].turns,0);
  assert.equal(recovered[2].text,'current');
  assert.equal(recovered.at(-1).text,'interrupted');
  const only=retain([earlier,...a.messages.slice(3)]);
  assert.deepEqual(only[0],earlier);
  assert.equal(only.at(-1).text,'interrupted');
  assert.equal(only.length,240);
});
