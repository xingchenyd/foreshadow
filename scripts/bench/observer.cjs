'use strict';
const {Progress}=require('../../desktop/execution.cjs');
// Fictional tool events and independent workflow labels, including healthy
// repeats, ambiguous transient failures and read-only stalls with no progress.
const cases=[
  ['bad-path','-rA -rA',true],['fixed-path','-rA +rB',false],
  ['test-after-edit','-tA +wB -tA',false],['loop','+rA +rA +rA',true],
  ['same-test','-tB -tB -tB',true],['new-docs','+rA +rB +rC',false],
  ['updated','+rA +rA +wA +rA',false],['two-paths','-rA -rB -rA -rB -rA -rB',true],
  ['new-step','+rA +rA step +rA',false],['cyclic-reads','+rA +rB +rA +rB +rA +rB +rA +rB',true],
  ['one-failure','-rA',false],['confirm','+rA +rA',false],
  ['transient','-rB -rB',false],['alternating-errors','-rA -rB -rA -rB',true],
  ['partial','+rC -rB -rB',true],['fix-failed-test','-tB +wA +tB',false],
  ['second-path','-rA +rC -rA',false],['regression','-tC -tC',true],
  ['no-args','+r? +r? +r?',false],['stale-copy','+rC +rC +rC +rC',true],
  ['explicit-recheck','+rB +rB +rB',false],['hidden-cycle','-r? -r? -r?',true],
  ['unverified','+rA -rB',false],['distinct-failures','-rA -rB -rC',false]
];
function replay(steps){
  const monitor=new Progress(),text=[];
  const start=performance.now();
  for(const [id,s] of steps.split(' ').entries()){
    if(s==='step'){
      monitor.observe({type:'plan',steps:[{status:'completed'}]});
      text.push('A new plan step completed.');continue;
    }
    const [status,kind,label]=s;
    const name=({r:'read_file',t:'test',w:'write_file'})[kind],detail=label==='?'?'':label;
    monitor.observe({type:'tool',name,detail,id:String(id+1),status:status==='+'?'done':'error'});
    text.push([name,detail||'(unspecified)',status==='+'?'succeeded.':'failed.'].join(' '));
  }
  const signal=monitor.snapshot(0,0).signal;
  return {signal,state:text.join(' '),ms:performance.now()-start};
}
module.exports={cases,replay};
