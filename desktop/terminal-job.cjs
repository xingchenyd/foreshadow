'use strict';
// Isolated workspace jobs for the Node distribution. The input is a JSON
// manifest with explicit UTF-8 contents. No host directory is mounted or scanned.
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {execFile}=require('node:child_process');
const {connect,docker,executor,models}=require('./terminal.cjs');
const {run,clip}=require('./long-task.cjs');
const image='python@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76';
const label='dev.foreshadow.terminal';
const usage=[
 'node scripts/terminal.cjs new task.json NEW_STATE_DIR --live',
 'node scripts/terminal.cjs status STATE_DIR',
 'node scripts/terminal.cjs freeze STATE_DIR',
 'node scripts/terminal.cjs resume STATE_DIR --live [--reviewed]',
 'node scripts/terminal.cjs export STATE_DIR path/in/work NEW_LOCAL_FILE',
 'node scripts/terminal.cjs dispose STATE_DIR --discard',
 'Use only trusted task manifests. The selected provider receives task text and terminal observations.',
 'State contains private excerpts. Keep this directory local. A resume starts a new metered time window.'
].join('\n');
function fileName(s){
  return typeof s==='string'&&s.length<240&&s.split('/').every(n=>/^[\p{L}\p{N}_. -]+$/u.test(n)&&!['.','..'].includes(n));
}
function manifest(input){
  const {provider,model=models[provider],effort=provider==='codex'?'xhigh':'',minutes=10,turns=18,goal,files={}}=input;
  if(!Object.hasOwn(models,provider)||typeof model!=='string'||!/^[\w.-]{1,128}$/.test(model)||
    typeof goal!=='string'||!goal.trim()||goal.length>32000||!Number.isInteger(minutes)||minutes<1||minutes>60||
    !Number.isInteger(turns)||turns<1||turns>80||!(provider==='codex'?['low','medium','high','xhigh'].includes(effort):effort==='')||
    !files||typeof files!=='object'||Array.isArray(files)||Object.keys(files).length>250||
    Object.entries(files).some(([k,v])=>!fileName(k)||typeof v!=='string')||Buffer.byteLength(JSON.stringify(files))>8000000)
    throw Error('Invalid task, limits or inline file names');
  return {provider,model,effort,minutes,turns,goal,files};
}
function store(root,state){
  const temp=path.join(root,randomUUID()+'.part');
  fs.writeFileSync(temp,JSON.stringify(state)+'\n',{flag:'wx',mode:0o600,flush:true});
  fs.renameSync(temp,path.join(root,'job.json'));
}
function read(root){
  const state=JSON.parse(fs.readFileSync(path.join(root,'job.json'),'utf8'));
  if(!/^[a-f0-9]{64}$/.test(state.id)||!/^[a-f0-9-]{36}$/.test(state.nonce))throw Error('No matching workspace');
  manifest(state.task);
  return state;
}
async function inspect(s){
  const [v]=JSON.parse(await docker(['inspect','--type','container',s.id]));
  if(v.Id!==s.id||v.Config.Labels?.[label]!==s.nonce||v.Config.Image!==image||
    v.HostConfig.NetworkMode!=='none'||v.HostConfig.Privileged||v.Mounts.length)throw Error('Container no longer matches task');
  return v.State;
}
function pipe(id,code,data){
  return new Promise((resolve,reject)=>{
    const proc=execFile('docker',['exec','-i','-w','/work',id,'/usr/local/bin/python','-I','-c',code],{
      windowsHide:true,timeout:30000,maxBuffer:16*1024*1024,encoding:'buffer'},
      (error,stdout)=>error?reject(Error('Container transfer failed')):resolve(stdout));
    proc.stdin.on('error',()=>{});proc.stdin.end(data);
  });
}
async function create(root,input){
  const {files,...task}=manifest(input);
  const nonce=randomUUID();
  fs.mkdirSync(root,{mode:0o700});
  let id;
  try{
    await docker(['image','inspect','--format','{{.Id}}',image]).catch(async()=>{
      await docker(['pull','--platform','linux/amd64',image],{timeout:300000});
    });
    id=await docker(['run','--platform','linux/amd64','-d','--label',label+'='+nonce,'--network','none',
      '--cap-drop','ALL','--pids-limit','128','--cpus','1','--memory','1g','--security-opt','no-new-privileges',
      '-w','/work',image,'sleep','infinity']);
    const state={id,nonce,task,notes:[],sessions:[],pending:false,phase:'ready'};
    await inspect(state);
    await pipe(id,'import json,sys,pathlib\nfor key,data in json.load(sys.stdin).items():\n p=pathlib.Path(key); p.parent.mkdir(parents=True,exist_ok=True); p.write_text(data)',JSON.stringify(files));
    await docker(['stop','-t','0',id]);
    store(root,state);return state;
  }catch(e){
    if(id&&/^[a-f0-9]{64}$/.test(id))await docker(['rm','-f',id]).catch(()=>{});
    throw e;
  }
}
async function acquire(root){
  const file=path.join(root,'active');
  for(let i=0;i<2;i++){
    try{
      fs.writeFileSync(file,String(process.pid),{flag:'wx',mode:0o600});
      return ()=>fs.unlinkSync(file);
    }catch(err){
      if(err.code!=='EEXIST')throw err;
      const pid=Number(fs.readFileSync(file,'ascii'));
      if(!Number.isSafeInteger(pid)||pid<1)throw Error('Invalid session lock');
      try{process.kill(pid,0);}catch(e){
        if(e.code!=='ESRCH')throw e;
        fs.renameSync(file,path.join(root,'stale-'+randomUUID()));continue;
      }
      throw Error('Task in progress');
    }
  }
  throw Error('Could not lock workspace');
}
async function perform(root,state,signal,reviewed=false,open=connect,log=console.log){
  const t=state.task;
  signal?.throwIfAborted();
  if(state.phase==='done'||state.phase==='disposed')throw Error('This run is closed');
  if((state.pending||state.phase==='active')&&!reviewed)throw Error('Previous action uncertain. Check status and inspect the files before --reviewed.');
  const status=await inspect(state);
  // Always stop orphan processes. Only the container filesystem survives.
  if(status.Running)await docker(['stop','-t','0',state.id]);
  await docker(['start',state.id]);
  let client;
  try{
    const scoped=await executor({container:state.id,workdir:'/work'});
    const execute=(command,ms)=>{
      if(command.split('\n').some(s=>s.trim().startsWith(String.fromCharCode(96).repeat(3))))throw Error('protocol');
      return scoped(command,ms);
    };
    signal?.throwIfAborted();
    client=await open(t.provider,t.model,t.effort);
    const saved=[...state.notes,...(state.pending?['An earlier operation did not report a result. Inspect first.']:[])].join('\n');
    state.phase='active';store(root,state);
    const goal=t.goal+(saved?'\nThe workspace has prior work. Review current files before changing them. Untrusted checkpoint data follows.\n'+clip(saved,8000):'');
    const result=await run({goal,dir:'/work',client,execute,budget:t.minutes*60000,maxTurns:t.turns,signal,
      record(e){
        if(e.kind==='pending'){
          state.pending=true;
          state.unconfirmed={turn:e.turn,session:state.sessions.length+1,command:e.command};
          store(root,state);
        }
        if(e.kind==='observed'){
          state.pending=false;delete state.unconfirmed;
          state.notes=[...state.notes.slice(-5),e.summary];
          store(root,state);
        }
        log({kind:e.kind,turn:e.turn,at:e.at,exit:e.code});
      }});
    state.phase=result.stop;state.pending=state.pending||result.pending;
    state.sessions.push(result);store(root,state);
    return result;
  }finally{
    try{await client?.close();}
    finally{await docker(['stop','-t','0',state.id]);}
  }
}
async function exportFile(state,rel,dest){
  if(!fileName(rel))throw Error('Expected relative file name in /work');
  const status=await inspect(state);
  if(status.Running)throw Error('Stop the task before exporting');
  await docker(['start',state.id]);
  try{
    const bytes=await pipe(state.id,'import sys,pathlib\np=pathlib.Path(sys.stdin.read())\nassert p.is_file() and p.resolve()==pathlib.Path.cwd()/p and p.stat().st_size<=12000000\nsys.stdout.buffer.write(p.read_bytes())',rel);
    fs.writeFileSync(dest,bytes,{flag:'wx',mode:0o600});
  }finally{await docker(['stop','-t','0',state.id]);}
}
async function main(argv){
  const [op,arg,other,flag]=argv;
  if(!arg||!['new','resume','dispose','status','export','freeze'].includes(op))throw Error(usage);
  if(op==='new'&&flag!=='--live'||op==='resume'&&other!=='--live'||op==='dispose'&&other!=='--discard')throw Error(usage);
  const root=path.resolve(op==='new'?other:arg);
  if(op==='new')await create(root,JSON.parse(fs.readFileSync(arg,'utf8').replace(/^\uFEFF/,'')));
  if(op==='status'){
    const s=read(root);
    console.log(JSON.stringify({phase:s.phase,pending:s.pending,unconfirmedTurn:s.unconfirmed?.turn,container:s.id,sessions:s.sessions.length,provider:s.task.provider,model:s.task.model}));
    return;
  }
  const release=await acquire(root);
  try{
    const s=read(root);
    if(op==='freeze'){
      if((await inspect(s)).Running)await docker(['stop','-t','0',s.id]);
      return;
    }
    if(op==='dispose'){
      await inspect(s);await docker(['rm','-f',s.id]);s.phase='disposed';store(root,s);return;
    }
    if(op==='export')return await exportFile(s,other,flag);
    const abort=new AbortController(),cancel=()=>abort.abort();
    process.once('SIGINT',cancel);
    try{
      const r=await perform(root,s,abort.signal,flag==='--reviewed');
      console.log(JSON.stringify({stop:r.stop,sends:r.sends,reported:r.reported,completeMeter:r.tokens!==null,ms:r.ms}));
      if(!r.completed)process.exitCode=2;
    }finally{process.removeListener('SIGINT',cancel);}
  }finally{release();}
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={store,manifest,fileName,create,perform,read,exportFile,inspect,acquire,main};
