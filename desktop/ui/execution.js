'use strict';
function createExecution({$,el,icon,bridge,errorText,focusPrompt}){
  const tr=(a,b)=>document.documentElement.lang==='en'?b:a;
  const trigger=el('button','execution-control');
  trigger.id='executionOpen';trigger.setAttribute('aria-haspopup','dialog');
  $('scope').before(trigger);
  const panel=el('dialog','recall-panel execution-panel'),header=el('header'),title=el('h2'),close=el('button','icon-button');
  panel.id='executionPanel';panel.setAttribute('aria-labelledby','executionTitle');title.id='executionTitle';
  close.append(icon('close'));close.onclick=()=>panel.close();
  header.append(title,close);
  const modes=el('div','execution-modes'),help=el('p'),note=el('p'),label=el('label'),input=el('input');
  const repeat=el('label','recall-switch'),check=el('input'),caption=el('span'),notice=el('p','memory-error');
  const examples=el('label','recall-switch'),learn=el('input'),reuse=el('span');
  learn.type='checkbox';learn.id='executionLessons';examples.append(learn,reuse);
  const actions=el('footer'),cancel=el('button','text-button'),apply=el('button','memory-use');
  const trace=el('section','performance');
  trace.id='executionTrace';trace.hidden=true;
  $('metricCards').after(trace);
  input.id='executionFiles';input.maxLength=1100;label.htmlFor=input.id;
  input.placeholder='report.md, summary.json(total), results.csv(id,due)';input.autocomplete='off';
  check.type='checkbox';check.id='executionRepair';repeat.append(check,caption);
  apply.id='executionApply';actions.append(cancel,apply);
  panel.append(header,modes,help,label,input,repeat,examples,note,notice,actions);document.body.append(panel);
  // Start with observation and no extra task guidance. Auto is an explicit
  // choice until broader held-out evidence supports it as the default.
  let state,choice,level='lite',draft='lite',files='',repair=false,lessons=false;
  const labels=()=>({
    auto:tr('自动','Auto'),lite:tr('轻量','Lite'),balanced:tr('均衡','Balanced'),heavy:tr('深入','Heavy'),off:tr('经典','Classic')
  });
  const buttons=new Map();
  for(const key of Object.keys(labels())){
    const button=el('button');button.dataset.level=key;
    button.onclick=()=>{draft=key;render();};
    buttons.set(key,button);modes.append(button);
  }
  function render(){
    for(const [key,b] of buttons){b.textContent=labels()[key];b.setAttribute('aria-pressed',String(key===draft));}
    const readOnly=choice.mode!=='workspace-write';
    input.disabled=draft==='off'||!readOnly;
    check.disabled=input.disabled||!input.value.trim();
    if(check.disabled)check.checked=false;
    learn.disabled=draft!=='auto'||!readOnly;
    if(learn.disabled)learn.checked=false;
    help.textContent={
      auto:tr('按任务复杂度选择强度。启用工作记忆中的策略学习后，会参考同模型、同类任务的已验收结果。','Choose by task complexity. With learning enabled, prior ratings for similar tasks on this model guide selection.'),
      lite:tr('保持请求简短，只检查明确列出的文件。','Keep the prompt short. Check any requested file list.'),
      balanced:tr('按任务类型附加一次针对性核对。','Add a focused check for this kind of task.'),
      heavy:tr('请模型在本轮内复核边界条件、文件间一致性和遗漏。','Ask the model to review edge cases, consistency and omissions within this turn.'),
      off:tr('沿用 0.12 的对话路径，关闭本轮执行检查。','Use the 0.12 conversation path with execution checks off.')
    }[draft];
    notice.textContent=readOnly?'':tr('当前任务允许写入。文件清单和自动修正仅用于只读对话。','File lists and correction require a read-only chat.');
  }
  input.oninput=render;
  function refresh(){
    trigger.textContent=tr('执行 · ','Plan · ')+labels()[level]+(files?'  +'+files.replace(/\([^)]*\)/g,'').split(/[\s,，]+/).filter(Boolean).length:'');
    trigger.title=tr('执行策略和本轮交付检查','Execution strategy and delivery checks');
  }
  trigger.onclick=()=>{
    draft=level;
    title.textContent=tr('执行策略','Execution strategy');close.ariaLabel=tr('关闭','Close');
    label.textContent=tr('本轮交付清单（可选）','Files for this turn (optional)');
    caption.textContent=tr('格式不合格时，允许再请求一次修正，另计用量','Allow one extra, metered request if the format fails');
    reuse.textContent=tr('实验选项 · 仅在同类失败时复用已验收的修正提示','Experimental · Use verified hints for matching failures');
    note.textContent=tr('最多 12 个文件，分段返回到对话中。可在括号内指定 JSON 必需键或表格列名与顺序。内容需单独验收。复用提示还需启用工作记忆中的策略学习。','Up to 12 files shown in chat. Parentheses specify required JSON keys or ordered table headers. Review content separately. Reusing hints also requires strategy learning in Workspace memory.');
    input.value=files;check.checked=repair;learn.checked=lessons;
    cancel.textContent=tr('取消','Cancel');apply.textContent=tr('应用','Apply');
    render();panel.showModal();
  };
  cancel.onclick=()=>panel.close();
  apply.onclick=()=>{
    level=draft;
    files=input.disabled?'':input.value.trim();
    repair=!!files&&check.checked;lessons=learn.checked;
    refresh();panel.close();focusPrompt();
  };
  function clear(){files='';repair=false;lessons=false;refresh();}
  function show(p){
    trace.hidden=!p;
    if(!p)return;
    const why={
      cold:tr('初始策略','Initial policy'),baseline:tr('基线','Baseline'),trial:tr('限次比较','Trial'),
      verified:tr('按验收记录选取','Selected by ratings'),manual:tr('手动','Manual'),rollback:tr('已回退','Rolled back')
    };
    const reasons={normal:tr('正常','Normal'),uncertain:tr('观察中','Watching'),budget:tr('已达修正预算','Correction budget reached'),
      'failed-read':tr('重复失败','Repeated failure'),loop:tr('疑似重复','Possible loop')};
    trace.replaceChildren(el('strong',null,[labels()[p.level],why[p.why],reasons[p.signal]].join(' · ')));
    trace.append(el('p',null,[tr('已评价','Ratings')+' '+p.seen,tr('发送','Sends')+' '+p.attempts,
      tr('工具','Tools')+' '+p.tools,tr('失败','Errors')+' '+p.failures,tr('提醒','Alerts')+' '+p.alarms].join('  ·  ')));
    if(p.learned)trace.append(el('p',null,tr('已使用经过验收的修正经验','Applied a previously verified correction')));
    if(p.checks){
      trace.append(el('p',p.valid?'':'execution-error',p.checks+tr(' 个文件 · ',' files · ')+
        (p.fixed?tr('修正后格式通过','Format passed after correction'):p.valid?tr('格式通过','Format passed'):tr('格式待核对','Check format'))+
        tr(' · 内容需另行验收',' · Review content separately')));
    }
    for(const item of p.frontier||[])trace.append(el('p',null,labels()[item.level]+'  '+item.passes+'/'+item.n+
      tr('  每次成功 ','  Per success ')+Math.round(item.tokens)+' tokens · '+(item.ms/1000).toFixed(1)+' s'));
    if(typeof p.pass==='boolean')trace.append(el('p',null,p.pass?tr('已验收','Accepted'):tr('已记录未达要求','Failure recorded')));
    if(!p.rateable)return;
    const feedback=el('div','actions'),question=el('p',null,tr('这次交付符合实际要求吗？','Did this delivery meet the requirements?'));
    trace.append(question,feedback);
    for(const pass of [false,true]){
      const b=el('button','secondary',pass?tr('验收通过','Accept'):tr('未达要求','Reject'));
      b.id=pass?'executionPass':'executionFail';
      b.onclick=async()=>{
        feedback.hidden=true;
        try{
          const updated=await bridge.memory({action:'reviewExecution',cwd:state.cwd,id:p.id,pass});
          if(state.execution?.id===p.id)show(updated);
        }catch(e){question.textContent=errorText(e);feedback.hidden=false;}
      };
      feedback.append(b);
    }
  }
  function sync(next,settings){
    if(state&&(state.activeId!==next.activeId||state.cwd!==next.cwd||choice.mode!==settings.mode||choice.provider!==settings.provider)){
      clear();panel.close();
    }
    state=next;choice=settings;
    trigger.hidden=settings.provider==='local';trigger.disabled=!!next.busy;
    refresh();show(next.execution);
  }
  return {sync,clear,config:()=>({level,files,repair,lessons})};
}
