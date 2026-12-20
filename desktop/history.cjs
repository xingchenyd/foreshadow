'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

// The only durable snapshot is still history.json. While a turn is running
// checkpoint its new display messages without rewriting every old conversation.
// Slots and background jobs must share the same snapshot and progress file.
const snapshots=new WeakMap();
const limit=8*1024*1024;

function write(file,bytes){
  const tmp=file+'.'+randomUUID()+'.tmp';
  const fd=fs.openSync(tmp,'wx',0o600);
  try{
    try{fs.writeFileSync(fd,bytes);}finally{fs.closeSync(fd);}
    fs.renameSync(tmp,file);
  }catch(error){
    try{fs.unlinkSync(tmp);}catch{}
    throw error;
  }
}

function saveHistory(file,history){
  const key=history.tasks.some(t=>t.status==='running')?randomUUID():undefined;
  const bytes=JSON.stringify(key?{...history,progressKey:key}:history);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  write(file,bytes);
  if(key)snapshots.set(history,key);
  else snapshots.delete(history);
  // Never invalidate a recoverable file until the new snapshot is in place.
  // A stale file left by an interrupted cleanup cannot match the new key.
  const progress=file+'.progress';
  if(fs.existsSync(progress))try{fs.unlinkSync(progress);}catch{}
}
function start(task){
  return task.messages.findLastIndex(m=>m.role==='user'&&!m.steered)+1;
}
const counter=value=>Number.isSafeInteger(value)&&value>=0;
const MAX_MESSAGES=240;
const request=m=>m.role==='user'&&!m.steered;
const transient=new Set(['read_file','read_material','list_dir','grep_search','query_table','list_directory','search_text']);

// Prefer the conversation to old read events. Keep the original request
// and the last request even when a single long job overflows the log.
// One visible gap remembers the number of *user turns* removed. It carries
// no text or file data and is never an instruction to a provider.
function retain(entries){
  if(entries.length<=MAX_MESSAGES)return entries;
  const gap={role:'omitted',count:0,turns:0,dialogue:false};
  const rows=entries.filter(m=>{
    if(m.role!=='omitted')return true;
    gap.count+=counter(m.count)?m.count:0;
    gap.turns+=counter(m.turns)?m.turns:0;
    gap.dialogue||=m.dialogue===true;
    return false;
  });
  const room=MAX_MESSAGES-1;
  let extra=rows.length-room;
  const latest=rows.findLastIndex(request);
  // Successful reads from older turns can leave the view before their
  // user messages. Do not hide active tools, errors or commands this way.
  const rest=rows.filter((m,i)=>{
    if(extra>0&&i<latest&&m.role==='tool'&&m.status==='done'&&transient.has(m.name)){
      extra--;gap.count++;return false;
    }
    return true;
  });
  const start=rest.findIndex(request);
  const stem=rest.slice(0,start+1).filter((m,i)=>i===0&&m.role==='reference'||request(m));
  const tail=rest.slice(start+1);
  gap.count+=start+1-stem.length;
  if(start+1>stem.length)gap.dialogue=true;
  const size=room-stem.length;
  let cut=Math.max(0,tail.length-size);
  if(cut){
    const current=tail.findLastIndex(request);
    if(current>=0&&current<cut){
      // The newest turn alone is too long. Keep its prompt in the tail.
      const [ask]=tail.splice(current,1);
      tail.splice(cut,0,ask);
    }else if(tail.slice(0,cut).some(request)){
      // Never present an orphaned reply from a later turn as an answer
      // to the preserved first request. The first turn itself may span
      // most of the log, so keep its tail while its request is visible.
      while(cut<current&&!request(tail[cut]))cut++;
    }
    for(let i=0;i<cut;i++){
      if(request(tail[i]))gap.turns++;
      if(['user','assistant','reference'].includes(tail[i].role))gap.dialogue=true;
    }
    gap.count+=cut;
  }
  return [...stem,gap,...tail.slice(cut)];
}

function usage(task){
  if(!task.usage)return;
  const fields=['input','cached','output','thinking','responses','total'];
  return Object.fromEntries(fields.filter(k=>counter(task.usage[k])).map(k=>[k,task.usage[k]]));
}
function saveProgress(file,history){
  const key=snapshots.get(history);
  if(!key)return saveHistory(file,history);
  const rows=[];
  for(const task of history.tasks){
    if(task.status!=='running')continue;
    const from=start(task);
    if(!from||task.messages.length-from>MAX_MESSAGES)return saveHistory(file,history);
    rows.push({id:task.id,from,messages:task.messages.slice(from),usage:usage(task),
      requests:counter(task.requests)?task.requests:undefined});
  }
  if(!rows.length)return;
  const bytes=JSON.stringify({key,rows});
  if(Buffer.byteLength(bytes)>limit)return saveHistory(file,history);
  write(file+'.progress',bytes);
}
function recoverProgress(file,history){
  const name=file+'.progress';
  if(typeof history.progressKey!=='string'||!fs.existsSync(name))return;
  try{
    const stat=fs.lstatSync(name);
    if(!stat.isFile()||stat.size>limit)return;
    const data=JSON.parse(fs.readFileSync(name,'utf8'));
    if(data.key!==history.progressKey||!Array.isArray(data.rows)||data.rows.length>2)return;
    for(const row of data.rows){
      const task=history.tasks.find(t=>t.id===row?.id&&t.status==='running');
      if(!task||!row.from||row.from!==start(task)||!Array.isArray(row.messages)||
        row.messages.length>MAX_MESSAGES||row.messages.length<task.messages.length-row.from)continue;
      if(!row.messages.every(m=>m?.role==='tool'?typeof m.name==='string'&&typeof m.detail==='string':
          (['assistant','notice','error','plan'].includes(m?.role)||m?.role==='user'&&m.steered===true)&&
          typeof m.text==='string'))continue;
      // Never promote a progress record to a runnable task. The caller
      // marks running records interrupted and closes any pending tools.
      task.messages=retain(task.messages.slice(0,row.from).concat(row.messages));
      if(row.usage)task.usage=usage(row);
      if(counter(row.requests))task.requests=row.requests;
    }
  }catch{/* A missing or torn journal cannot make the main snapshot unreadable. */}
}
module.exports={saveHistory,saveProgress,recoverProgress,retain};
