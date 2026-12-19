'use strict';
const {Worker}=require('node:worker_threads');
const {setImmediate:yieldTurn}=require('node:timers/promises');
const {createHash}=require('node:crypto');
const path=require('node:path');
const {needsCoverage,startIndex}=require('./context-policy.cjs');
const {editSource}=require('./utility.cjs');
const MAX_SNAPSHOTS=3, MAX_UNITS=800000, TTL=180000;

function signature(item){
  return createHash('sha256').update(item.name,'utf16le').update('\0').update(item.text,'utf16le').digest('hex');
}
function prose(item){
  return /\.(?:txt|md|mdx|rst|log|docx|pdf|pptx)$/i.test(item.name)&&!/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*\|/m.test(item.text);
}
function identity(item,query,kind){
  const digest=signature(item);
  // Document postings are query-independent. Analysis (including table
  // arithmetic) is specific to a question and a fixed 2200-character budget.
  return [kind,digest,item.truncated?1:0,kind==='index'?'':createHash('sha256').update(query,'utf16le').digest('hex')].join(':');
}
const elapsed=start=>Math.round((performance.now()-start)*100)/100;
function workerPath(){
  return path.join(__dirname.includes('app.asar')?path.join(process.resourcesPath,'agents'):__dirname,'prepare-worker.cjs');
}

// Cooperate with the desktop event loop during an on-demand build too.
// No timer simulates a lead. A cancelled turn cannot cache half a cursor.
async function finishIndex(cursor,cancelled){
  for(;;){
    if(cancelled())return;
    const start=performance.now();
    do{
      const part=cursor.next();
      if(part.done)return part.value;
    }while(performance.now()-start<3);
    await yieldTurn();
  }
}

