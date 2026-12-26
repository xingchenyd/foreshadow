'use strict';
const {docker}=require('../../desktop/terminal.cjs');
const {spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const image='python@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76';
const opts=['--network','none','--cpus','1','--memory','1g','--pids-limit','128','--cap-drop','ALL','--security-opt','no-new-privileges'];
function raw(args,input){
  const r=spawnSync('docker',args,{input,windowsHide:true,maxBuffer:40*1024*1024,timeout:60000});
  if(r.error||r.status!==0)throw Error('Docker fixture '+args[0]+' '+r.status+' '+String(r.stderr).slice(-280));
  return r.stdout;
}
const create=()=>docker(['run','--name','fs-j-'+randomUUID(),'-d',...opts,'-w','/work',image,'sleep','3600']);
const remove=id=>docker(['rm','-f',id]);
async function prepare(item){
  const container=await create();
  try{
    raw(['exec','-i',container,'python','-I','-c',
      'import json,sys,pathlib\nfor name,data in json.load(sys.stdin).items():\n p=pathlib.Path(name);p.parent.mkdir(exist_ok=True,parents=True);p.write_text(data)'],JSON.stringify(item.files));
    return {container,workdir:'/work',instruction:item.instruction};
  }catch(err){await remove(container);throw err;}
}
async function grade(h,item){
  const start=performance.now();
  // Freeze all writers before copying. The tar stream never touches the host filesystem.
  await docker(['stop','-t','0',h.container]);
  const clone=await create();
  try{
    const tar=raw(['cp',h.container+':/work/.','-']);
    raw(['exec','-i',clone,'tar','--no-same-owner','-xf','-'],tar);
    const r=spawnSync('docker',['exec','-i',clone,'timeout','45','bash','-e','-s'],{input:item.verify,
      encoding:'utf8',timeout:50000,maxBuffer:1024*1024,windowsHide:true});
    if(r.error||r.status==null||[125,126,127].includes(r.status))throw Error('Verifier failed '+r.status);
    return {pass:r.status===0,ms:Math.round(performance.now()-start),detail:r.stderr.slice(-400)};
  }finally{await remove(clone);}
}
module.exports={prepare,grade,cleanup:h=>remove(h.container),image};
