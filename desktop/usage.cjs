'use strict';
const {credits}=require('./context-policy.cjs');
const KEEP=24;
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const count=n=>valid(n)?n:null;

// Provider events already contain adjacent differences. Never silently
// price a partial column (e.g. one missing cache counter in a tool loop).
function addUsage(job,event){
  const {task}=job;
  const values=task.usage??={};
  const fields=task.provider==='agy'?['input','output','cached','thinking','responses','total']:['input','output','cached'];
  job.reports=(job.reports||0)+1;
  for(const field of fields){
    if(job.omitted?.has(field))continue;
    const sum=(values[field]||0)+event[field];
    if(!valid(event[field])||!valid(sum)){
      (job.omitted??=new Set()).add(field);
      delete values[field];
      continue;
    }
    values[field]=sum;
  }
}
function standard(task){
  return task?.provider==='codex'&&task.model==='gpt-6.3-astra'&&task.status==='completed'?credits(task.usage):null;
}
function finishUsage(job){
  const task=job.task;
  if(!['codex','agy','api'].includes(task.provider))return;
  const book=task.meter??={turns:0,reported:0,rows:[],sums:{}};
  const success=task.status==='completed';
  const {input,output,cached,total}=task.usage||{};
  // API request attempts are independent of usage events. The native
  // clients do not provide an equivalent exact request counter.
  const api=task.provider==='api';
  const reported=success&&valid(input)&&valid(output)&&(!api||job.reports===task.requests);
  const row={n:++book.turns,status:task.status,elapsed:count(task.elapsedMs),
    input:reported?input:null,cached:reported?count(cached):null,output:reported?output:null,
    total:!reported?null:task.provider==='agy'?count(total):count(input+output),
    requests:api?count(task.requests):null,standard:reported?standard(task):null};
  if(reported)book.reported++;
  for(const key of ['elapsed','input','output','total','cached','requests','standard']){
    const old=book.sums[key],value=row[key];
    if(old===null||value===null){book.sums[key]=null;continue;}
    const sum=(old||0)+value;
    book.sums[key]=key==='standard'?Math.round(sum*1e6)/1e6:count(sum);
  }
  book.rows.push(row);
  if(book.rows.length>KEEP)book.rows.shift();
}
module.exports={addUsage,finishUsage,standard};
