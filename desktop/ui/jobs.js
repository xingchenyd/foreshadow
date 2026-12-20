'use strict';

function createJobPanel({$,el,icon,bridge,warn,errorText,prompt,getChoice,getInput,openTask}){
  const tr=(zh,en)=>document.documentElement.lang==='en'?en:zh;
  const control=(id,tag,cls)=>{
    const node=el(tag,cls);
    node.id=id;
    if(tag==='button')node.type='button';
    return node;
  };
  const open=control('jobsOpen','button','nav-item');
  open.setAttribute('aria-haspopup','dialog');
  const label=el('span'),counter=el('kbd');
  open.append(icon('jobs'),label,counter);
  $('quickOpen').after(open);
  const dialog=control('jobsDialog','dialog','jobs-dialog');
  dialog.setAttribute('aria-labelledby','jobHeading');
  const header=el('header');
  const title=control('jobHeading','h2');
  const dismiss=control('jobDismiss','button','icon-button');
  dismiss.append(icon('close'));
  dismiss.onclick=()=>dialog.close();
  header.append(title,dismiss);
  const pane=el('section','job-form');
  const binding=el('div','job-binding'),folder=el('strong','ellipsis'),model=el('span','ellipsis');
  binding.append(icon('folder'),folder,model);
  const text=control('jobText','textarea');
  text.rows=3;
  const options=el('div','job-options');
  const option=(name,checked=false)=>{
    const field=el('label');
    const box=control(name,'input');
    box.type='checkbox';box.checked=checked;
    const span=el('span');
    field.append(box,span);
    return {field,box,span};
  };
  const team=option('jobTeam'),consent=option('jobConsent'),attach=option('jobAttach');
  attach.field.classList.add('job-attach');
  const type=control('jobFormat','select');
  for(const [key,caption] of [['',''],['docx','Word'],['pptx','PowerPoint'],['xlsx','Excel'],['md','Markdown']]){
    type.add(new Option(caption,key));
  }
  const add=control('jobAdd','button','job-primary');
  const issue=control('jobIssue','p','problem');
  issue.setAttribute('role','alert');
  const hint=el('p','job-help');
  options.append(team.field,type,add);
  pane.append(binding,text,attach.field,options,consent.field,hint,issue);
  const actions=el('div','job-tools');
  const status=el('strong'),start=control('jobToggle','button','job-toggle');
  actions.append(status,start);
  const list=control('jobList','div','job-list');
  const note=el('p','job-note');
  dialog.append(header,pane,actions,list,note);
  document.body.append(dialog);
  let state, submitting=false, previous='', draft, source='', files=[], copy;
  const withFiles=()=>files.length>0&&attach.box.checked&&!team.box.checked;
  dialog.addEventListener('close',()=>{
    files=[];copy=undefined;
    attach.box.checked=false;
    attach.span.textContent='';
  });
  function indicate(msg=''){
    issue.hidden=!msg;issue.textContent=msg;
  }
  function sync(view){
    state=view;
    const queue=state.jobs;
    if(!queue){open.hidden=true;return;}
    open.hidden=false;
    label.textContent=tr('任务队列','Task queue');
    const count=queue.items.filter(i=>i.status!=='completed').length;
    counter.textContent=count?String(count):language.shortcut('Ctrl J');
    open.classList.toggle('job-on',!!count&&queue.armed);
    if(dialog.open)render();
  }
  function show(){
    if(!state?.jobs||document.querySelector('dialog[open]'))return;
    const choice=getChoice()||{};
    const current=getInput()||{};
    const modelId=choice.provider==='api'?state.api.model:choice.model||'';
    const key=JSON.stringify([state.cwd,state.activeId,choice.provider,modelId,choice.mode]);
    const extra=!!(current.materials?.length||current.browserTicket||current.loading);
    files=choice.mode==='read-only'&&!current.loading&&!current.browserTicket&&
      current.materials?.every(f=>typeof f.text==='string'&&!f.image)?current.materials:[];
    copy={text:prompt.value,format:current.format||''};
    attach.box.checked=false;
    if(source!==key||!text.value)text.value=extra?'':prompt.value;
    source=key;
    draft={cwd:state.cwd,provider:choice.provider,model:modelId,effort:choice.effort,mode:choice.mode,
      anticipate:!!current.anticipate,prefetch:choice.prefetch,gitHistory:!!choice.gitHistory,taskType:choice.taskType||'auto'};
    // Remains a separate draft. Attachments require a fresh, visible choice
    // for each job. Don't carry forward any other permission.
    type.value=extra?'':current.format||'';
    team.box.checked=consent.box.checked=false;
    indicate();
    previous='';
    dialog.showModal();render();text.focus();
    if(extra&&!files.length)indicate(tr('本次仅排入下方文字。要附材料，请使用只读模式，等待解析完成并取消网页授权。图片可先转成文字。','Only the text below will be queued. For attachments choose read-only, finish parsing and turn off web access. Convert images to text first.'));
  }
  open.onclick=show;
  document.addEventListener('keydown',e=>{
    if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='j'||e.isComposing||e.altKey||e.repeat||e.shiftKey)return;
    e.preventDefault();show();
  });
  function update(){
    const running=state.jobs.armed;
    const write=draft.mode==='workspace-write'&&!team.box.checked;
    attach.field.hidden=!files.length;
    attach.box.disabled=submitting||team.box.checked;
    team.box.disabled=submitting||withFiles();
    if(files.length)attach.span.textContent=tr('随任务发送','Include')+' · '+files.map(f=>f.name+(f.truncated?tr('（节选）',' (partial)'):'')).join(' · ');
    const needs=team.box.checked||write;
    const limit=team.box.checked?3600:11000;
    const checking=draft.provider==='codex'&&state.connection.checking||draft.provider==='agy'&&state.google?.checking;
    const valid=draft.cwd && (draft.provider==='codex'&&state.connection.ready||draft.provider==='api'&&state.api.ready||
      draft.provider==='agy'&&draft.mode==='read-only'&&state.google?.ready);
    consent.field.hidden=!needs;
    consent.span.textContent=team.box.checked?tr('确认额外用量。两位只读 Agent 分别分析与复核，再调用一次模型汇总。','I approve three model turns. Two independent read-only agents analyze and review. A third turn synthesizes the results.'):
      tr('允许此任务在所示目录直接写入。API 任务执行前还会单独确认。','Allow this job to write in the folder shown above. API jobs also ask when they start.');
    add.textContent=running?tr('加入并调度','Queue and run'):tr('加入队列','Add to queue');
    add.disabled=submitting||!valid||!text.value.trim()||text.value.trim().length>limit||(needs&&!consent.box.checked);
    start.disabled=submitting||(!running&&!state.jobs.items.some(i=>i.status==='waiting'));
    hint.textContent=checking?tr('正在检测模型连接…','Checking the model connection…'):!valid?tr('先在主页选择模型和工作区。','Choose a model and workspace on the home screen first.'):
      text.value.trim().length>limit?tr('文字超出上限，最多 ','Limit exceeded. Maximum characters ')+limit:
      (write?tr('项目写入','Workspace write'):tr('只读','Read-only'))+
      (withFiles()?tr(' · 以独立副本排队，原草稿不变。取消请移除队列项。重启或再次运行时需重新附上原材料。',' · Queued separately. Remove the job to cancel the copy. Your draft stays here. Reattach the original sources on restart or retry.'):
      tr(' · 独立会话，不携带对话、附件、额外浏览授权或自定义 MCP。',' · Fresh session without chat context, attachments, browsing grants or custom MCP.'));
  }
  async function act(args){
    if(submitting)return;
    submitting=true;indicate();update();
    try{
      await bridge.jobAction(args);
      if(args.action==='add'){text.value='';consent.box.checked=false;team.box.checked=false;type.value='';}
      if(args.confirmMaterials)attach.box.checked=false;
      sync(await bridge.getState());
    }catch(e){
      if(dialog.open)indicate(t(errorText(e)));else warn(t(errorText(e)));
    }finally{submitting=false;if(dialog.open)update();}
  }
  attach.box.onchange=()=>{
    if(attach.box.checked&&!text.value.trim()&&copy){
      text.value=copy.text;
      if(!type.value)type.value=copy.format;
    }
    indicate();
    update();
  };
  team.box.onchange=()=>{consent.box.checked=false;update();};
  consent.box.onchange=text.oninput=update;
  add.onclick=()=>{
    if(!add.disabled)void act({action:'add',...draft,text:text.value.trim(),team:team.box.checked,
      ...(withFiles()?{materials:files,confirmMaterials:true}:{}),
      mode:team.box.checked?'read-only':draft.mode,confirmTeam:team.box.checked&&consent.box.checked,
      confirmWrite:!team.box.checked&&consent.box.checked,format:type.value});
  };
  start.onclick=()=>void act({action:state.jobs.armed?'pause':'start'});
  async function compare(id,labels){
    try{
      const {rows,missing}=await bridge.jobAction({action:'compare',id});
      if(!dialog.open)return;
      const panel=el('dialog','job-comparison');
      const bar=el('header'),close=el('button','icon-button');
      close.append(icon('close'));close.ariaLabel=tr('关闭','Close');close.onclick=()=>panel.close();
      const heading=tr('协作答复对照','Compare answers');
      panel.ariaLabel=heading;bar.append(el('h2','',heading),close);panel.append(bar);
      const hint=missing.length
        ?tr('两份独立答复都出现、汇总中未找到的数字','Numbers in both answers missing from the summary')+' · '+missing.slice(0,16).join(' / ')+(missing.length>16?' …':'')
        :tr('未发现共同数字的遗漏','No shared numbers missing');
      panel.append(el('p',missing.length?'problem':'',hint),
        el('p','',tr('仅在本机比对数字原文。请核对单位、写法与结论。','Local check of literal numbers only. Check units, notation and conclusions.')));
      const grid=el('div','compare-grid');
      for(const row of rows){
        const cell=el('section');
        cell.append(el('strong','',labels[row.role]),el('div','',row.text));grid.append(cell);
      }
      panel.append(grid);
      document.body.append(panel);panel.onclose=()=>panel.remove();panel.showModal();
    }catch(e){indicate(errorText(e));}
  }
  function row(item){
    const box=el('article','job-item');
    box.dataset.status=item.status;
    const top=el('div','job-line');
    const statusMap={
      failed:tr('未完成','Failed'),running:tr('执行中','Running'),completed:tr('已完成','Done'),
      waiting:item.blocked==='review'?tr('待审查','Review pending'):item.blocked==='slots'?tr('等待空闲','Waiting'):tr('已排队','Queued'),
      paused:tr('已暂停','Paused'),interrupted:tr('已中断','Interrupted')
    };
    const title=el('strong','ellipsis',item.text.trim().replace(/\s+/g,' '));
    title.title=item.text;
    top.append(el('span','job-state',statusMap[item.status]),title);
    const meta=el('div','job-meta');
    const info=el('span','ellipsis',[item.cwd.split(/[\\/]/).pop(),item.model||'Codex',
      item.team?tr('双 Agent','Two agents'):item.mode==='workspace-write'?tr('可写','Write'):tr('只读','Read-only'),item.format?.toUpperCase()].filter(Boolean).join(' · '));
    info.title=item.cwd;
    meta.append(info);
    const command=(caption,fn,cls='')=>{
      const btn=el('button',cls,caption);btn.type='button';btn.onclick=fn;meta.append(btn);
    };
    const refs={analysis:tr('分析','Analysis'),review:tr('复核','Review'),summary:tr('汇总','Summary'),single:tr('打开','Open')};
    for(const ref of item.refs.slice(item.team?-3:-1)){
      command(refs[ref.role],()=>{dialog.close();openTask(ref.id);},'job-link');
    }
    if(item.team&&item.status==='completed'&&item.refs.length>=3){
      command(tr('对照','Compare'),()=>compare(item.id,refs),'job-link compare-job');
    }
    if(['interrupted','paused','failed'].includes(item.status)){
      if(item.fileNames)command(tr('带原材料续排','Reattach and run'),()=>{
        if(!withFiles()||item.cwd!==draft.cwd||item.provider!==draft.provider||item.model!==draft.model){
          indicate(tr('请在原工作区选择原模型，在输入区重新附上原材料，打开队列并勾选「随任务发送」。','Choose the same workspace and model, attach the original files in the composer, reopen the queue and check Include.'));
          issue.scrollIntoView({block:'nearest'});
          return;
        }
        void act({action:'resume',id:item.id,cwd:draft.cwd,provider:draft.provider,model:draft.model,
          materials:files,confirmMaterials:true});
      },'job-link reattach-job');
      else command(tr('只读续排','Requeue read-only'),()=>void act({action:'resume',id:item.id}),'job-link');
    }
    const stop=item.status==='running';
    command(stop?tr('停止','Stop'):tr('移除','Remove'),()=>void act({action:stop?'stop':'remove',id:item.id}),'job-remove');
    box.append(top);
    if(item.fileNames)box.append(el('div','job-files',item.fileNames.join(' · ')));
    box.append(meta);
    if(item.omissions)box.append(el('p','problem',tr('汇总未包含两份答复中的部分共同数字，点「对照」核对。','Some shared numbers are missing in the summary. Compare answers.')));
    if(item.error)box.append(el('p','problem',item.error));
    return box;
  }
  function render(){
    const q=state.jobs,lang=document.documentElement.lang;
    title.textContent=label.textContent;
    dismiss.ariaLabel=tr('关闭','Close');
    folder.textContent=draft.cwd?.split(/[\\/]/).pop()||tr('未选择工作区','No workspace');
    folder.title=draft.cwd;
    model.textContent=[draft.provider==='api'?'API':draft.provider==='agy'?'Antigravity':'Codex',draft.model,draft.effort].filter(Boolean).join(' · ');
    text.placeholder=tr('描述目标、约束和验收要求…','Describe your goal, constraints and acceptance criteria…');
    text.ariaLabel=tr('队列任务','Queued task');
    type.options[0].text=tr('对话','Chat');
    type.ariaLabel=tr('输出格式','Output format');
    team.span.textContent=tr('双 Agent 协作','Two agents');
    const waiting=q.items.filter(i=>i.status==='waiting').length;
    status.textContent=state.activeCount+'/2 '+tr('运行中','slots busy')+' · '+waiting+tr(' 项排队',' waiting');
    start.textContent=q.armed?tr('暂停调度','Pause queue'):tr('开始队列','Start queue');
    note.textContent=(q.warning||(!q.persistent?tr('系统加密不可用，队列仅在本次运行中保留。','Encryption unavailable. Queue is in memory only.'):
      tr('待办使用系统加密保存。重启后需手动续排，恢复时只读并附带有限的已完成内容。','Pending jobs are encrypted. Requeue manually after restart. Recovered jobs are read-only with limited prior context.')))+
      tr(' 暂停调度不会中断已运行的任务。',' Pausing allows running jobs to finish.');
    const signature=JSON.stringify([lang,q.items]);
    if(signature!==previous){
      previous=signature;
      const top=list.scrollTop;
      const rows=q.items.map(row);
      list.replaceChildren(...(rows.length?rows:[el('p','job-empty',tr('可在当前任务运行时安排下一项工作。','Queue your next task while another one runs.'))]));
      list.scrollTop=top;
    }
    update();
  }
  return {sync};
}
