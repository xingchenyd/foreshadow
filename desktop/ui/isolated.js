'use strict';

// Separate from chat. Only explicit button clicks may send a task, export a
// file or act on a container. Opening this panel reads the local job list.
function createIsolated({el,icon,bridge,errorText,tr}){
  const models={codex:'gpt-6.3-astra',agy:'gemini-4-neon-xhigh'};
  const maxText=200000;
  const validPath=name=>!!name.trim()&&name.length<240&&name.split('/').every(
    part=>/^[\p{L}\p{N}_. -]+$/u.test(part)&&part.trim()&&!['.','..'].includes(part));
  const node=(tag,id,css,text)=>{const n=el(tag,css,text);if(id)n.id=id;return n;};
  function button(id,css,text,fn){
    const b=node('button',id,css,text);b.type='button';b.onclick=fn;return b;
  }
  const trigger=button('isolatedOpen','',null,open);
  trigger.setAttribute('aria-haspopup','dialog');
  const caption=el('span'),heading=el('strong'),detail=el('small');
  caption.append(heading,detail);trigger.append(icon('terminal'),caption,icon('right'));
  const dialog=node('dialog','isolatedPanel','recall-panel');
  dialog.setAttribute('aria-labelledby','isolatedTitle');
  document.body.append(dialog);
  let preferred='codex',draft;
  function refresh(provider){
    preferred=provider==='agy'?'agy':'codex';
    heading.textContent=tr('隔离长任务','Isolated tasks');
    detail.textContent=tr('在 Docker 中运行、恢复并导出文件','Run, resume and export files in Docker');
  }

  function open(){
    if(dialog.open)return;
    const head=el('header'),title=node('h2','isolatedTitle','',tr('隔离长任务','Isolated tasks'));
    const close=button('isolatedClose','icon-button',null,()=>dialog.close());
    close.ariaLabel=tr('关闭','Close');close.append(icon('close'));head.append(title,close);
    const controls=el('div','iso-controls');
    const createTab=button('isolatedNew','',tr('新建任务','New task'),()=>switchTo('new'));
    const historyTab=button('isolatedHistory','',tr('任务列表','Tasks'),()=>switchTo('list'));
    const reload=button('isolatedRefresh','',tr('刷新','Refresh'),()=>request({action:'list'}));
    controls.append(createTab,historyTab,reload);
    const issue=node('p','isolatedError','problem');
    issue.setAttribute('role','alert');
    const status=node('p','isolatedStatus','memory-stat');
    status.setAttribute('role','status');
    const body=el('div','iso-body'),create=el('div','iso-create'),history=el('div','iso-history');
    const list=node('div','isolatedItems'),empty=el('p','iso-empty',tr('还没有隔离任务。新建任务后可在此查看进度和导出文件。','No isolated tasks yet. Create one to track progress and export files here.'));
    history.append(el('p',null,tr('关闭面板后，正在运行的任务会继续。恢复将重新计量，用原工作区继续。请先核对之前的操作。','Closing this panel leaves active work running. A resume uses the existing workspace with a new metered budget. Check prior changes first.')),list,empty);
    let state={busy:false,items:[]},page='new',ready=false,operation='',stopping='',poll,version=0,alive=true,interacted=false;
    const cards=new Map(),files=[];
    const notePath=tr('请用相对路径，例如 data/input.csv。不能包含空目录、. 或 .. 路径段。','Enter a relative path such as data/input.csv, with no empty, . or .. segments.');
    const intro=el('p',null,tr(
      '需要 Docker 和已登录的客户端。命令在断网的 Linux 容器中执行。只使用你填写的文件，不挂载本机文件夹。模型会收到任务说明和终端输出，请勿放入密钥。',
      'Requires Docker and a signed-in client. Commands run in a networkless Linux container. Only the files you enter are provided. The model receives the task and terminal output. Keep credentials out.'));
    const form=node('fieldset','isolatedFields');form.ariaLabel=tr('输入设置','Task settings');
    const row=el('div','iso-limits');
    const field=(name,control)=>{
      const label=el('label');label.append(el('span',null,name),control);return label;
    };
    const provider=node('select','isolatedProvider');
    for(const [id,name] of [['codex','Astra · Codex'],['agy','Neon · Antigravity']]){
      const option=el('option',null,name);option.value=id;provider.append(option);
    }
    provider.value=draft?.provider||preferred;
    function limit(id,max,value){
      const input=node('input',id);input.type='number';input.step='1';input.min='1';input.max=String(max);
      input.value=String(value);input.required=true;return input;
    }
    const minutes=limit('isolatedMinutes',60,draft?.minutes??10);
    const turns=limit('isolatedTurns',80,draft?.turns??18);
    row.append(field(tr('模型','Model'),provider),field(tr('分钟 · 1–60','Minutes · 1–60'),minutes),field(tr('最多回复 · 1–80','Replies · 1–80'),turns));
    const goal=node('textarea','isolatedGoal');
    goal.rows=5;goal.maxLength=32000;goal.required=true;goal.value=draft?.goal||'';
    goal.placeholder=tr('说明完成条件和要导出的文件名，如在 /work 中生成 summary.json 并核对合计。','Include success criteria and an output name. For example, write summary.json in /work and verify the totals.');
    const goalLabel=el('label',null,tr('任务说明','Task'));goalLabel.htmlFor=goal.id;
    const goalBar=el('div','iso-row');
    const demo=button('isolatedDemo','text-button',tr('填入示例','Fill example'),()=>{
      if(goal.value.trim()||files.length)return;
      goal.value=tr('按类别汇总 data/orders.csv 的金额。将各类别金额与总计写入 /work/summary.json，并重新读取结果，核对总计与原始数据一致。',
        'Sum the amounts in data/orders.csv by category. Write each subtotal and the grand total to /work/summary.json. Read it back and check the total against the source.');
      addFile('data/orders.csv','category,amount\nbooks,120\nfood,35\nbooks,80\n');
      goal.focus();
    });
    goalBar.append(goalLabel,demo);
    const sources=node('div','isolatedFiles'),fileBar=el('div','iso-row');
    const add=button('isolatedAddFile','text-button',tr('添加文本文件','Add text file'),()=>addFile().name.focus());
    const total=el('p','iso-count');
    fileBar.append(el('strong',null,tr('输入文件（可选）','Input files (optional)')),add);
    const previewRow=el('div','iso-preview'),info=node('p','isolatedPreviewInfo');
    info.setAttribute('role','status');
    const preview=button('isolatedPreview','secondary',tr('附加文件预览','Append file preview'),appendPreview);
    const undo=button('isolatedUndoPreview','text-button',tr('撤销预览','Undo preview'),()=>removePreview(false));
    preview.setAttribute('aria-describedby',info.id);
    goal.setAttribute('aria-describedby',info.id);
    previewRow.append(preview,undo,info);
    let attached=null,removed=false;
    function exactOffset(){
      if(!attached)return -1;
      const i=goal.value.indexOf(attached.fragment);
      return i===goal.value.lastIndexOf(attached.fragment)?i:-1;
    }
    function updatePreview(){
      if(attached&&!goal.value.includes(attached.marker)&&!goal.value.includes('{"fileCount":'))attached=null;
      // A text undo can restore a now-stale, unedited preview.
      if(attached?.stale&&exactOffset()>=0)return removePreview(true);
      const edited=attached&&exactOffset()<0;
      preview.disabled=!!attached||!files.length||!goal.value.trim();
      undo.hidden=!attached;
      undo.disabled=!!edited;
      info.classList.toggle('iso-warning',!!edited);
      if(edited){
        info.textContent=attached.stale?
          tr('文件已变化，预览也已手动编辑。请自行更新或移除旧片段，首条请求将发送框内全文。','Files changed after a preview edit. Update or remove stale excerpts before the first request sends this text.'):
          tr('预览已手动编辑，请自行核对或移除。首条请求会发送框内全文。','You edited the preview. Review or remove it manually. The first request includes the entire task text.');
      }else if(attached){
        info.textContent=tr('已附加到任务说明。首条请求会发送预览，请先检查。','Added to the task. Review the preview before the first request sends it.');
      }else{
        info.textContent=removed?
          tr('输入文件已变化，旧预览已移除。需要时请重新附加。','The files changed. The old preview was removed. Append it again if needed.'):
          tr('可选。文件片段会随首条请求发送，请先检查。','Optional. Review file excerpts before sending them in the first request.');
      }
    }
    function appendPreview(){
      if(preview.disabled||attached)return;
      const inputs=readFiles();
      if(!inputs)return;
      const original=goal.value;
      const result=window.foreshadowPrepare(original,inputs);
      if(result===original||!result.startsWith(original)||result.length>goal.maxLength)
        return error(tr('没有可预览的文件或任务空间不足。可直接运行，或缩短说明后重试。','No eligible files or insufficient space. Run without a preview or shorten the task.'));
      const fragment=result.slice(original.length);
      const marker=fragment.split('\n').find(Boolean);
      if(!marker||original.includes(marker))return error(tr('说明中已有预览，请先检查或移除。','Check or remove the preview already in the task.'));
      issue.textContent='';removed=false;
      attached={fragment,marker,stale:false};
      goal.value=result;
      updatePreview();
      goal.focus();goal.setSelectionRange(original.length,original.length);
    }
    // Remove only the exact generated range. User edits before and after
    // that range survive. Never restore an older copy of the whole task.
    function removePreview(changed){
      if(!attached)return;
      const offset=exactOffset();
      if(offset<0){attached.stale=attached.stale||changed;updatePreview();return;}
      goal.value=goal.value.slice(0,offset)+goal.value.slice(offset+attached.fragment.length);
      attached=null;removed=changed;issue.textContent='';updatePreview();
      if(!changed){goal.focus();goal.setSelectionRange(offset,offset);}
    }
    function count(){return files.reduce((sum,f)=>sum+f.content.value.length,0);}
    function refreshInputs(){
      updatePreview();
      const size=count();
      total.textContent=tr('仅 UTF-8 文本，共 ','UTF-8 text only · ')+size.toLocaleString('en-US')+' / 200,000 '+tr('字符','characters');
      total.classList.toggle('problem',size>maxText);
      add.disabled=files.length>=250;
      demo.disabled=!!goal.value.trim()||files.length>0;
      demo.title=demo.disabled?tr('仅在任务和文件为空时可填入示例。','Start with an empty task and file list to use the example.'):'';
    }
    function addFile(filename='',text=''){
      const box=el('div','iso-file'),bar=el('div','iso-row'),name=el('input'),content=el('textarea');
      name.dataset.filename='';name.maxLength=239;name.placeholder='data/input.csv';name.spellcheck=false;
      name.value=filename;name.ariaLabel=tr('相对文件名','Relative file name');
      content.dataset.content='';content.rows=3;content.spellcheck=false;content.value=text;
      content.ariaLabel=tr('文件内容','File contents');content.placeholder=tr('粘贴 UTF-8 内容','Paste UTF-8 text');
      const file={name,content};
      const remove=button(null,'text-button danger',tr('移除','Remove'),()=>{
        files.splice(files.indexOf(file),1);box.remove();removePreview(true);refreshInputs();add.focus();
      });
      files.push(file);bar.append(name,remove);box.append(bar,content);sources.append(box);removePreview(true);refreshInputs();
      return file;
    }
    for(const file of draft?.files||[])addFile(file.name,file.content);
    attached=draft?.preview||null;
    form.append(row,goalBar,goal,previewRow,fileBar,sources,total);
    const submit=el('div','iso-launch');
    const start=button('isolatedStart','memory-use',tr('确认并运行','Review and run'),submitTask);
    submit.append(el('p',null,tr('确认后会消耗模型额度。容器和记录保留在本机，可在任务列表中删除。','Running uses model quota. Local records and containers stay until you delete the task.')),start);
    create.append(intro,form,submit);
    function error(text,input){
      issue.textContent=text;
      if(input){input.focus();input.scrollIntoView({block:'nearest'});}
    }
    function readFiles(){
      if(count()>maxText)return error(tr('输入文件合计超过 200,000 字符。','The files exceed 200,000 characters in total.'),files.at(-1)?.content);
      const data=new Map();
      for(const file of files){
        const path=file.name.value;
        if(!validPath(path))return error(notePath,file.name);
        if([...data.keys()].some(k=>k===path||k.startsWith(path+'/')||path.startsWith(k+'/')))
          return error(tr('文件路径重复或与目录重名。','A file path duplicates another file or directory.'),file.name);
        data.set(path,file.content.value);
      }
      const inputs=Object.fromEntries(data);
      if(JSON.stringify(inputs).length>202000)
        return error(tr('计入文件名、换行和转义后材料过长，请缩短后重试。','Please shorten the files. Names, line breaks and escapes also count toward the transfer limit.'),files.at(-1)?.content);
      return inputs;
    }
    function submitTask(){
      if(start.disabled||!Object.hasOwn(models,provider.value))return;
      if(!goal.value.trim()||goal.value.length>goal.maxLength)
        return error(tr('请填写任务，最多 32,000 字符。','Enter a task up to 32,000 characters.'),goal);
      if(!minutes.checkValidity())return error(tr('时限须为 1 至 60 的整数。','Enter 1–60 whole minutes.'),minutes);
      if(!turns.checkValidity())return error(tr('最多回复须为 1 至 80 的整数。','Enter a reply cap from 1 to 80.'),turns);
      const inputs=readFiles();
      if(!inputs)return;
      request({action:'new',task:{provider:provider.value,model:models[provider.value],goal:goal.value,
        minutes:minutes.valueAsNumber,turns:turns.valueAsNumber,files:inputs}});
    }
    const stages={
      ready:['已准备','Ready'],preparing:['准备环境中','Preparing'],running:['运行中','Running'],active:['上次意外中断','Interrupted session'],
      done:['模型已结束','Model finished'],deadline:['达到时限','Time limit'],turns:['回复次数用尽','Reply cap'],
      cancelled:['已停止','Stopped'],limit:['额度或速率受限','Usage limit'],unavailable:['环境不可用','Unavailable'],
      access:['请检查登录权限','Access required'],protocol:['回复格式异常','Response format error'],client:['客户端异常','Client error'],
      transport:['连接中断','Connection lost'],'shell-infra':['容器执行异常','Shell error'],error:['运行出错','Run failed']
    };
    const updates={send:['等待模型','Waiting for model'],pending:['命令执行中','Running command'],
      observed:['命令已返回','Command returned'],reconnect:['重新连接','Reconnecting'],end:['保存记录','Saving checkpoint']};
    const english=new Map([
      ['已取消。','Cancelled.'],
      ['请检查 Docker 容器、官方客户端登录和模型可用性。','Check the container, client sign-in and model availability.'],
      ['无法创建隔离环境。请确认 Docker 正在运行且能获取镜像。','Check that Docker is running and can obtain the container image, then create a new task.'],
      ['已有隔离任务正在处理。','Another isolated task is in progress.'],
      ['请使用支持的模型并缩短输入材料。','Choose a supported model and shorten the input files.'],
      ['找不到该任务。','Task not found. Refresh the list.'],
      ['请输入容器内的相对文件名。','Enter a relative path in the container.'],
      ['请先冻结中断的任务，已结束的任务无法续跑。','Freeze the interrupted task first. A finished task cannot resume.']
    ]);
    function explain(err){
      const text=errorText(err);
      if(text==='Container transfer failed')return tr('传输失败，请检查 Docker、文件名和大小。仅可导出 12 MB 以内的普通文件。','Transfer failed. Check Docker, the file name and size. Only regular files up to 12 MB can be exported.');
      if(text.startsWith('EEXIST'))return tr('请选择新的文件名，已存在的文件不会被覆盖。','Use a new file name. Existing files are kept.');
      if(text==='Task in progress')return tr('任务仍在使用，请等待后刷新。','The task is still in use. Refresh after it stops.');
      if(text.startsWith('spawn docker')||text.startsWith('Command failed: docker'))
        return tr('Docker 暂时不可用。请确认服务正在运行，并刷新任务列表。','Docker is unavailable. Check the service and refresh the task list.');
      return tr(text,english.get(text)||text);
    }
    function description(progress,running){
      if(!progress||!Object.hasOwn(updates,progress.kind))return '';
      const parts=[running?tr(...updates[progress.kind]):tr('最后记录','Last recorded')];
      if(Number.isInteger(progress.turn))parts.push(tr('第 ','Reply ')+progress.turn+tr(' 次回复',''));
      if(Number.isFinite(progress.at))parts.push(tr('上次更新在 ','Last event at ')+(progress.at/1000).toFixed(1)+' s');
      if(Number.isInteger(progress.exit))parts.push(tr('退出码 ','Exit ')+progress.exit);
      return parts.join(' · ');
    }
    function card(id){
      const box=el('section','iso-task'),top=el('div','iso-row'),name=el('h3'),phase=el('span','iso-phase');
      box.dataset.task=id;top.append(name,phase);
      const meta=el('p'),progress=el('p','memory-stat'),message=el('p','problem'),warning=el('p','iso-warning');
      const output=el('div','iso-row iso-output'),path=el('input');
      path.dataset.exportName='';path.maxLength=239;path.spellcheck=false;path.autocomplete='off';
      path.placeholder=tr('相对路径，如 summary.json','Relative path, e.g. summary.json');
      path.ariaLabel=tr('导出的文件路径','File path to export');
      const actions=el('div','iso-actions');
      function action(key,label,css='secondary'){
        const b=button(null,css,label,()=>{
          if(key==='export'&&!validPath(path.value))return error(notePath,path);
          request({action:key,id,...(key==='export'?{name:path.value}:{})});
        });
        b.dataset.action=key;return b;
      }
      const save=action('export',tr('导出文件','Export file'));
      const stop=action('stop',tr('停止','Stop'),'secondary danger');
      const again=action('resume',tr('核对并恢复','Review and resume'),'memory-use');
      const freeze=action('freeze',tr('冻结上次运行','Freeze previous run'));
      const remove=action('dispose',tr('删除任务及容器','Delete task and container'),'text-button danger');
      output.append(path,save);
      actions.append(stop,freeze,again,remove);
      box.append(top,meta,progress,message,warning,output,actions);
      function update(item){
        const stage=item.phase,active=stage==='active',running=stage==='running'||stage==='preparing';
        const unavailable=stage==='unavailable',locked=!!operation||state.busy;
        name.textContent=item.title||tr('未命名任务','Untitled task');
        phase.textContent=Object.hasOwn(stages,stage)?tr(...stages[stage]):tr('状态未知','Unknown state');
        phase.classList.toggle('attention',active||(!running&&stage!=='done'&&stage!=='ready'));
        meta.textContent=[item.model,item.minutes+tr(' 分钟',' min'),item.turns+tr(' 次回复',' replies'),tr('运行记录 ','Sessions ')+item.sessions].join(' · ');
        progress.textContent=description(item.progress,running);
        message.textContent=item.error?explain(item.error):'';
        warning.textContent=active?tr('上次执行异常中断。先冻结容器中的进程并保留文件，再导出检查。','Freeze the interrupted run to stop leftover processes and preserve files for inspection.'):
          unavailable?tr('环境未创建，排除故障后请新建任务。','No workspace was created. Start a new task after fixing the setup.'):
          running?'':item.pending?tr('上次命令结果未确认。请先导出文件，检查是否已经生效。','An earlier command has no confirmed result. Export and check the files before resuming.'):
          stage==='done'?tr('模型已结束本轮。请导出文件，独立核对结果。','The model ended its run. Export and check the result independently.'):'';
        stop.hidden=!running;stop.disabled=!!operation||!state.busy||stopping===id;
        stop.textContent=stopping===id?tr('已请求停止','Stopping…'):tr('停止','Stop');
        freeze.hidden=!active;
        again.hidden=running||active||unavailable||stage==='done';
        remove.hidden=running;
        remove.textContent=unavailable?tr('移除记录','Dismiss record'):tr('删除任务及容器','Delete task and container');
        output.hidden=running||active||unavailable;
        freeze.disabled=again.disabled=remove.disabled=save.disabled=path.disabled=locked;
      }
      return {box,update};
    }

    function render(){
      create.hidden=page!=='new';history.hidden=page!=='list';
      createTab.setAttribute('aria-pressed',String(!create.hidden));
      historyTab.setAttribute('aria-pressed',String(!history.hidden));
      const busy=state.busy;
      form.disabled=operation==='new';
      start.disabled=!ready||!!operation||busy;
      reload.disabled=!!operation;
      status.textContent=operation?tr('正在处理，请稍候…','Working…'):
        !ready?(issue.textContent?'':tr('正在读取本机记录…','Reading local records…')):
        busy?tr('已有隔离任务运行中。可在任务列表停止。','An isolated task is running. You can stop it under Tasks.'):'';
      empty.hidden=!ready||!!state.items.length||busy;
      const existing=new Set();
      for(const [i,item] of state.items.entries()){
        const view=cards.get(item.id)||card(item.id);
        existing.add(item.id);cards.set(item.id,view);view.update(item);
        // Preserve input focus on refresh. Reorder only when needed.
        if(list.children[i]!==view.box)list.insertBefore(view.box,list.children[i]||null);
      }
      for(const [id,view] of cards)if(!existing.has(id)){view.box.remove();cards.delete(id);}
    }
    function switchTo(tab){
      interacted=true;page=tab;issue.textContent='';render();body.scrollTop=0;
    }
    async function request(input,initial=false,automatic=false){
      if(!alive||operation)return;
      const ticket=++version,action=input.action;
      clearTimeout(poll);
      if(!automatic)issue.textContent='';
      if(action!=='list')operation=action;
      render();
      try{
        const next=await bridge.isolated(input);
        if(!alive||ticket!==version)return;
        if(!next||!Array.isArray(next.items))throw Error(tr('无法读取隔离任务。','Could not read isolated tasks.'));
        const added=action==='new'&&next.items.some(item=>!state.items.some(old=>old.id===item.id));
        state=next;ready=true;
        if(action==='stop')stopping=input.id;
        if(!state.busy)stopping='';
        if(added){
          draft=undefined;attached=null;removed=false;goal.value='';files.length=0;sources.replaceChildren();refreshInputs();
        }
        if(added||(initial&&!interacted&&(next.busy||next.items.length))){
          page='list';body.scrollTop=0;
        }
      }catch(err){
        if(alive&&ticket===version){error(explain(err));}
      }finally{
        if(alive&&ticket===version){
          operation='';render();
          if(state.busy)poll=setTimeout(()=>request({action:'list'},false,true),1500);
        }
      }
    }
    body.append(create,history);dialog.replaceChildren(head,controls,status,issue,body);
    form.oninput=e=>{
      interacted=true;
      if(sources.contains(e.target))removePreview(true);
      refreshInputs();
    };
    form.onclick=()=>{interacted=true;};
    dialog.onclose=()=>{
      clearTimeout(poll);alive=false;
      draft={provider:provider.value,minutes:minutes.value,turns:turns.value,goal:goal.value,preview:attached,
        files:files.map(f=>({name:f.name.value,content:f.content.value}))};
      dialog.replaceChildren();dialog.onclose=null;
    };
    refreshInputs();render();dialog.showModal();
    void request({action:'list'},true);
  }
  return {trigger,refresh};
}
