'use strict';
// Deterministic fault injection. Counts below are simulator units only.
// Every arm starts with the same damaged answer and the same user contract.
// The stub supplies at most one predeclared candidate, independent of strategy.
const {inspect}=require('../../desktop/delivery.cjs');
const {plan,record,reason,correction,guidance}=require('../../desktop/execution.cjs');
const {diagnose}=require('./candidates.cjs');
const assert=require('node:assert/strict');
const files=['queue.json','report.csv'];
const config={level:'auto',files,repair:true,lessons:true};
const task={model:'fixture',provider:'api',mode:'read-only'};
const prompt='Export customer queue and report';
function samples(project){
  const json='<<<FILE queue.json>>>\n{"count":'+project+'}';
  const csv='<<<FILE report.csv>>>\nid,count\nA,'+project;
  const ok=json+'\n'+csv;
  const failed=json.replace(/}$/,'')+'\n'+csv;
  return [
    ['stable',ok,ok],
    ['stable',csv+'\n'+json,ok],
    ['missing',json,ok],
    ['json',failed,ok],
    ['table',ok+',x',ok],
    ['framing','preface\n'+ok,ok],
    ['json',failed,failed],
    ['other',json.replace(String(project),'0')+'\n'+csv,ok]
  ];
}
function run(){
  const rows=[],groups={};
  let learned=0;
  for(const [i,split] of ['train','train','validation','test'].entries()){
    const project='p'+(i+1);
    for(const [j,[failure,raw,replacement]] of samples(i+1).entries()){
      for(const arm of ['none','repair','learned']){
        const query=prompt+' for project '+project+', item '+j;
        const p=plan({...task,id:project+'_'+j},config,query,arm==='learned'?groups:{});
        // Lock all non-recovery variables, including model and level.
        p.level=p.base;p.why='manual';
        const initial=inspect(raw,files);
        let result=initial,extra='';
        if(arm!=='none'&&!initial.valid){
          p.recovery=reason(initial.issues);
          extra=correction(initial,files,p);
          result=inspect(replacement,files);
        }
        const pass=!!(result.valid&&JSON.parse(result.artifacts['queue.json']).count===i+1);
        const chars=(query+guidance(p,files)+raw+extra+(extra?replacement:'')).length;
        const ms=extra?2:1,tokens=Math.ceil(chars/4);
        rows.push({project,instance:String(j),split,arm,failure,pass,ms,tokens});
        if(arm==='learned'){
          if(p.used)learned++;
          // Freeze the policy before both validation and test.
          if(split==='train'&&pass)record(groups,{...p,ms,tokens,validOutput:result.valid},pass);
        }
      }
    }
  }
  const report=diagnose(rows);
  assert(learned>0);
  return {simulated:true,units:'one tick per send, four characters per proxy token',learned,report,rows};
}
if(require.main===module)console.log(JSON.stringify(run(),null,2));
module.exports={run};
