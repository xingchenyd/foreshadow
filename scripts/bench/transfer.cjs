'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {cases}=require('./transfer-fixtures.cjs');
const {trial}=require('./live.cjs');
const hash=b=>createHash('sha256').update(b).digest('hex');
const root=path.resolve(__dirname,'../..');
function sequence(provider){
  const items=cases();
  const rows=[];
  const training=items.filter(t=>t.split==='train');
  for(const [i,t] of training.entries()){
    for(const arm of (i%2?['r2','r1']:['r1','r2']))rows.push({t,arm});
  }
  const order=['r1','cold','r2'];
  for(const [i,t] of items.filter(t=>t.split==='test').entries()){
    const j=(i+(provider==='agy'?1:0))%3;
    for(const arm of order.slice(j).concat(order.slice(0,j)))rows.push({t,arm});
  }
  return rows;
}
async function main(){
  const [flag,provider,lane]=process.argv.slice(2);
  assert(!lane||lane==='--second-half');
  assert(flag==='--live'&&['codex','agy'].includes(provider));
  const r1=path.resolve(process.env.FORESHADOW_R1);
  assert(!process.cwd().startsWith(root)&&!process.cwd().startsWith(r1));
  assert.equal(require(path.join(r1,'desktop/package.json')).version,'2.0.0');
  const base=path.resolve('transfer',provider);
  fs.mkdirSync(base,{recursive:true});
  const plan=sequence(provider);
  // Preserve the initial Windows snapshot's terminator across CRLF checkouts.
  const digest=hash(fs.readFileSync(path.join(__dirname,'transfer-fixtures.cjs'),'utf8').replace(/\r\n/g,'\n').trimEnd()+'\n\r\n');
  const states={};
  for(const [i,{t,arm}] of plan.entries()){
    const {fixture,accept,family,split,project}=t;
    if(lane&&i>=16&&i<40)continue;
    const name=String(i).padStart(2,'0')+'-'+arm;
    const result=path.join(base,name+'.json');
    const dir=path.join(base,name);
    const pref=path.join(dir,'preferences.bin');
    if(fs.existsSync(result)){
      const old=JSON.parse(fs.readFileSync(result));
      assert(old.id===fixture.id&&old.arm===arm&&old.digest===digest,'Changed experiment');
      if(split==='train'){assert.equal(old.frozen,hash(fs.readFileSync(pref)));states[arm]=pref;}
      continue;
    }
    if(lane&&split==='train')throw Error('Second half requires frozen profiles');
    const lock=result+'.lock';
    fs.writeFileSync(lock,String(process.pid),{flag:'wx'});
    try{
      if(fs.existsSync(result))throw Error('Another lane completed this task');
      const prev=states[arm];
      const learning=arm==='cold'?undefined:dir;
      if(learning){
        fs.mkdirSync(dir,{recursive:true});
        if(prev)fs.copyFileSync(prev,pref);
        else assert(!fs.existsSync(pref),'Review interrupted first calibration');
      }
      console.log('start',provider,name,project,new Date().toISOString());
      const row=await trial({root:arm==='r1'?r1:root,provider,arm,fixture,learning,accept,capture:true});
      assert.equal(row.evidence.category,family);
      if(split==='train'){
        row.frozen=hash(fs.readFileSync(pref));
        states[arm]=pref;
      }else if(learning){
        assert.equal(row.seen,2);
        row.frozen=hash(fs.readFileSync(prev));
      }
      Object.assign(row,{split,project,family,digest,content:t.content(row),order:i});
      fs.writeFileSync(result,JSON.stringify(row)+'\n',{flag:'wx',mode:0o600});
      console.log(provider,name,project,row.passed,row.reason,row.evidence.compact,row.ms,row.tokens);
    }finally{fs.unlinkSync(lock);}
  }
}
module.exports={sequence};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
