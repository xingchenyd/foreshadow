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
    if(!from||task.messages.length-from>240)return saveHistory(file,history);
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
        row.messages.length>240||row.messages.length<task.messages.length-row.from)continue;
      if(!row.messages.every(m=>m?.role==='tool'?typeof m.name==='string'&&typeof m.detail==='string':
          (['assistant','notice','error','plan'].includes(m?.role)||m?.role==='user'&&m.steered===true)&&
          typeof m.text==='string'))continue;
      // Never promote a progress record to a runnable task. The caller
      // marks running records interrupted and closes any pending tools.
      task.messages=task.messages.slice(0,row.from).concat(row.messages).slice(-240);
      if(row.usage)task.usage=usage(row);
      if(counter(row.requests))task.requests=row.requests;
    }
  }catch{/* A missing or torn journal cannot make the main snapshot unreadable. */}
}
module.exports={saveHistory,saveProgress,recoverProgress};