// A single batch belongs to one draft. Exact hashes are rechecked on send.
// Jobs never cross the boundary between tasks, and failed or late preparation
// has a deterministic foreground path. No text is logged or persisted here.
class Preparation {
  constructor({spawn=()=>new Worker(workerPath(),{env:{},resourceLimits:{maxOldGenerationSizeMb:96}}),ttl=TTL}={}){
    this.spawn=spawn;
    this.ttl=ttl;
    this.jobs=new Map();
  }
  stage(materials,query='',secret=''){
    if(this.claimed||this.closed)return;
    if(!Array.isArray(materials)||materials.length>6||typeof query!=='string'||query.length>64000||
       needsCoverage(query)||secret&&query.includes(secret)){
      this.close();return;
    }
    let units=0;
    const selected=new Map();
    for(const entry of materials){
      if(!entry||entry.image||typeof entry.name!=='string'||entry.name.length>96||
          typeof entry.text!=='string'||entry.text.length<32000||entry.text.length>400000||
          entry.truncated||secret&&(entry.text.includes(secret)||entry.name.includes(secret)))continue;
      const item={name:entry.name,text:entry.text,truncated:false};
      // Interactive repairs use a different budget and a source-aware
      // parser. Never compute a prose index for a known code attachment.
      if(materials.length===1&&editSource(item.name,query))continue;
      const kind=prose(item)?'index':'analysis';
      if(kind==='analysis'&&!query.trim())continue;
      const id=identity(item,query,kind);
      if(units+item.text.length>MAX_UNITS||selected.has(id))continue;
      units+=item.text.length;
      selected.set(id,{id,kind,item,query:kind==='index'?'':query});
      if(selected.size===MAX_SNAPSHOTS)break;
    }
    if(!selected.size){this.close();return;}
    // Changing a draft invalidates only the changed rows. Terminate obsolete
    // work before queuing replacements, so keystrokes cannot build a backlog.
    const removed=[...this.jobs.keys()].filter(id=>!selected.has(id));
    if(removed.some(id=>!this.jobs.get(id).ready&&this.jobs.get(id).kind==='analysis'))this.stopWorker();
    for(const id of removed){
      this.jobs.get(id)?.settle(null);
      this.jobs.delete(id);
    }
    clearTimeout(this.expiry);
    this.expiry=setTimeout(()=>this.close(),this.ttl);
    this.expiry.unref?.();
    for(const [id,params] of selected){
      if(this.jobs.has(id))continue;
      try{
        let settle;
        const promise=new Promise(resolve=>{settle=resolve;});
        const job={promise,settle,kind:params.kind,ready:false,ms:0};
        this.jobs.set(id,job);
        if(params.kind==='index'){
          job.cursor=startIndex(params.item.text);
          this.schedule();
        }else (this.worker||this.launch()).postMessage(params);
      }catch{this.close();return;}
    }
  }
  // Count only successful, still-current work. This result crosses IPC.
  // It conveys neither file data nor a claim that a future turn will use it.
  async readyCount(){
    const entries=[...this.jobs.entries()];
    const ready=await Promise.all(entries.map(([,job])=>job.promise.then(Boolean)));
    if(this.closed||this.claimed)return 0;
    return entries.filter(([id,job],i)=>ready[i]&&this.jobs.get(id)===job).length;
  }
  // Building an index takes less time than starting a worker on most
  // documents. Yield between small batches. A send can finish the remaining
  // batches without copying a document or waiting for a second process.
  schedule(){
    if(this.turn||this.closed||this.claimed)return;
    this.turn=setImmediate(()=>{
      this.turn=null;
      if(this.closed||this.claimed)return;
      const job=[...this.jobs.values()].find(j=>j.cursor);
      if(!job)return;
      this.advance(job);
      this.schedule();
    });
  }
  advance(job){
    const at=performance.now();
    try{
      const part=job.cursor.next();
      job.ms+=performance.now()-at;
      if(!part.done)return;
      job.ready=true;
      job.cursor=null;
      job.settle({value:part.value,ms:job.ms});
    }catch{
      job.ready=true;
      job.cursor=null;
      job.settle(null);
    }
  }
  launch(){
    const worker=this.worker=this.spawn();
    const dispose=()=>{if(this.worker===worker)this.stopWorker();};
    worker.on('error',dispose);
    worker.once('exit',dispose);
    worker.on('message',message=>{
      if(this.worker!==worker)return;
      const job=this.jobs.get(message.id);
      if(!job||job.kind!=='analysis'||job.ready)return;
      job.ready=true;
      job.settle(message.failed?null:message);
      if([...this.jobs.values()].every(j=>j.kind!=='analysis'||j.ready))this.stopWorker();
    });
    return worker;
  }
  stopWorker(){
    const old=this.worker;
    this.worker=null;
    if(old)void old.terminate().catch(()=>{});
    for(const [id,job] of this.jobs)if(job.kind==='analysis'&&!job.ready){
      job.settle(null);
      this.jobs.delete(id);
    }
  }
  claim(){
    if(this.closed||this.claimed)return;
    this.claimed=true;
    clearImmediate(this.turn);
    clearTimeout(this.expiry);
    this.expiry=setTimeout(()=>this.close(),4000);
    this.expiry.unref?.();
    for(const job of this.jobs.values())job.early=job.ready;
    return this;
  }
  async take(item,query,kind,budget,signal){
    if(!this.claimed||this.closed||item.truncated||(kind==='analysis'&&budget!==2200))return;
    const id=identity(item,query,kind);
    const job=this.jobs.get(id);
    // An unfinished worker can take longer to start than the foreground
    // computation itself. A miss must never park the user's request.
    if(!job||job.taken||job.kind!==kind)return;
    const at=performance.now();
    if(job.cursor&&job.ms>0){
      job.taken=true;
      const value=await finishIndex(job.cursor,()=>this.closed||signal?.aborted);
      if(!value)return;
      job.ready=true;
      job.cursor=null;
      job.settle({value,ms:job.ms+performance.now()-at});
    }
    if(!job.ready)return;
    job.taken=true;
    const result=await job.promise;
    if(!result||this.closed)return;
    return {value:result.value,metrics:{kind,early:!!job.early,buildMs:Math.round(result.ms*100)/100,waitMs:elapsed(at)}};
  }
  close(){
    if(this.closed)return;
    this.closed=true;
    clearImmediate(this.turn);
    clearTimeout(this.expiry);
    this.stopWorker();
    for(const job of this.jobs.values())job.settle(null);
    this.jobs.clear();
  }
}
module.exports={Preparation,finishIndex,signature,prose};
