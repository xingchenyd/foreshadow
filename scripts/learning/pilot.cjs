'use strict';
// Explicit opt-in, fixed fixtures, isolated roots and no automatic retries.
// Budgets are checked BETWEEN turns. The clients have no hard billing cap.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {make,schedule}=require('./tasks.cjs');
const {Memory}=require('../../desktop/recall.cjs');
const {Workspace}=require('../../desktop/workspace.cjs');
const models={codex:'gpt-6.3-astra',agy:'gemini-4-neon-xhigh'};
const limits={turns:12,tokens:120000,credits:18,ms:120000};
function canRun(rows,kind){
  const sum=k=>rows.reduce((s,r)=>s+(r[k]||0),0);
  // Reserve space before a tooling turn. Even this is an estimate, since
  // providers report their final total only after the request completes.
  if(kind==='schedule'&&(rows.length>=5||sum('tokens')+22000>105000||
      rows.some(r=>!r.pass||r.tools||r.tokens>22000||r.ms>60000)))return false;
  const reserve=kind==='dispatch'?50000:20000;
  const cost=kind==='dispatch'?5:4;
  return rows.length<limits.turns&&sum('tokens')+reserve<=limits.tokens&&sum('credits')+cost<=limits.credits&&
    rows.every(r=>r.tokens>0&&r.tokens<35000&&r.ms<limits.ms&&r.status==='completed'&&
    (r.provider!=='codex'||Number.isFinite(r.credits)));
}
async function pilot(provider,live,suite='original'){
  assert(['original','schedule'].includes(suite));
  assert(Object.hasOwn(models,provider));
  const model=models[provider],codex=provider==='codex';
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fs-pilot-')));
  const file=path.join(dir,'history.json');
  const rows=[];
  const stop=Symbol('budget');
  const log=live?path.resolve((suite==='schedule'?'queue-':'pilot-')+provider+'.ndjson'):null;
  if(live){
    const base=path.resolve(__dirname,'../..');
    assert(process.cwd()!==base&&!process.cwd().startsWith(base+path.sep));
    fs.writeFileSync(log,'',{flag:'wx',mode:0o600});
  }
  // Node has no Electron safeStorage. Only synthetic fixtures are used in
  // this throwaway test profile. Exercise the same save and restart path.
  const vault={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
  const memory=new Memory(dir,vault);
  const enable=adapt=>memory.action({action:'save',cwd:dir,adapt,learn:false,global:'',project:''},dir,[]);
  enable(true);
  let answer,chars,expected,session;
  function create(emit){
    if(!live)return {
      connect:async()=>({ready:true,model,auth:'chatgpt',models:[{id:model,efforts:['xhigh']}]}),
      start:async()=>({model}),stop:async()=>{},close:async()=>{},
      async send(text){
        answer=expected;chars=text.length;
        if(suite!=='schedule')emit({type:'tool',id:'x',status:'done',name:'read_file',detail:'inventory.log'});
        const small=text.includes('Complete @ files')||text.includes('Complete records.');
        const input=small?1500:3000;
        await new Promise(r=>setTimeout(r,small?8:35));
        emit({type:'usage',input,output:10,total:input+10,cached:0,thinking:2,responses:1});
        return {status:'completed',text:answer};
      }
    };
    const Session=codex?require('../../desktop/codex.cjs').CodexSession:require('../../desktop/agy.cjs').AgySession;
    class Measure extends Session{
      async send(text,args){
        chars=text.length;
        const result=await super.send(text,{...args,finalOnly:true});
        answer=(result.finalText||result.text||'').trim();
        return result;
      }
    }
    session=new Measure({codexPath:process.env.FORESHADOW_CODEX_PATH||'codex',
      nodePath:process.execPath,cliPath:path.resolve(__dirname,'../../dist/cli.js'),turnTimeout:limits.ms,emit});
    return session;
  }
  const ws=new Workspace({historyFile:file,history:{cwd:dir,tasks:[]},memory,
    update(){},createCodex:create,createAgy:create});
  async function run(kind,i,phase,control=false){
    if(live&&!canRun(rows,kind))throw stop;
    ws.newTask();
    const fixture=kind==='schedule'?schedule(i):make(kind,i);
    for(const [name,text] of Object.entries(fixture.files||{}))fs.writeFileSync(path.join(ws.history.cwd,name),text);
    if(control)enable(false);
    expected=live?undefined:fixture.expected;
    answer='';chars=null;
    const start=performance.now();
    ws.run({provider,model,mode:'read-only',effort:codex?'xhigh':'',text:fixture.text,materials:fixture.materials,anticipate:true,prefetch:'adaptive'});
    const job=ws.pending;
    await job?.done;
    const plan=job?.trial?.plan;
    const ms=Math.round(performance.now()-start);
    const task=ws.current,usage=task.meter?.rows.at(-1);
    const tools=task.messages.filter(m=>m.role==='tool');
    const pass=task.status==='completed'&&fixture.check(answer,ws.history.cwd,tools);
    const last=memory.currentTurn(task);
    if(last?.rateable)memory.action({action:'grade',cwd:task.cwd,id:last.id,pass},task.cwd,[],task);
    const stage=memory.currentTurn(task)?.stage;
    const row={provider,model,kind,i,phase,action:control?'off':plan?.action,reason:plan?.reason,
      status:task.status,pass,stage,ms,elapsed:usage?.elapsed,chars,tokens:usage?.total,input:usage?.input,
      output:usage?.output,thinking:task.usage?.thinking,cached:usage?.cached,credits:usage?.standard,
      tools:tools.length,reads:tools.filter(t=>t.name==='read_file'&&t.status==='done').length};
    if(kind==='schedule'){
      row.setupMs=last?.measures.setup;row.clientMs=last?.measures.send;
      row.original=last?.measures.original;row.alternative=last?.measures.alternative;
    }
    rows.push(row);
    if(live)fs.appendFileSync(log,JSON.stringify(row)+'\n');
    console.log(kind,i,phase,row.action,row.reason,stage,pass,ms,row.tokens,chars,row.reads);
    if(control)enable(true);
    if(task.status!=='completed')throw Error(task.messages.findLast(m=>m.role==='error')?.text||task.status);
    assert.equal(task.model,model);
    if(codex)assert.equal(task.effort,'xhigh');
    assert(control||last,'No valid observation');
    return row;
  }
  try{
    if(codex)await ws.connect();else await ws.connectGoogle();
    const c=codex?ws.connection:ws.google;
    assert(c.ready&&c.models.some(m=>m.id===model),c.error||'Model unavailable');
    if(codex&&live)assert.equal(c.auth,'chatgpt');
    for(const kind of (suite==='schedule'?['schedule']:['repair','dispatch'])){
      const cwd=path.join(dir,kind);
      fs.mkdirSync(cwd);
      await ws.selectProject(cwd);
      // Independent new conversations. First baseline then trial, reverse on
      // the second example. The policy chooses; no manual forced promotion.
      for(const i of [0,0,1,1]){
        const r=await run(kind,i,'calibrate');
        if(!['learning','active'].includes(r.stage)||!r.pass)break;
      }
      if(kind==='schedule'){
        if(rows.length===4&&rows.every(r=>r.pass))await run(kind,2,'holdout');
        continue;
      }
      const active=memory.currentTurn(ws.current)?.stage==='active';
      if(!rows.at(-1).pass&&rows.at(-1).stage==='learning')continue;
      // Do not buy a duplicate holdout when the policy already fell back.
      if(active&&kind==='repair')await run(kind,2,'holdout',true);
      await run(kind,2,'holdout');
      if(active&&kind==='dispatch')await run(kind,2,'holdout',true);
    }
    return rows;
  }catch(e){
    if(e!==stop)throw e;
    console.log('Stopped before the next request at the budget boundary.');
    return rows;
  }finally{
    await ws.close();
    if(path.dirname(dir)===fs.realpathSync.native(os.tmpdir())&&path.basename(dir).startsWith('fs-pilot-'))
      fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
}
if(require.main===module){
  const [mode,provider,suite]=process.argv.slice(2);
  assert(['--dry','--live'].includes(mode),'Use --dry or --live followed by codex or agy');
  pilot(provider,mode==='--live',suite).catch(e=>{console.error(e);process.exitCode=1;});
}
module.exports={pilot,limits,canRun};
