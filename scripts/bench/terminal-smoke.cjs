'use strict';
// Real Docker, scripted client. No network access inside the job. No paid calls.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const app=require('../terminal.cjs');
const {docker}=require('../../desktop/terminal.cjs');
const fence=String.fromCharCode(96).repeat(3);
const block=text=>fence+'bash\n'+text+'\n'+fence;
function scripted(steps,prompts=[]){
  return async()=>({
    async ask(p){
      prompts.push(p);
      const text=steps.shift();
      if(text instanceof Error)throw text;
      return {text,tokens:120};
    },
    async fresh(){},async close(){},async stop(){}
  });
}
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'foreshadow-terminal-e2e-'));
test('timed runner, persistent sandbox, export, lock, review, reconnect and disposal',async t=>{
  const root=temp(),state=path.join(root,'session'),out=path.join(root,'result.txt');
  const s=await app.create(state,{provider:'codex',goal:'count',files:{'src/one.txt':'1\n'}});
  t.after(async()=>{
    if(app.read(state).phase!=='disposed')await docker(['rm','-f',s.id]).catch(()=>{});
    for(const file of [out,path.join(state,'job.json')])if(fs.existsSync(file))fs.unlinkSync(file);
    fs.rmdirSync(state);fs.rmdirSync(root);
  });
  const unlock=await app.acquire(state);
  await assert.rejects(app.acquire(state),/in progress/);unlock();
  assert.equal((await app.inspect(s)).Running,false);
  const noop=()=>{};
  const r=await app.perform(state,s,undefined,false,scripted([
    block('cat src/one.txt >> history.txt'),Error('quota')
  ]),noop);
  assert.equal(r.stop,'limit');assert.equal((await app.inspect(s)).Running,false);
  await app.exportFile(s,'history.txt',out);
  assert.equal(fs.readFileSync(out,'utf8'),'1\n');
  await assert.rejects(app.exportFile(s,'history.txt',out),e=>e.code==='EEXIST');
  await assert.rejects(app.exportFile(s,'../history.txt',out),/relative/);
  await docker(['start',s.id]);
  await app.main(['freeze',state]);assert.equal((await app.inspect(s)).Running,false);
  const prior=app.read(state);
  prior.pending=true;prior.phase='active';
  await assert.rejects(app.perform(state,prior,undefined,false,scripted([]),noop),/uncertain/);
  const prompts=[];
  const done=await app.perform(state,prior,undefined,true,scripted([
    Error('transport'),block('wc -l < history.txt'),block('echo 2 >> history.txt'),'DONE'
  ],prompts),noop);
  assert(prompts.slice(0,2).every(p=>p.includes('cat src/one.txt')&&p.includes('did not report a result')));
  assert.equal(done.restarts,1);assert(done.completed);
  fs.unlinkSync(out);
  await app.exportFile(prior,'history.txt',out);
  assert.equal(fs.readFileSync(out,'utf8'),'1\n2\n');
  assert.equal(app.read(state).sessions.length,2);
  await app.main(['dispose',state,'--discard']);assert.equal(app.read(state).phase,'disposed');
});
