'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const runtime=fs.existsSync(path.join(__dirname,'../dist/mcp/habits.js')) ? path.join(__dirname,'../dist') : path.join(process.resourcesPath,'dist');
const {turnPlan,recordTurn,assess,usable}=require('./utility.cjs');
const {group}=require(path.join(runtime,'mcp/habits.js'));
const key=cwd=>createHash('sha256').update(cwd||'').digest('hex');
const source=/\.(?:[cm]?[jt]sx?|py|rs|go|java|cs|c|cc|cpp|h|hpp)$/i;
function profile(tasks,after=0,excluded=[]){
  const counts=Array(36).fill(0);let used=0;
  for(const t of tasks.slice(0,40)){
    if(t.provider==='local'||t.status!=='completed'||(t.createdAt??t.updatedAt)<=after||excluded.includes(t.id))continue;
    const seen=new Set();let prev;
    for(const m of t.messages){
      if(m.role==='user'){prev=null;continue;}
      if(m.role!=='tool'||m.name!=='read_file'||m.status!=='done'||!source.test(m.detail))continue;
      if(prev && prev!==m.detail)seen.add(group(prev)*6+group(m.detail));
      prev=m.detail;
    }
    if(seen.size)used++;
    for(const i of seen)counts[i]++;
  }
  return {counts,used};
}
class Memory {
  constructor(root,vault){
    this.vault=vault;
    this.executions=new WeakMap();
    this.tickets=new WeakMap();
    this.pending=new Set();
    this.epoch=0;
    this.path=path.join(root,'preferences.bin');
    this.data={notes:{},learn:false,since:0};
    if(fs.existsSync(this.path)){
      try{
        const data=JSON.parse(vault.decryptString(fs.readFileSync(this.path)));
        if(!data.notes||typeof data.notes!=='object')throw new Error();
        this.data=data;
      }catch{this.locked=true;}
    }
  }
  action(input,cwd,tasks,task){
    const {learn,notes,since}=this.data;
    if(!input||typeof input!=='object')throw new Error('请选择记忆操作。');
    if(input.action==='inspect'){
      const {counts,used}=profile(tasks,since,this.data.excluded);
      const profiles=Object.values(this.data.profiles||{});
      return {learn,executions:Object.keys(this.data.executions||{}).length,adapt:!!this.data.adapt,adaptError:!!this.fault,groups:profiles.length,
        active:profiles.filter(g=>g.active).length,withdrawn:profiles.filter(g=>g.hold).length,available:!this.locked&&this.vault.isEncryptionAvailable(),used,counts,
        global:notes.all||'',project:cwd?notes[key(cwd)]||'':'',cwd:cwd||''};
    }
    if(this.locked||!this.vault.isEncryptionAvailable())throw new Error('本机加密存储不可用，未更改记忆。');
    if(input.cwd!==(cwd||''))throw new Error('工作区已切换，请重新打开记忆。');
    if(input.action==='reviewExecution')return this.reviewExecution(task,input.id,input.pass);
    if(input.action==='grade')return this.grade(task,input.id,input.pass);
    const updated={...this.data,notes:{...notes}};
    if(input.action==='save'){
      for(const value of [input.global,input.project]){
        if(typeof value!=='string'||value.length>900)throw new Error('每项偏好最多 900 字符。');
      }
      updated.learn=input.learn===true;
      if(typeof input.adapt==='boolean')updated.adapt=input.adapt;
      updated.notes.all=input.global.trim();
      if(cwd)updated.notes[key(cwd)]=input.project.trim();
    }else if(input.action==='clearPerformance'){
      delete updated.profiles;
    }else if(input.action==='reset'){
      updated.adapt=false;delete updated.profiles;
      updated.since=Date.now();
      // A follow-up refreshes updatedAt on legacy tasks without a creation time.
      updated.excluded=tasks.filter(t=>!t.createdAt&&t.id).map(t=>t.id);
      updated.learn=false;updated.notes={};
    }else throw new Error('无效的记忆操作。');
    const invalidate=updated.adapt!==this.data.adapt||['reset','clearPerformance'].includes(input.action);
    if(['reset','clearPerformance'].includes(input.action))delete updated.executions;
    this.persist(updated);
    if(invalidate){this.executions=new WeakMap();this.epoch++;this.tickets=new WeakMap();this.fault=false;}
    return this.action({action:'inspect'},cwd,tasks);
  }
  persist(updated){
    if(this.locked||!this.vault.isEncryptionAvailable())throw Error('本机加密存储不可用，未更改记忆。');
    const temp=this.path+'.'+randomUUID();
    try{
      fs.writeFileSync(temp,this.vault.encryptString(JSON.stringify(updated)),{flag:'wx',mode:0o600});
      fs.renameSync(temp,this.path);
    } finally {if(fs.existsSync(temp))fs.unlinkSync(temp);}
    this.data=updated;
  }
  // Share the encrypted preference transaction. Retain no source text, paths,
  // tool arguments, prompts, replies or provider identifiers in the profiles.
  executionGroups(){
    try{
      if(!this.locked&&!this.fault&&this.data.adapt&&this.vault.isEncryptionAvailable())return this.data.executions||{};
    }catch{this.fault=true;}
  }
  offerExecution(task,p){
    this.executions.delete(task);
    if(p.epoch!==this.epoch||!p.learn||!this.executionGroups()||p.repeat||p.model!==task.model||
       task.status!=='completed')return;
    if(p.validOutput===false){
      // A failed structural check is negative evidence. A pass never
      // constitutes positive evidence without an explicit user rating.
      try{
        const groups=structuredClone(this.executionGroups());
        if(require('./execution.cjs').record(groups,p,false))this.persist({...this.data,executions:groups});
      }catch{this.fault=true;}
      return;
    }
    p.rateable=true;
    this.executions.set(task,p);
  }
  reviewExecution(task,id,pass){
    const p=this.executions.get(task);
    const groups=structuredClone(this.executionGroups());
    if(!p||!groups||p.id!==id||task?.execution?.id!==id||task.status!=='completed'||typeof pass!=='boolean'||
       !require('./execution.cjs').record(groups,p,pass))throw Error('本轮反馈已失效。');
    this.persist({...this.data,executions:groups});
    this.executions.delete(task);
    task.execution.rateable=false;
    task.execution.pass=pass;
    return task.execution;
  }
  startTurn(task,inputs,fresh){
    this.tickets.delete(task);
    if(this.locked||this.fault||!this.data.adapt)return;
    try{
      if(!this.vault.isEncryptionAvailable())return;
      const plan=turnPlan(task,inputs,fresh,this.data.profiles||{});
      if(!plan||this.pending.has(plan.key))return;
      const prior=this.data.profiles?.[plan.key];
      if(!fresh&&prior&&!prior.active&&plan.reason!=='cold'&&prior.rows.some(r=>r.session===key(task.id)))return;
      this.pending.add(plan.key);
      return {plan,id:randomUUID(),model:task.model,start:performance.now(),tools:0,reads:0,errors:0,hits:0,epoch:this.epoch};
    }catch{this.fault=true;}
  }
  finishTurn(t,task){
    if(!t)return;
    const {id,plan}=t;
    this.pending.delete(plan.key);
    const row=task.meter?.rows.at(-1);
    if(!this.data.adapt||this.fault||this.epoch!==t.epoch||!row||
        task.status==='interrupted'||task.model!==t.model||t.skipped||
        Math.abs(performance.now()-t.start-row.elapsed)>3000)return;
    try{
      const record={id,session:key(task.id),ok:task.status==='completed'&&!t.errors,
        ms:row.elapsed,tokens:row.total,credits:row.standard,input:row.input,output:row.output,
        cached:row.cached,thinking:task.usage?.thinking??null,tools:t.tools,reads:t.reads,hits:t.hits};
      const profiles=structuredClone(this.data.profiles||{});
      for(const field of ['promptChars','normalChars','candidateChars','setupMs','sendMs','firstMs','toolMs','errors','parallel','repeats','schemaBytes','payloadBytes']){
        if(Number.isSafeInteger(t[field])&&t[field]>=0)record[field]=t[field];
      }
      recordTurn(profiles,plan,record);
      this.persist({...this.data,profiles});
      this.tickets.set(task,{key:plan.key,id});
    }catch{this.fault=true;}
  }
  currentTurn(task){
    const ticket=this.tickets.get(task);
    if(!ticket||!this.data.adapt||this.fault)return;
    const g=this.data.profiles?.[ticket.key],r=g?.rows.find(x=>x.id===ticket.id);
    if(!r)return;
    const stats=trial=>{
      const rows=g.rows.filter(x=>(x.action!=='default')===trial&&usable(x));
      if(!rows.length)return null;
      const avg=k=>Math.round(rows.reduce((s,x)=>s+x[k],0)/rows.length);
      return {n:rows.length,ms:avg('ms'),tokens:avg('tokens'),rated:rows.filter(x=>x.pass===true).length};
    };
    return {id:r.id,action:r.action,reason:r.reason,ms:r.ms,tokens:r.tokens,count:g.count,blocker:g.blocker,
      normal:stats(false),candidate:stats(true),
      measures:{prompt:r.promptChars,original:r.normalChars,alternative:r.candidateChars,setup:r.setupMs,send:r.sendMs,first:r.firstMs,
        input:r.input,output:r.output,cached:r.cached,reads:r.reads,tools:r.tools,errors:r.errors,toolMs:r.toolMs,
        parallel:r.parallel,repeats:r.repeats,schemaBytes:r.schemaBytes,payloadBytes:r.payloadBytes},
      pass:r.pass,rateable:usable(r)&&r.pass===undefined,stage:g.hold||(g.active?'active':'learning')};
  }
  grade(task,id,pass){
    const ticket=this.tickets.get(task);
    if(typeof pass!=='boolean'||!ticket||ticket.id!==id||!this.currentTurn(task)?.rateable)
      throw Error('本轮反馈已失效。');
    const profiles=structuredClone(this.data.profiles);
    const g=profiles[ticket.key];
    g.rows.find(r=>r.id===id).pass=pass;
    assess(g);
    this.persist({...this.data,profiles});
    return this.currentTurn(task);
  }
  matchingHistory(tasks,task){
    if(!this.data.adapt||!this.data.learn||this.locked||this.fault||!task)return tasks;
    // Existing cross-project habit opt-in still applies. Keep model identity,
    // reasoning level and API origin separate even when languages match.
    return tasks.slice(0,40).filter(t=>t.provider===task.provider&&t.model===task.model&&
      (t.effort||'')===(task.effort||'')&&t.apiBinding===task.apiBinding);
  }
  context(cwd,tasks,include,task){
    const {learn,since,notes}=this.data;
    const {used,counts}=learn?profile(this.matchingHistory(tasks,task),since,this.data.excluded):{};
    const content=include===true?[notes.all,notes[key(cwd)]].filter(Boolean).join('\n'):'';
    return {content,habits:used>=3?JSON.stringify(counts):undefined};
  }
}
module.exports={Memory,profile};
