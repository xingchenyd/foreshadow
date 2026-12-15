'use strict';
// Opt-in, read-only end-to-end trials. No requests are made on import.
// node scripts/eval-harness.cjs api|codex 1 output.jsonl
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {Workspace}=require('../desktop/workspace.cjs');
const {ApiSession,validateApi}=require('../desktop/api.cjs');
const {runCodex}=require('./codex-harness.cjs');
const repo=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(repo,name),'utf8').replace(/\r\n/g,'\n');
const digest=s=>createHash('sha256').update(s).digest('hex');
// 1960 monthly observations, in thousands. R datasets::AirPassengers.
// https://stat.ethz.ch/R-manual/R-devel/library/datasets/html/AirPassengers.html
const monthly=[417,391,419,461,472,535,622,606,508,461,390,432];
const csv='month,passengers\n'+monthly.map((v,i)=>[i+1,v].join(',')).join('\n')+'\n';
const tasks=[
 {id:'traffic',files:{'traffic.csv':csv},
  prompt:'为年度简报核对 @traffic.csv 的十二个月客运数据。passengers 单位是千人，请给出全年合计和最高月份的客运量。用一行中文回答，保留千人单位。',
  expect:['5714','622']},
 {id:'brief',files:{'study.md':read('docs/REPOSITORIES.md')},
  prompt:'阅读 @study.md ，给没有技术背景的经理写一句中文简报。说明后台未用字节减少的百分比，以及代价是少命中几次。保留原文精度。',
  expect:['57.72%','7']},
 {id:'limits',files:{},materials:[{name:'ranges.md',text:read('docs/RANGES.md')},{name:'replay.md',text:read('docs/REPOSITORIES.md')}],
  prompt:'对照两份附件，各找一条事实。ranges.md 中小文件复用的文件大小和行数上限分别是多少？replay.md 中一共回放了多少条固定任务？用一行中文给出三个数字和对应单位。',
  expect:['64','2048','32']},
 {id:'source',files:{'prefetch.cjs':read('desktop/prefetch.cjs')},
  prompt:'检查 @prefetch.cjs 。默认预读策略是什么？ranked 函数对哪些策略返回真？严格按 Default=名称, Ranked=名称/名称 回答，保留策略英文原名。',
  expect:['adaptive','smart']}
];
function passes(item,s){
  const text=s.replace(/[,，](?=\d{3}(?!\d))/g,'').replaceAll('％','%').replaceAll('*','').toLowerCase();
  if(item.id==='source')return /default\s*=\s*[\x60"']?adaptive/.test(text)&&/ranked\s*=[^\n]*\bsmart\b/.test(text)&&/ranked\s*=[^\n]*\badaptive\b/.test(text);
  if(item.id==='traffic'&&!text.includes('千人'))return false;
  return item.expect.every(n=>new RegExp('(?<![\\d.])'+n.replace('.','\\.')+'(?!\\d)').test(text));
}
class Volatile extends Workspace { save(){} }
async function runGoogle({cwd,text,materials,anticipate,model}){
  const {AgySession}=require('../desktop/agy.cjs');
  const workspace=new Volatile({history:{cwd,tasks:[]},update(){},createAgy:emit=>new AgySession({emit})});
  try{
    await workspace.connectGoogle();
    if(!workspace.google.ready)throw new Error(workspace.google.error);
    const start=performance.now();
    workspace.run({text,materials,anticipate,provider:'agy',mode:'read-only',prefetch:'adaptive',model});
    await workspace.pending?.done;
    const elapsedMs=Math.round(performance.now()-start);
    const task=workspace.current;
    const answer=task.messages.findLast(m=>m.role==='assistant')?.text||'';
    const tools=task.messages.filter(m=>m.role==='tool').map(({name,status})=>({name,status}));
    if(task.status!=='completed')console.error(task.messages.findLast(m=>m.role==='error')?.text||'interrupted');
    return {answer,tools,elapsedMs,model:task.model,effort:task.model.split('-').at(-1),usage:task.usage,trace:task.anticipation,requests:null,status:task.status};
  }finally{await workspace.close();}
}
async function runApi({cwd,text,materials,anticipate,model}){
  const endpoint=process.env.FORESHADOW_TRIAL_URL||'http://127.0.0.1:19968/v1/chat/completions';
  if(!/^http:\/\/127\.0\.0\.1:\d+\/v1\/chat\/completions$/.test(endpoint))throw new Error('Trials use loopback only.');
  const workspace=new Volatile({history:{cwd,tasks:[]},update(){},validateApi,
    createApi:(settings,emit)=>new ApiSession({...settings,nodePath:process.execPath,cliPath:path.join(repo,'dist/cli.js'),emit})});
  let timer;
  try{
    await workspace.configureApi({endpoint,protocol:'openai',model});
    const start=performance.now();
    workspace.run({text,materials,anticipate,provider:'api',mode:'read-only',prefetch:'adaptive',model});
    timer=setTimeout(()=>void workspace.stop(),180000);
    await workspace.pending?.done;
    const elapsedMs=Math.round(performance.now()-start);
    const task=workspace.current;
    const answer=task.messages.findLast(m=>m.role==='assistant')?.text||'';
    const tools=task.messages.filter(m=>m.role==='tool').map(({name,status})=>({name,status}));
    return {answer,tools,elapsedMs,model,usage:task.usage,trace:task.anticipation,requests:task.requests,status:task.status};
  }finally{clearTimeout(timer);await workspace.close();}
}
async function measure(provider,rounds,out){
  if(!['api','codex','agy'].includes(provider)||!Number.isInteger(rounds)||rounds<1||rounds>5||!out)throw new Error('Use api, agy or codex, 1–5 rounds and an unused .jsonl path.');
  fs.writeFileSync(out,'',{flag:'wx',mode:0o600});
  let model=provider==='api'?process.env.FORESHADOW_TRIAL_MODEL||'Qwen3-1.7B':process.env.FORESHADOW_TRIAL_MODEL||'';
  if(provider==='agy'&&!model)model='gemini-4-neon-xhigh';
  for(let r=0;r<rounds;r++)for(const [index,item] of tasks.entries()){
    const cwd=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fs-bench-')));
    try{
      for(const [name,content] of Object.entries(item.files))fs.writeFileSync(path.join(cwd,name),content,{flag:'wx'});
      const prompt=item.prompt+' 需要查文件时只用 read_file，不执行命令。已有证据足够则直接回答。';
      const hash=digest(JSON.stringify([item.files,item.materials||[],prompt]));
      const reverse=process.env.FORESHADOW_TRIAL_REVERSE==='1'?1:0;
      for(const on of ((index+r+reverse)%2?[true,false]:[false,true])){
        const result=await (provider==='api'?runApi:provider==='agy'?runGoogle:runCodex)({cwd,text:prompt,materials:item.materials,anticipate:on,model});
        if(model&&model!==result.model)throw new Error('Model changed');
        model=result.model;
        if(on!==!!result.trace)throw new Error('Unexpected prediction state');
        const row={id:item.id,round:r+1+reverse,provider,model,...(result.effort?{effort:result.effort}:{}),on,hash,ms:result.elapsedMs,requests:result.requests,
          tools:result.tools.map(t=>t.name+(t.status==='done'?'':'!')),input:result.usage?.input??null,
          output:result.usage?.output??null,cached:result.usage?.cached??null,
          included:result.trace?.chars||0,hits:result.trace?.hits||0,status:result.status||'completed',
          pass:passes(item,result.answer)&&(!result.status||result.status==='completed')};
        if(provider==='agy')Object.assign(row,{reportedTotal:result.usage?.total??null,thinking:result.usage?.thinking??null,responses:result.usage?.responses??null});
        fs.appendFileSync(out,JSON.stringify(row)+'\n');
        console.log(item.id,r+1,on?'on':'off',row.pass,row.ms,row.requests,row.input,row.output,row.tools.join(','),row.included);
        if(process.env.FORESHADOW_TRIAL_ANSWERS==='1')fs.appendFileSync(out+'.local',JSON.stringify([item.id,on,result.answer])+'\n',{mode:0o600});
        if(provider==='agy'&&row.status!=='completed')throw new Error('Incomplete Google turn. Check access before continuing.');
      }
    }finally{
      for(const name of Object.keys(item.files))fs.rmSync(path.join(cwd,name),{force:true});
      if(!fs.readdirSync(cwd).length)fs.rmdirSync(cwd);
    }
  }
}
if(require.main===module)measure(process.argv[2],Number(process.argv[3]),process.argv[4]).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={tasks,passes,runApi,runGoogle,measure};
