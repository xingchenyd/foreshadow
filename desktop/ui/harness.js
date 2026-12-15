'use strict';
function createHarness({$,el,icon,bridge,warn,errorText,focusPrompt}){
  const tr=(zh,en)=>document.documentElement.lang==='en'?en:zh;
  const tray=el('dialog','recall-panel');tray.id='memoryDialog';
  document.body.append(tray);
  const heading=el('header'),title=el('h2'),close=el('button','icon-button');
  close.append(icon('close'));close.onclick=()=>tray.close();heading.append(title,close);
  const intro=el('p'),local=el('label','recall-switch'),check=el('input'),learn=el('strong'),stat=el('p','memory-stat');
  check.type='checkbox';check.id='learnHabits';local.append(check,learn);
  const flow=el('div','memory-flow');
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
  tray.append(heading,local,intro,stat,flow,global.label,global.input,project.label,project.input,note,error,actions);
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
    for(const item of [check,global.input,project.input,reset,save,send])item.disabled=!data.available;
    if(!data.available)error.textContent=tr('本机加密存储不可用。','Local encryption is unavailable.');
    if(!data.cwd)project.input.disabled=true;
    if($('composer').hidden)send.disabled=true;
    $('memoryLed').hidden=!data.learn;
  }
  async function update(action,attach=false){
    if(action==='reset'&&!resetting){resetting=true;reset.textContent=tr('确认清空所有偏好和历史信号','Confirm clearing all notes and previous signals');return;}
    try{
      const data=await bridge.memory({action,cwd:info.cwd,learn:check.checked,global:global.input.value,project:project.input.value});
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
  function sync(next,choice){
    if(state && (next.activeId!==state.activeId || next.cwd!==state.cwd))clear();
    state=next;
    files.textContent=tr('引用文件','Mention');
    quick.textContent=tr('快捷搜索','Quick search');
    queue.textContent=tr('任务队列','Queue');
    tips.hidden=!!state.activeId||choice.provider==='local';
  }
  return {sync,useNotes:()=>use,sent:clear};
}
