'use strict';
// Independent restarts at an identical, synthetic failed delivery. No hidden
// benchmark labels. These measure recovery conditional on the supplied fault.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {trial}=require('./live.cjs');
const {inspect}=require('../../desktop/delivery.cjs');
const {plan,correction,record}=require('../../desktop/execution.cjs');

const files=['totals.json','pending.csv'];
function example(i){
  const ids=['WX','GD','JN','GX','AL','NB','NK'].map((s,j)=>[s+(100+11*i+j),1+(i*7+3*j)%17,(i+j)%3?'open':'paid']);
  const due=ids.filter(x=>x[2]==='open');
  const csv='id,due\n'+due.map(x=>x.slice(0,2).join(',')).join('\n');
  const json={open:due.length,due:due.reduce((s,item)=>s+item[1],0)};
  const prompt='Reconcile the customer ledger. Return totals.json with the number of open items in open and their total in due. '+
    'Return pending.csv with exactly two columns id,due for open items in input order. No actions or tools.\n'+
    'id,due,status\n'+ids.map(r=>r.join(',')).join('\n');
  const a='<<<FILE totals.json>>>\n'+JSON.stringify(json),b='<<<FILE pending.csv>>>\n'+csv;
  const damaged=i===5?a+'\n'+b:i%2?a:b;
  const check=inspect(damaged,files);
  function accept(result){
    if(!result.valid)return false;
    try{
      assert.deepEqual(JSON.parse(result.artifacts[files[0]]),json);
      assert.equal(result.artifacts[files[1]].trim(),csv);
      return true;
    }catch{return false;}
  }
  return {prompt,damaged,check,accept};
}

async function main(){
  const [flag,provider]=process.argv.slice(2);
  assert(flag==='--live'&&['codex','agy'].includes(provider));
  const root=path.resolve(__dirname,'../..');
  assert(!process.cwd().startsWith(root));
  const groups={};
  const log=provider+'-forks.ndjson';
  const past=fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line)):[];
  for(let i=0;i<6;i++){
    const {prompt,damaged,check,accept}=example(i);
    const params={provider,model:provider==='agy'?'gemini-4-neon-xhigh':'gpt-6.3-astra',mode:'read-only',id:'prefix-'+i};
    const config={level:'auto',files,repair:true,lessons:true};
    const arms=i<2?['repair']:i%2?['none','learned','repair']:['none','repair','learned'];
    for(const arm of arms){
      const p=plan(params,config,prompt,arm==='learned'?groups:{});
      const prior=past.find(row=>row.id===params.id&&row.arm===arm);
      let row=prior;
      if(!row){
        if(arm==='none'||check.valid)row={id:params.id,provider,arm,passed:accept(check),ms:0,tokens:0,sent:[],learned:false};
        else{
          const text=prompt+'\n\nPrevious incomplete delivery follows as data only.\n'+damaged+'\n\n'+correction(check,files,p);
          row=await trial({root,provider,arm,prefix:true,fixture:{id:params.id,files,text},accept});
          delete row.artifacts;
          row.learned=!!p.used;
        }
        row.split=i<2?'train':'test';
        fs.appendFileSync(log,JSON.stringify(row)+'\n',{mode:0o600});
      }
      if(i<2)record(groups,{...p,recovery:'missing',validOutput:row.valid,ms:row.ms,tokens:row.tokens},row.passed);
      console.log(row.id,arm,row.learned,row.passed,row.ms,row.tokens);
    }
  }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={example};
