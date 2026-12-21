'use strict';
// Fixed, offline commands only. These never request a login, contact a
// provider, launch an application or execute a candidate model patch.
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const prefix=path.resolve(__dirname,'../..');
const args=process.argv.slice(2);
assert(args.every(a=>['--verbose','--local'].includes(a)),'Use --verbose for details, --local for the offline replay subset');
const local=[
  'verified/replay','verified/replay --remaining','verified/replay --lite',
  'verified/searches','verified/scans','verified/mini','verified/localization','verified/references',
  'expanded/history','expanded/recall','expanded/preparation','expanded/grounding','expanded/checklists',
  'expanded/meetings','expanded/han','expanded/news','expanded/linked'
];
const validations=args.includes('--local')?local:[...local,'expanded/report','expanded/site','expanded/overview'];
for(const mode of validations){
  const [name,...extra]=mode.split(' ');
  const run=spawnSync(process.execPath,[path.resolve(prefix,'scripts',name+'.cjs'),'--check',...extra],
    {cwd:prefix,encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024,env:{...process.env,NODE_PATH:''}});
  if(run.error)throw run.error;
  if(run.status!==0||args.includes('--verbose')){
    process.stdout.write(run.stdout);
    process.stderr.write(run.stderr);
  }
  assert.equal(run.status,0,'Check failed for '+mode);
  console.log('OK  '+mode);
}
if(!args.includes('--local')){
  const summary=require('../../docs/expanded-summary.json');
  console.log('Verified '+summary.runs+' conversations, '+summary.turns+' turns, Markdown tables and website data.');
}
console.log(validations.length+' counter checks complete. Re-grading the answers would require the original runs.');
