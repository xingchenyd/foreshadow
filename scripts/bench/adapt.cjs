'use strict';
// A separate small, labelled series. No Harness-Bench cases or scores enter memory.
const {trial}=require('./live.cjs');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
function order(i){
  const list=Array.from({length:8},(_,j)=>['Q'+(101+i*11+j),['open','done','hold'][(j+i)%3],(6+7*i+j*3)%19+1,'R'+j%2]);
  const kept=list.filter(r=>r[1]==='open'||r[1]==='hold'&&r[3]==='R1');
  const rows=[...list.slice(0,4),list[2],...list.slice(4)].reverse();
  const fixture={id:'dispatch-'+i,files:['queue.json'],text:'Reconcile the customer operations queue for the morning shift. '+
    'Deduplicate identical tickets by id, keep all open tickets and only holds assigned to R1, exclude done. '+
    'Deliver queue.json with exactly two keys: ids (a list of strings ordered by decreasing minutes, then id ascending), '+
    'and minutes (the integer sum of retained minutes). Do not execute commands or use tools.\n'+
    'id,state,minutes,assignee\n'+rows.map(r=>r.join(',')).join('\n')};
  const expected={ids:kept.sort((a,b)=>b[2]-a[2]||a[0].localeCompare(b[0])).map(r=>r[0]),minutes:kept.reduce((s,r)=>s+r[2],0)};
  return {fixture,accept(c){
    if(!c.valid)return false;
    try{assert.deepEqual(JSON.parse(c.artifacts['queue.json']),expected);return true;}catch{return false;}
  }};
}
async function main(){
  const [flag,provider]=process.argv.slice(2);
  assert(flag==='--live'&&['codex','agy'].includes(provider));
  const root=path.resolve(__dirname,'../..');
  assert(!process.cwd().startsWith(root));
  const dir=path.resolve(provider+'-ratings');
  fs.mkdirSync(dir,{recursive:true});
  const file=path.resolve(provider+'-series.ndjson');
  const previous=fs.existsSync(file)?fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s)):[];
  for(const [i,control] of [[0],[1],[2],[3],[4,true],[4],[5],[5,true]]){
    if(previous.some(r=>r.id==='dispatch-'+i&&r.control===!!control))continue;
    // Holdout uses the same frozen encrypted profile on two different inputs.
    const training=path.join(dir,'training');
    let learning=training;
    if(i<4)fs.mkdirSync(training,{recursive:true});
    else if(control)learning=undefined;
    else{
      learning=path.join(dir,'frozen-'+i);
      fs.mkdirSync(learning,{recursive:true});
      fs.copyFileSync(path.join(training,'preferences.bin'),path.join(learning,'preferences.bin'));
    }
    const row=await trial({root,provider,arm:'v2',...order(i),learning,diagnostic:{level:control?'balanced':'auto'}});
    delete row.artifacts;row.control=!!control;
    fs.appendFileSync(file,JSON.stringify(row)+'\n',{mode:0o600});
    console.log(provider,row.id,control?'control':row.reason,row.level,row.seen,row.passed,row.ms,row.tokens);
  }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={order};
