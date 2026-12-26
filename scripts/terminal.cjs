'use strict';
const fs=require('node:fs');
const preview=require('../desktop/ui/input-preview.js');
const api=require('../desktop/terminal-job.cjs');

// Optional, local preparation for a NEW job. Never traverse the host or
// include anything other than explicitly supplied input text. Keep the
// generated manifest inspectable before the caller chooses to start a job.
function prepare(input){
  const t=api.manifest(input);
  return {...t,goal:preview(t.goal,t.files)};
}
async function cli(args){
  const [op,from,to]=args;
  if(op!=='prepare')return api.main(args);
  if(args.length!==3)throw Error('Use prepare task.json NEW_PREVIEW.json. Review before sending file contents to the selected provider.');
  const input=JSON.parse(fs.readFileSync(from,'utf8').replace(/^\uFEFF/,''));
  const result=prepare(input);
  fs.writeFileSync(to,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log('Added '+(result.goal.length-input.goal.length)+' characters. Check file excerpts in the goal before live execution. No provider was contacted.');
}
if(require.main===module)cli(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={...api,prepare,cli};
