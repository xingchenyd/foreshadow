'use strict';
// One worker per process so a slow, synchronous verifier cannot consume
// another trial's deadline. Store raw observations only in a private run dir.
const fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {run}=require('../../desktop/long-task.cjs');
const {connect,executor,models}=require('../../desktop/terminal.cjs');
const {setTimeout:pause}=require('node:timers/promises');
const hash=s=>createHash('sha256').update(s).digest('hex');
const controller=hash(['long-task','terminal'].map(n=>fs.readFileSync(path.resolve(__dirname,'../../desktop',n+'.cjs'),'utf8').replaceAll('\r\n','\n')).join('\n'));
function plan(ids,suite,rep){
  if(!['journey','tb','reset','pressure'].includes(suite)||!Number.isInteger(rep)||rep<1||rep>5)throw Error('Unknown suite or repeat');
  return ids.flatMap((id,i)=>{
    if(!/^[a-z0-9-]+$/.test(id))throw Error('Invalid task name');
    return ['codex','agy'].flatMap((provider,j)=>{
      const arms=(i+j+rep)%2?['base','guard']:['guard','base'];
      return arms.map(arm=>({suite,id,rep,provider,arm}));
    });
  });
}
const key=t=>[t.suite,t.id,t.rep,t.provider,t.arm].join('.');
function policy(t,h){
  if(t.suite==='tb')return {budget:Math.round(h.agentSeconds*1000),maxTurns:24,resetAfter:0};
  return {budget:t.suite==='pressure'?90000:360000,maxTurns:14,resetAfter:t.suite==='reset'?2:0};
}
async function trial(t,root){
  const tb=t.suite==='tb',env=require(tb?'./tb-run.cjs':'./journey-env.cjs');
  const item=tb?null:require('./journey-cases.cjs').cases.find(c=>c.id===t.id);
  if(!tb&&!item)throw Error('Unknown fixture');
  const dir=path.join(root,'private',key(t)),rid='r3-'+randomUUID().slice(0,12);
  const save=(name,data)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(data)+'\n',{mode:0o600,flag:'wx'});
  const log=e=>fs.appendFileSync(path.join(dir,'trace.jsonl'),JSON.stringify(e)+'\n',{mode:0o600});
  const begin=Date.now();
  let c,h,r;
  try{
    h=tb?await env.prepare(t.id,rid,{root:path.join(root,'tb')}):await env.prepare(item);
    const execute=await executor(h);
    c=await connect(t.provider);
    const cfg=policy(t,h);
    const setupMs=Date.now()-begin;
    const when=new Date().toISOString();
    r=await run({goal:h.instruction,dir:h.workdir,arm:t.arm,client:c,execute,record:log,...cfg});
    const data={...t,controller,when,model:c.model,setupMs,...r,goalHash:hash(h.instruction.replaceAll('\r\n','\n'))};
    save('execution.json',data);
    await c.close();c=null;
    const grade=await env.grade(h,item);
    if(typeof grade.pass!=='boolean')throw Error('No verdict');
    save('grade.json',grade);
    const result={...data,pass:grade.pass,gradeMs:grade.ms};
    save('result.json',result);
    return result;
  }finally{
    if(c)await c.close();
    if(h)await env.cleanup(h);
  }
}
async function worker(root,provider,index){
  const base=path.join(root,'private');
  if(!Object.hasOwn(models,provider)||!path.isAbsolute(root)||!fs.existsSync(base)||
    !path.relative(path.resolve(__dirname,'../..'),root).match(/^(?:\.\.|[A-Za-z]:)/))throw Error('Use a private directory outside the checkout');
  for(;;){
    if(fs.existsSync(path.join(root,'stop'))||fs.existsSync(path.join(root,'stop-'+provider+'-'+index)))return;
    const approved=JSON.parse(fs.readFileSync(path.join(root,'plan.json'),'utf8'));
    if(approved.controller!==controller)throw Error('Controller changed');
    const tasks=approved.tasks.filter(t=>t.provider===provider);
    let t;
    for(const task of tasks){
      if(!/^[a-z0-9-]+$/.test(task.id)||!['base','guard'].includes(task.arm)||!Number.isInteger(task.rep)||!['tb','reset','pressure','journey'].includes(task.suite))throw Error('Malformed plan');
      const dir=path.join(base,key(task));
      try{fs.mkdirSync(dir);t=task;break;}catch(err){if(err.code!=='EEXIST')throw err;}
    }
    if(!t){
      if(approved.sealed)return;
      await pause(3500);continue;
    }
    const k=key(t);
    console.log('start',k,new Date().toISOString());
    try{
      const r=await trial(t,root);
      console.log('finish',k,r.pass,r.stop,r.sends,r.ms,r.tokens,r.errors);
      if(['limit','access','client','shell-infra'].includes(r.stop))return;
    }catch(err){
      fs.writeFileSync(path.join(base,k,'infra.txt'),err.stack);
      console.error(k,err.message);process.exitCode=1;return;
    }
  }
}
if(require.main===module){
  const [flag,root,provider,index]=process.argv.slice(2);
  if(flag!=='--live')throw Error('Pass --live, private root, provider and worker number');
  worker(root,provider,index).catch(e=>{console.error(e);process.exitCode=1;});
}
module.exports={plan,key,policy,controller};
