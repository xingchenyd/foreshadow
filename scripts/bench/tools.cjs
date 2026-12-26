'use strict';
// Real native client reads against public, generated project files. A correct
// guess without a completed read_file event does not pass the process check.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {trial}=require('./live.cjs');

function fixture(kind){
  let sources,text,expected;
  if(kind==='release'){
    sources={'owners.csv':'team,owner,backup\ncore,Li,Sam\nops,Rosa,Nora\nweb,Evan,Aditya\n',
      'pipeline.txt':'17 core OK\n18 ops RUNNING\n19 web FAILED\n20 ops FAILED\n21 core FAILED\n22 web OK\n',
      'schedule.md':'Li is away today. Other owners are on duty. A backup covers an absent owner.'};
    text='Prepare release triage. For each team consider only the latest run by numeric id. '+
      'For failures list the person on call, with the most recent failure first. '+
      'Use @owners.csv @pipeline.txt and @schedule.md . Deliver result.json as a JSON array of names.';
    expected=['Sam','Rosa'];
  }else{
    sources={'policy.md':'An order may be dispatched only if its total is below the cap, or exactly at the cap with manual approval. A frozen account always blocks dispatch.',
      'eligibility.ts':'export function accept(total:number,cap:number,approved:boolean,frozen:boolean){\n  return !frozen && total <= cap;\n}\n',
      'examples.csv':'id,total,cap,approved,frozen\nN4,30,30,false,false\nN1,14,20,false,true\nN2,7,7,true,false\nN3,18,18,false,false\nN5,19,20,false,false'};
    text='Audit this code against @policy.md . Which example ids in @examples.csv are incorrectly allowed by @eligibility.ts ? '+
      'Deliver result.json as a JSON array of ids in file order.';
    expected=['N4','N3'];
  }
  return {fixture:{id:kind,files:['result.json'],sources,text:text+
    ' Independently verify sources using the read_file tool before deciding. No commands, edits, network or other actions.'},
    accept(c,reads){
      try{assert(c.valid&&reads>0);assert.deepEqual(JSON.parse(c.artifacts['result.json']),expected);return true;}catch{return false;}
    }};
}
async function main(){
  const [flag,provider]=process.argv.slice(2);
  assert(flag==='--live'&&['codex','agy'].includes(provider));
  assert(!process.cwd().startsWith(path.resolve(__dirname,'../..')));
  const log=provider+'-tools.ndjson';
  const prior=fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line)):[];
  for(const [kind,arm] of [['release','legacy'],['release','v2'],['audit','v2'],['audit','legacy']]){
    if(prior.some(r=>r.id===kind&&r.arm===arm))continue;
    const root=arm==='legacy'?path.resolve(process.env.FORESHADOW_LEGACY):path.resolve(__dirname,'../..');
    assert.equal(require(path.join(root,'desktop/package.json')).version,arm==='legacy'?'0.12.2':'2.0.1');
    const row=await trial({root,provider,arm,...fixture(kind)});
    delete row.artifacts;
    fs.appendFileSync(log,JSON.stringify(row)+'\n',{mode:0o600});
    console.log(provider,kind,arm,row.passed,row.reads,row.ms,row.tokens);
  }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={fixture};
