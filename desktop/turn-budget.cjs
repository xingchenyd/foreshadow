'use strict';
// Native desktop turns keep their original permissions. Do not replay a turn
// after any disconnect. A steer is one message bound to the live turn ID.
const allowed=[3,6,9];
function minutes(value){
  if(value===undefined||value===0)return 0;
  if(!allowed.includes(value))throw Error('请选择 3、6 或 9 分钟的本轮时限。');
  return value;
}
function guidance(n){
  return n?'\n\nThis turn has a '+n+' minute time limit including checks. Deliver the essential result first. Before retrying an action check for existing effects. Keep any unfinished work explicit. Respect all original constraints and the requested output format.':'';
}
function install(work,job,{clock=()=>performance.now(),schedule=setTimeout,clear=clearTimeout}={}){
  const n=minutes(job.policy?.minutes);
  if(!n)return;
  const budget=n*60000;
  const left=()=>Math.max(0,job.started+budget-clock());
  let closed=false,warned=false,attempted=false;
  const current=()=>!closed&&work.pending===job&&!work.closed&&!job.cancelled;
  const announce=text=>{
    job.task.messages.push({role:'notice',text});
    work.trace(job);work.notify();
  };
  function suggest(cause){
    if(!current()||!job.submitted||job.policy.attempts!==1||job.steering||attempted||
      job.task.provider!=='codex'||!job.engine?.canSteer||left()<8000)return;
    attempted=true;
    const hint=cause==='repeat'?
      'The same tool action returned the same result repeatedly. Check what already changed before retrying. Use a different approach if needed.':
      'Time is limited. Finish the essential deliverable now. Avoid optional work. Check existing effects before retrying.';
    const note=hint+' Preserve the original task, output format and permission boundaries.';
    job.policy.nudge='sent';
    job.steering=Promise.resolve().then(()=>{
      if(!current())return false;
      return job.engine.steer(note).then(()=>true);
    }).then(sent=>{
      job.policy.nudge=sent?cause:'skipped';
      if(sent&&current())announce(cause==='repeat'?'已在当前回合提示模型检查重复操作。':'已在当前回合提示模型优先收尾。');
    }).catch(()=>{job.policy.nudge='unconfirmed';}).finally(()=>{job.steering=null;});
  }
  const soft=schedule(()=>{
    if(!current())return;
    warned=true;job.policy.nearLimit=true;
    announce('剩余时间不足四分之一，优先保留已完成的结果。');
    suggest('time');
  },Math.max(0,left()-budget*.25));
  const hard=schedule(()=>{
    if(!current())return;
    job.policy.expired=true;
    announce('已到本轮时限。请先核对已产生的结果，再从历史记录恢复。');
    void work.stop().catch(()=>{});
  },left());
  return {
    left,
    inspect(e){
      if(!current()||job.policy.expired)return;
      if(e.type==='tool'&&['loop','failed-read'].includes(job.monitor.signal))suggest('repeat');
      if(warned&&e.type==='steer-ready')suggest('time');
    },
    close(){closed=true;clear(soft);clear(hard);}
  };
}
function recovery(task){
  if(!task.execution?.minutes||!['error','interrupted'].includes(task.status))return '';
  const start=task.messages.findLastIndex(m=>m.role==='user'&&!m.steered);
  const recent=task.messages.slice(start+1);
  const tools=recent.filter(m=>m.role==='tool');
  const steps=recent.findLast(m=>m.role==='plan')?.steps;
  const done=Array.isArray(steps)?steps.filter(s=>s?.status==='completed').length:0;
  return '[Recovery note] Prior turn interrupted. Counts cover retained events only and may be incomplete. Completed plan steps: '+done+
    '. Tool events marked complete: '+tools.filter(t=>t.status==='done').length+
    '. Failed or uncertain events: '+tools.filter(t=>t.status!=='done').length+
    '. This does not establish final success. Check current files and side effects first. Do not blindly replay actions.\n';
}
module.exports={allowed,minutes,guidance,install,recovery};
