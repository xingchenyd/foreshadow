'use strict';
// Post-hoc diagnostic. Rerun both tasks whose scores changed for either
// provider, on both clients. Keep these records out of the original study.
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {trial}=require('./live.cjs');
async function main(){
  const [flag,provider]=process.argv.slice(2);
  assert(flag==='--live'&&['codex','agy'].includes(provider));
  const root=path.resolve(__dirname,'../..');
  assert(!process.cwd().startsWith(root));
  const inputs=JSON.parse(fs.readFileSync('inputs.json','utf8'));
  fs.mkdirSync('lite',{recursive:true});
  for(const id of ['015','018']){
    const fixture=inputs.find(t=>t.id.startsWith(id+'-'));
    const name=path.join('lite',provider+'.lite.'+id+'.result.json');
    if(fs.existsSync(name))continue;
    console.log('start',name,new Date().toISOString());
    const row=await trial({root,provider,arm:'lite',fixture,diagnostic:{level:'lite',repair:false}});
    assert.equal(row.level,'lite');
    assert.equal(row.sent.length,1);
    fs.writeFileSync(name,JSON.stringify(row)+'\n',{flag:'wx',mode:0o600});
    console.log('finished',row.id,row.ms,row.tokens,row.valid);
  }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
