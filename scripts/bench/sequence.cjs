'use strict';
// Continue from a copy of the same two independent training examples per
// family. Every follow-up is an actual new send and affects the next choice.
// This is a second exposure to the same test set, not a new holdout.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {cases}=require('./transfer-fixtures.cjs');
const {trial}=require('./live.cjs');
const root=path.resolve(__dirname,'../..');
const hash=b=>createHash('sha256').update(b).digest('hex');
async function main(){
  const [flag,provider]=process.argv.slice(2);
  assert(flag==='--live'&&['codex','agy'].includes(provider)&&!process.cwd().startsWith(root));
  const base=path.resolve('sequence',provider);
  fs.mkdirSync(base,{recursive:true});
  // Preserve the initial Windows snapshot's terminator across CRLF checkouts.
  const digest=hash(fs.readFileSync(path.join(__dirname,'transfer-fixtures.cjs'),'utf8').replace(/\r\n/g,'\n').trimEnd()+'\n\r\n');
  let previous=path.resolve('transfer',provider,'14-r2','preferences.bin');
  const trained=JSON.parse(fs.readFileSync(path.resolve('transfer',provider,'14-r2.json')));
  assert.equal(trained.digest,digest);
  assert.equal(hash(fs.readFileSync(previous)),trained.frozen);
  for(const [order,t] of cases().filter(c=>c.split==='test').entries()){
    const {fixture,family,project,accept}=t;
    const name=String(order).padStart(2,'0');
    const target=path.join(base,name+'.json');
    const learning=path.join(base,name);
    const pref=path.join(learning,'preferences.bin');
    const prior=hash(fs.readFileSync(previous));
    if(!fs.existsSync(target)){
      fs.writeFileSync(target+'.lock',String(process.pid),{flag:'wx'});
      try{
        fs.mkdirSync(learning,{recursive:true});
        fs.copyFileSync(previous,pref);
        console.log('start',provider,name,project,new Date().toISOString());
        const row=await trial({root,provider,arm:'sequence',fixture,accept,capture:true,learning});
        Object.assign(row,{digest,order,prior,frozen:hash(fs.readFileSync(pref)),family,project});
        fs.writeFileSync(target,JSON.stringify(row)+'\n',{mode:0o600,flag:'wx'});
        console.log(provider,name,project,row.reason,row.seen,row.passed,row.ms,row.tokens);
      }finally{fs.unlinkSync(target+'.lock');}
    }
    const stored=JSON.parse(fs.readFileSync(target));
    assert(stored.id===fixture.id&&stored.provider===provider&&stored.prior===prior&&stored.digest===digest);
    assert.equal(hash(fs.readFileSync(pref)),stored.frozen);
    assert.equal(stored.seen,2+order%4);
    previous=pref;
  }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
