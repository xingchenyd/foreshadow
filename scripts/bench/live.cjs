'use strict';
// Explicit real-client validation. Run from a separate, private results directory.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const delivery=require('../../desktop/delivery.cjs');
const modelIds={codex:'gpt-6.3-astra',agy:'gemini-4-neon-xhigh'};
async function trial({provider,arm,fixture,root,diagnostic,learning,accept,prefix,capture=false}){
  const legacy=arm==='legacy',model=modelIds[provider],codex=provider==='codex';
  const from=file=>require(path.join(root,'desktop',file+'.cjs'));
  const {Workspace}=from('workspace'),{Memory}=from('recall');
  const Session=codex?from('codex').CodexSession:from('agy').AgySession;
  const profile=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'foreshadow-check-')));
  const cwd=path.join(profile,'project');
  fs.mkdirSync(cwd);
  const memory=new Memory(learning||profile,{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()});
  if(learning&&!memory.data.adapt)memory.action({action:'save',global:'',project:'',cwd,learn:false,adapt:true},cwd,[]);
  const files=delivery.names(fixture.files);
  const sent=[];
  let answer='',initial='';
  function create(emit){
    class Measured extends Session{
      async send(text,args){
        const start=performance.now();
        const result=await super.send(text,{...args,finalOnly:true});
        answer=(result.finalText||result.text||'').trim();
        if(!sent.length)initial=answer;
        sent.push({ms:Math.round(performance.now()-start),chars:text.length});
        return result;
      }
    }
    return new Measured({codexPath:process.env.FORESHADOW_CODEX_PATH,nodePath:process.execPath,
      cliPath:path.join(root,'dist','cli.js'),turnTimeout:600000,emit});
  }
  const ws=new Workspace({historyFile:path.join(profile,'history.json'),history:{cwd,tasks:[]},
    memory,update(){},createCodex:create,createAgy:create});
  try{
    if(codex)await ws.connect();else await ws.connectGoogle();
    const c=codex?ws.connection:ws.google;
    assert(c.ready&&c.models.some(m=>m.id===model),c.error||'Model unavailable');
    if(codex)assert.equal(c.auth,'chatgpt');
    ws.newTask();
    if(fixture.sources)for(const [name,text] of Object.entries(fixture.sources)){
      assert(/^[a-z0-9_-]+\.(txt|csv|md|ts)$/.test(name));
      fs.writeFileSync(path.join(cwd,name),text,{flag:'wx'});
    }
    const start=performance.now();
    ws.run({provider,model,mode:'read-only',effort:codex?'xhigh':'',
      text:fixture.text+(legacy?delivery.instruction(files):''),anticipate:true,prefetch:'adaptive',
      ...legacy||prefix?{}:{execution:{level:'auto',files,repair:true,...diagnostic}}});
    await ws.pending?.done;
    const ms=Math.round(performance.now()-start);
    const task=ws.current,usage=task.meter?.rows.at(-1);
    assert.equal(task.status,'completed',task.messages.findLast(m=>m.role==='error')?.text||task.status);
    assert.equal(task.model,model);
    if(codex)assert.equal(task.effort,'xhigh');
    if(task.execution?.restored||task.execution?.retained)
      answer=task.messages.findLast(m=>m.role==='assistant')?.text||answer;
    const check=delivery.inspect(answer,files);
    if(!legacy&&!prefix)assert(task.execution?.level,'2.0 execution plan not active');
    const events=task.messages.filter(t=>t.role==='tool');
    const reads=events.filter(t=>t.name==='read_file'&&t.status==='done').length;
    const passed=accept?accept(check,reads):undefined;
    const p=task.execution;
    if(learning&&p?.rateable)memory.action({action:'reviewExecution',id:p.id,cwd,pass:passed},cwd,[],task);
    const evidence=capture?{initial,category:p?.category,compact:!!p?.compact,restored:!!p?.restored,
      packing:p?.packing,kept:!!p?.retained,checks:p?.verification,accepted:p?.valid}:undefined;
    return {id:fixture.id,provider,model,arm,ms,sent,passed,evidence,reason:p?.why,seen:p?.seen,learned:p?.learned,tokens:usage?.total,input:usage?.input,output:usage?.output,
      cached:usage?.cached,credits:usage?.standard,tools:events.length,reads,
      level:task.execution?.level,valid:check.valid,artifacts:check.artifacts};
  }finally{
    await ws.close();
    fs.rmSync(profile,{recursive:true,force:true});
  }
}
async function main(){
  const [, ,flag,provider,arm,ids]=process.argv;
  assert(flag==='--live'&&Object.hasOwn(modelIds,provider)&&['legacy','v2','r2'].includes(arm));
  const root=arm==='legacy'?path.resolve(process.env.FORESHADOW_LEGACY):path.resolve(__dirname,'../..');
  assert(!process.cwd().startsWith(root)&&!process.cwd().startsWith(path.resolve(__dirname,'../..')));
  if(arm==='legacy')assert.equal(require(path.join(root,'desktop/package.json')).version,'0.12.2');
  const inputs=JSON.parse(fs.readFileSync('inputs.json','utf8'));
  for(const id of ids.split(',')){
    const fixture=inputs.find(t=>t.id.startsWith(id+'-'));
    assert(fixture);
    const log=[provider,arm,id,'result.json'].join('.');
    if(fs.existsSync(log))continue;
    const lock=log+'.running';
    try{fs.writeFileSync(lock,String(process.pid),{flag:'wx'});}
    catch(e){if(e.code==='EEXIST')continue;throw e;}
    try{
      if(fs.existsSync(log))continue;
      console.log('start',log,new Date().toISOString());
      const row=await trial({provider,arm,fixture,root});
      fs.writeFileSync(log,JSON.stringify(row)+'\n',{mode:0o600,flag:'wx'});
      console.log('finished',row.id,row.ms,row.tokens,row.credits,row.valid,row.sent.length);
    }finally{fs.unlinkSync(lock);}
  }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={trial};
