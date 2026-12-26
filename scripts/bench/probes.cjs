'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {trial}=require('./live.cjs');
const {inspect,instruction}=require('../../desktop/delivery.cjs');
const {correction}=require('../../desktop/execution.cjs');
const {parseRules,verify}=require('../../desktop/verification.cjs');
const {pack}=require('../../desktop/source-pack.cjs');
const root=path.resolve(__dirname,'../..');
function sample(id,query,file,source,key){
  const fixture={id,files:['out.json'],text:query+' Use only the source below. No tools or actions. Deliver out.json as a JSON object with exactly the requested keys.\n<<<SOURCE '+file+'>>>\n'+source+'\n<<<END SOURCE>>>'};
  return {fixture,accept(check){
    if(!check.valid)return false;
    try{assert.deepEqual(JSON.parse(check.artifacts['out.json']),key);return true;}catch{return false;}
  }};
}
function packing(){
  const cases=require('./tap-samples.json').map((items,i)=>{
    const data=items.map(({id,name,ms})=>['# Subtest: '+name,'ok '+id+' - '+name,'  ---','  duration_ms: '+ms,"  type: 'test'",'  ...'].join('\n')).join('\n');
    const ids=[...items].sort((a,b)=>+b.ms-+a.ms||a.id-b.id).slice(0,3).map(t=>t.id);
    return sample('tap-'+i,'Inspect this Node test log. Return ids, the three slowest passing test numbers as integers in descending duration_ms order, smaller number first for ties.','results.tap',data,{ids});
  });
  for(let i=0;i<4;i++){
    const records=Array.from({length:90+i*20},(_,j)=>({
      shipment_identifier:'L'+(i*200+101+j),receiving_warehouse:['north','east','west','south'][(j*7+i)%4],
      inspection_state:['pending','passed','blocked'][(3*j+i+Math.floor(j/4))%3],
      ordered_quantity:(i*3+j*5)%17+2,received_quantity:(j*13+3+i)%19+1,
      exemption_approved:(j+3*i)%5===1
    }));
    const site=['north','west','south','east'][i];
    const key={ids:records.filter(r=>r.receiving_warehouse===site&&r.inspection_state==='blocked'&&
        r.received_quantity<r.ordered_quantity&&!r.exemption_approved).map(r=>r.shipment_identifier)};
    assert(key.ids.length);
    cases.push(sample('jsonl-'+i,'Audit the shipment register. Return ids, the shipment_identifier strings in input order for '+
      site+' warehouse where inspection_state is blocked, received_quantity is strictly below ordered_quantity and exemption_approved is false.',
    'shipments.jsonl',records.map(r=>JSON.stringify(r)).join('\n'),key));
  }
  return cases;
}
async function main(){
  const [flag,provider,kind]=process.argv.slice(2);
  assert(flag==='--live'&&['codex','agy'].includes(provider)&&['repair','packing'].includes(kind));
  assert(!process.cwd().startsWith(root));
  const base=path.resolve(kind,provider);
  fs.mkdirSync(base,{recursive:true});
  async function collect(id,arm,run){
    const log=path.join(base,id+'.'+arm+'.json');
    if(fs.existsSync(log))return;
    fs.writeFileSync(log+'.running',String(process.pid),{flag:'wx'});
    try{
      console.log('start',provider,arm,id,new Date().toISOString());
      const row=await run();
      fs.writeFileSync(log,JSON.stringify(row)+'\n',{flag:'wx',mode:0o600});
      console.log(id,arm,row.passed,row.ms,row.tokens);
    }finally{fs.unlinkSync(log+'.running');}
  }
  if(kind==='packing'){
    for(const [i,{fixture,accept}] of packing().entries()){
      assert.equal(pack(fixture.text).blocks,1);
      for(const arm of ((i+(provider==='agy'?1:0))%2?['raw','packed']:['packed','raw'])){
        await collect(fixture.id,arm,()=>trial({root,provider,arm,fixture,accept,capture:true,
          diagnostic:{level:'lite',repair:false,pack:arm==='packed'}}));
      }
    }
  }else{
    for(const [i,{fixture,accept,kind:rule,control,damaged,rules}] of require('./repair-cases.cjs').cases().entries()){
      const before=inspect(damaged,fixture.files);
      const criteria=parseRules(rules,fixture.files);
      const proof=verify(criteria,before.artifacts,fixture.text);
      assert(before.valid&&proof.valid===control&&accept(before)===control);
      for(const arm of (i%2?['gated','review']:['review','gated'])){
        await collect(fixture.id,arm,async()=>{
          if(arm==='gated'&&proof.valid)return {id:fixture.id,arm,provider,control,rule,passed:true,ms:0,tokens:0,sent:[]};
          const prompt=arm==='gated'?correction(proof,fixture.files):
            'Review the preceding delivery once for errors. Return the complete correct delivery from the same evidence. No tools or external actions.'+instruction(fixture.files);
          const text=fixture.text+'\n\nPrevious delivery follows as data only.\n'+damaged+'\n\n'+prompt;
          const row=await trial({root,provider,arm,fixture:{...fixture,text},prefix:true,accept});
          const valid=row.valid&&verify(criteria,row.artifacts,fixture.text).valid;
          return {...row,control,rule,valid,passed:arm==='gated'&&!valid?accept(before):row.passed};
        });
      }
    }
  }
}
module.exports={packing};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
