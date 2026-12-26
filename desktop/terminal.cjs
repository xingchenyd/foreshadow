'use strict';
// The official clients only exchange text. The single scoped executor below
// talks to an explicitly provisioned, networkless container, never a host shell.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {CodexSession,findCodex}=require('./codex.cjs');
const {AgySession}=require('./agy.cjs');
const {addUsage,finishUsage}=require('./usage.cjs');
const docker=async(args,options={})=>(await promisify(execFile)('docker',args,{
  encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:1024*1024,...options})).stdout.trim();
const models={codex:'gpt-6.3-astra',agy:'gemini-4-neon-xhigh'};
async function connect(provider,model=models[provider],effort=provider==='codex'?'xhigh':''){
  if(!Object.hasOwn(models,provider)||!model)throw Error('Unknown provider');
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'foreshadow-terminal-')));
  let s,job,closed=false;
  const emit=e=>{if(e.type==='usage'&&job)addUsage(job,e);if(e.type==='tool'&&job&&e.status!=='running')job.tools++;};
  async function fresh(){
    await s?.close();
    if(closed)throw Error('cancelled');
    if(provider==='codex'){
      const codexPath=await findCodex();
      if(closed)throw Error('cancelled');
      s=new CodexSession({codexPath,nodePath:process.execPath,cliPath:path.resolve(__dirname,'../dist/cli.js'),emit});
    }else s=new AgySession({emit});
    const info=await s.connect();
    if(closed||!info.ready||!info.models.some(m=>m.id===model)||info.auth!==(provider==='codex'?'chatgpt':'google'))throw Error('Check login and model');
    const r=await s.start({cwd:dir,model,mode:'read-only',effort});
    if(r.model!==model)throw Error('Model mismatch');
  }
  async function close(){
    closed=true;
    await s?.close();
    // Empty, isolated working directory. Never walk a provider-created tree.
    try{fs.rmdirSync(dir);}catch{}
  }
  try{await fresh();}catch(err){await close();throw err;}
  return {model,fresh,stop:close,close,
    async ask(prompt){
      job={tools:0,task:{model,provider,status:'completed'}};
      const r=await s.send(prompt,{finalOnly:true});
      if(r.status!=='completed')throw Error('cancelled');
      finishUsage(job);
      const {total,standard}=job.task.meter.rows[0];
      return {text:r.finalText||r.text,tokens:total,credits:standard,nativeTools:job.tools};
    }};
}
async function executor({container,workdir}){
  if(!/^[\w][\w.-]+$/.test(container)||!/^\/[\w\-./]*$/.test(workdir))throw Error('Invalid target');
  const [i]=JSON.parse(await docker(['inspect','--type','container',container]));
  const c=i.HostConfig;
  if(!i.State.Running||c.Privileged||c.NetworkMode!=='none'||c.PidMode==='host'||c.IpcMode==='host'||
     c.CapAdd?.length||i.Mounts?.some(m=>m.Type==='bind')||!/^\w{64}$/.test(i.Id))throw Error('Isolated container required');
  await docker(['exec','-w',workdir,i.Id,'bash','-c','command -v timeout']);
  return (script,ms)=>new Promise((resolve,reject)=>{
    const start=performance.now();
    const child=spawn('docker',['exec','-i','-w',workdir,i.Id,'timeout','-k','0.4s',Math.max(.05,(ms-500)/1000)+'s','bash','-s'],
      {windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
    const limit=20000;
    let head='',tail='',length=0;
    function append(s){
      length+=s.length;
      if(head.length<limit/2){
        const n=limit/2-head.length;
        head+=s.slice(0,n);s=s.slice(n);
      }
      tail=(tail+s).slice(-limit/2);
    }
    for(const stream of [child.stderr,child.stdout])stream.setEncoding('utf8').on('data',append);
    const timer=setTimeout(()=>child.kill(),ms+2000);
    child.once('error',()=>{clearTimeout(timer);reject(Error('shell-infra'));});
    child.once('close',code=>{
      clearTimeout(timer);
      if(code===null||/^(Error response from daemon:|Error: No such container|OCI runtime exec failed)/.test(head))return reject(Error('shell-infra'));
      resolve({code,text:head+(length>limit?'\n[… output omitted …]\n':'')+tail,
        truncated:length>limit,timed:code===124||code===137,ms:Math.round(performance.now()-start)});
    });
    child.stdin.on('error',()=>{});child.stdin.end(script+'\n');
  });
}
module.exports={connect,executor,docker,models};
