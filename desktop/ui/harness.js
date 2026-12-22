'use strict';
function createHarness({$,el,icon,bridge,warn,errorText,focusPrompt}){
  const execution=createExecution({$,el,icon,bridge,errorText,focusPrompt});
  const tr=(zh,en)=>document.documentElement.lang==='en'?en:zh;
  const tray=el('dialog','recall-panel');tray.id='memoryDialog';
  document.body.append(tray);
  const heading=el('header'),title=el('h2'),close=el('button','icon-button');
  close.append(icon('close'));close.onclick=()=>tray.close();heading.append(title,close);
  const intro=el('p'),local=el('label','recall-switch'),check=el('input'),learn=el('strong'),stat=el('p','memory-stat');
  check.type='checkbox';check.id='learnHabits';local.append(check,learn);
  const flow=el('div','memory-flow');
  const adaptive=el('label','recall-switch'),toggle=el('input'),headingLearn=el('strong'),
    detail=el('p'),counts=el('p','memory-stat'),clearPerformance=el('button','text-button');
  toggle.type='checkbox';toggle.id='learnPerformance';adaptive.append(toggle,headingLearn);
  clearPerformance.id='clearPerformance';
  const progress=el('div','performance'),policy=el('strong'),result=el('p'),grade=el('div','actions'),
    yes=el('button','secondary'),no=el('button','secondary');
  const comparison=el('div','performance-comparison');
  progress.id='performance';yes.id='turnPass';no.id='turnFail';
  grade.append(no,yes);progress.append(policy,comparison,result,grade);progress.hidden=true;
  $('metricCards').after(progress);
  const field=name=>{
    const input=el('textarea');input.rows=2;input.maxLength=900;input.id=name;
    const label=el('label');label.htmlFor=name;
    return {label,input};
  };
  const global=field('globalNote'),project=field('projectNote');
  const note=el('p'),actions=el('footer'),reset=el('button','text-button'),save=el('button','text-button'),send=el('button','memory-use');
  send.id='useMemory';save.id='saveMemory';reset.id='resetMemory';
  actions.append(reset,save,send);
  const error=el('p','memory-error');
  tray.append(heading,local,intro,stat,flow,adaptive,detail,counts,clearPerformance,global.label,global.input,project.label,project.input,note,error,actions);
  const badge=el('button','memory-badge');badge.hidden=true;
  $('composer').prepend(badge);
  const tips=el('div','harness-tips');
  $('composer').parentElement.append(tips);
  const tip=(key,id)=>{const button=el('button');button.append(el('kbd','',language.shortcut(key)),el('span'));button.onclick=()=>$(id)?.click();tips.append(button);return button.lastChild;};
  const files=tip('@','mention'),quick=tip('Ctrl K','quickOpen'),queue=tip('Ctrl J','jobsOpen');
  let state,use=false,resetting=false,info;
  function clear(){use=false;badge.hidden=true;}
  badge.onclick=clear;
  function render(data){
    info=data;resetting=false;error.textContent='';
    title.textContent=tr('工作记忆','Workspace memory');
    close.ariaLabel=tr('关闭','Close');
    learn.textContent=tr('在本机学习跨项目的读取顺序','Learn reading habits locally across projects');
    check.checked=data.learn;
    toggle.checked=data.adapt;
    headingLearn.textContent=tr('按模型和任务学习执行策略','Learn execution strategies by model and task');
    detail.textContent=tr('在正常任务中比较耗时和总 Token，不追加请求。在「用量」评价结果后才可能采用新策略。取消勾选可暂停并保留经验。','Compare time and total tokens on regular tasks with no extra requests. Rate results in Usage before adoption. Uncheck to pause and keep history.');
    counts.textContent=data.adaptError?tr('学习已暂停，请检查本机存储。','Learning paused. Check local storage.'):
      [tr('执行记录组','Execution groups')+' '+(data.executions||0),tr('上下文分组','Context groups')+' '+data.groups,tr('试行','Provisional')+' '+data.active,tr('已回退','Withdrawn')+' '+data.withdrawn].join('  ·  ');
    clearPerformance.hidden=!data.groups&&!data.executions&&!data.adaptError;
    clearPerformance.textContent=tr('清空所有项目的性能记录','Clear performance records for all projects');
    clearPerformance.armed=false;
    intro.textContent=tr('从最近 40 项任务中统计文件类型与工具的先后关系。至少 3 个已完成任务重复出现的关系才可能影响预测排序。','Learn file-type and tool transitions from 40 recent tasks. Only patterns seen across at least three completed tasks may affect ranking.');
    stat.textContent=data.used+tr(' 项历史任务提供了可用的读取顺序',' tasks with usable file transitions');
    const groups=tr(['实现','测试','类型','入口','界面','数据'],['Source','Tests','Types','Entry','UI','Data']);
    flow.replaceChildren();
    data.counts.map((n,i)=>({n,i})).filter(a=>a.n).sort((a,b)=>b.n-a.n).slice(0,4).forEach(({n,i})=>{
      const item=el('span','',groups[Math.floor(i/6)]+' → '+groups[i%6]+'  × '+n);flow.append(item);
    });
    global.label.textContent=tr('跨项目偏好','Across projects');
    project.label.textContent=tr('仅此工作区','This workspace')+(data.cwd?' · '+data.cwd.split(/[\\/]/).at(-1):'');
    global.input.placeholder=tr('例如，先说明结论，列出需要我确认的部分。','For example, summarize findings and open questions first.');
    project.input.placeholder=tr('工作区约定、验证命令或交付要求','Project conventions, checks or delivery requirements');
    global.input.value=data.global;project.input.value=data.project;
    note.textContent=tr('偏好在本机加密保存。点「本轮带入」后才会随下一条消息发给模型。请勿保存密钥。','Notes are encrypted on this device. Only “Use once” includes notes in your next prompt. Do not store secrets here.');
    reset.textContent=tr('重置全部','Reset all');save.textContent=tr('保存','Save');send.textContent=tr('本轮带入','Use once');
    for(const item of [check,toggle,clearPerformance,global.input,project.input,reset,save,send])item.disabled=!data.available;
    if(!data.available)error.textContent=tr('本机加密存储不可用。','Local encryption is unavailable.');
    if(!data.cwd)project.input.disabled=true;
    if($('composer').hidden)send.disabled=true;
    $('memoryLed').hidden=!data.learn&&!data.adapt;
  }
  async function update(action,attach=false){
    if(action==='reset'&&!resetting){resetting=true;reset.textContent=tr('确认清空所有偏好和历史信号','Confirm clearing all notes and previous signals');return;}
    try{
      const data=await bridge.memory({action,cwd:info.cwd,learn:check.checked,adapt:toggle.checked,global:global.input.value,project:project.input.value});
      render(data);clear();
      if(action==='reset')return;
      if(attach&&(data.global||data.project)){
        use=true;badge.hidden=false;
        badge.textContent=tr('本轮带入偏好  ×','Use notes once  ×');
      }
      tray.close();focusPrompt();
    }catch(e){error.textContent=errorText(e);}
  }
  $('memoryOpen').onclick=async()=>{
    try{render(await bridge.memory({action:'inspect'}));tray.showModal();}catch(e){warn(errorText(e));}
  };
  save.onclick=()=>update('save');send.onclick=()=>update('save',true);reset.onclick=()=>update('reset');
  clearPerformance.onclick=async()=>{
    if(!clearPerformance.armed){
      clearPerformance.armed=true;
      clearPerformance.textContent=tr('确认清空性能记录，保留偏好','Confirm clearing performance data only');
      return;
    }
    const draft=[global.input.value,project.input.value,toggle.checked,check.checked];
    try{
      render(await bridge.memory({action:'clearPerformance',cwd:info.cwd}));
      [global.input.value,project.input.value,toggle.checked,check.checked]=draft;
    }catch(e){error.textContent=errorText(e);}
  };
  function draw(r){
    progress.hidden=!r;
    if(!r)return;
    const label={
      columns:tr('复用记录字段','Shared record columns'),
      compact:tr('精简文件信息','Compact file metadata'),default:tr('默认策略','Default strategy'),
      balanced:tr('均衡预读','Balanced prefetch'),preview:tr('常规预览','Standard preview')
    };
    const stage=r.stage==='active'?tr('试行中','Provisional'):r.stage==='learning'?tr('验证中','Evaluating'):tr('已回退','Withdrawn');
    policy.textContent=[label[r.action],stage,'× '+r.count].join(' · ');
    comparison.replaceChildren();
    for(const [title,s] of [[tr('默认','Default'),r.normal],[tr('尝试','Trial'),r.candidate]]){
      if(!s)continue;
      const row=el('div');
      row.append(el('span',null,title+' × '+s.n),el('span',null,(s.ms/1000).toFixed(2)+' s'),
        el('span',null,s.tokens.toLocaleString('en-US')+' tokens'),el('span',null,tr('认可 ','Approved ')+s.rated));
      comparison.append(row);
    }
    const why={
      quality:tr('结果或工具执行未通过检查','Quality or tool check failed'),
      tail:tr('耗时或用量超过参考均值的 1.5 倍','Time or tokens exceeded 1.5× baseline'),
      pairTime:tr('一组配对耗时增加超过 10%，保留默认策略','One pair took over 10% longer. Kept defaults.'),
      pairTokens:tr('一组配对用量增加超过 10%，保留默认策略','One pair used over 10% more tokens. Kept defaults.'),
      credits:tr('可比的预估积分增加，保留默认策略','Estimated credits increased. Kept defaults.'),
      regression:tr('未同时达到耗时和用量目标','Combined time and usage targets missed'),
      drift:tr('近期收益下降','Recent performance declined'),
      missing:tr('上轮缺少完整计量，恢复默认','Missing usage, restored defaults'),
      stale:tr('缺少近期已确认的对照','No recent rated controls')
    };
    if(r.reason==='margin')comparison.append(el('p',null,tr('可精简的内容占以往总用量很少，跳过试探。','The estimated reduction is small relative to previous token totals. Skipping the trial.')));
    const m=r.measures;
    if(m&&Number.isFinite(m.prompt)){
      const n=x=>x.toLocaleString('en-US');
      const pair=m.original&&m.alternative?tr('默认 / 候选字符 ','Default / candidate chars ')+n(m.original)+' / '+n(m.alternative)+' · ':'';
      comparison.append(el('p',null,pair+tr('本轮交给客户端 ','Submitted to client ')+n(m.prompt)+tr(' 字符',' chars')));
      if(Number.isFinite(m.setup)&&Number.isFinite(m.send)){
        const sec=x=>(x/1000).toFixed(2)+' s';
        comparison.append(el('p',null,tr('发送前 ','Setup ')+sec(m.setup)+' · '+tr('客户端 ','Client ')+sec(m.send)+' · '+tr('工具完成 ','Completed tools ')+m.tools));
      }
    }
    comparison.append(el('p',null,why[r.blocker]||why[r.stage]||tr('同组最近记录的平均值，含尝试成本。','Recent profile averages include trial costs.')));
    grade.hidden=!r.rateable;
    yes.textContent=tr('符合要求','Meets requirements');
    no.textContent=tr('未达要求','Needs correction');
    result.textContent=r.rateable?tr('本轮结果符合要求吗？反馈只用于本机比较。','Did this result meet your requirements? Feedback stays here.'):
      typeof r.pass==='boolean'?tr('已记录反馈','Recorded')+' · '+(r.pass?yes.textContent:no.textContent):tr('本轮未计入收益','No gain credited for this turn');
    for(const b of [yes,no])b.onclick=async()=>{
      yes.disabled=no.disabled=true;
      try{
        const updated=await bridge.memory({action:'grade',id:r.id,cwd:state.cwd,pass:b===yes});
        if(state.strategy?.id===r.id)draw(updated);
      }catch(e){result.textContent=errorText(e);}
      finally{yes.disabled=no.disabled=false;}
    };
  }
  function sync(next,choice){
    execution.sync(next,choice);
    draw(next.strategy);
    if(state && (next.activeId!==state.activeId || next.cwd!==state.cwd))clear();
    state=next;
    files.textContent=tr('引用文件','Mention');
    quick.textContent=tr('快捷搜索','Quick search');
    queue.textContent=tr('任务队列','Queue');
    tips.hidden=!!state.activeId||choice.provider==='local';
  }
  return {sync,execution:execution.config,useNotes:()=>use,sent(){clear();execution.clear();}};
}
