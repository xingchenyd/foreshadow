'use strict';

// One action beside an answer. All context that will cross a conversation
// boundary is visible here, including when changing providers.
function createBranches({el,icon,bridge,warn,errorText,focusPrompt,openTask,editRequest}) {
  const tr=(zh,en)=>document.documentElement.lang==='en'?en:zh;
  let activeId,locked,loading=false,saving=false,preview;
  const dialog=el('dialog','fork-dialog');
  const header=el('h2');
  header.id='forkLabel';
  dialog.setAttribute('aria-labelledby',header.id);
  const hint=el('p','fork-note');
  const children=el('div','fork-children');
  const row=el('div','fork-options');
  const models=el('select');
  const effort=el('select');
  const write=el('input');write.type='checkbox';
  const allow=el('label','fork-permission');
  const grant=el('span');
  allow.append(write,grant);
  const label=el('label','fork-label');
  const length=el('small');
  label.htmlFor='forkReference';
  const field=el('textarea');field.id=label.htmlFor;field.maxLength=5000;
  field.spellcheck=false;
  const filter=el('div','fork-search');
  const topic=el('input');
  topic.type='search';topic.maxLength=256;
  topic.spellcheck=false;topic.autocomplete='off';
  const find=el('button','text-button'),undo=el('button','text-button');
  filter.append(icon('search'),topic,find,undo);
  let previous,searching=false;
  const issue=el('p','fork-issue');
  issue.setAttribute('role','alert');
  const actions=el('div','actions');
  const cancel=el('button','secondary');
  const create=el('button','primary');
  actions.append(cancel,create);
  row.append(models,effort);
  dialog.append(header,hint,children,row,label,filter,field,allow,issue,actions);
  document.body.append(dialog);

  function feedback(message=''){
    issue.textContent=message;
    issue.hidden=!message;
  }
  function selected(){
    return models.value===''?null:preview?.options[Number(models.value)];
  }
  function validate(){
    length.textContent=field.value.length+' / 5,000';
    field.readOnly=searching||saving;
    find.disabled=saving||searching||locked||!topic.value.trim();
    undo.disabled=saving||searching||locked;
    undo.hidden=previous===undefined;
    topic.disabled=saving||searching;
    create.disabled=!!(searching||saving||locked||(!preview?.restore&&!selected())||(!field.hidden&&!field.value.trim())||field.value.length>5000);
    cancel.disabled=saving;
  }
  function select(){
    const option=selected();
    const levels=option?.efforts||[];
    effort.hidden=!levels.length;
    effort.replaceChildren(new Option(t('模型默认'),''));
    for(const k of levels)effort.add(new Option(({xhigh:t('极高'),high:t('高'),medium:t('中'),low:t('低')})[k]||k,k));
    if(models.value===String(preview.start)&&levels.includes(preview.effort))effort.value=preview.effort;
    allow.hidden=!option||option.provider==='agy';
    write.checked=false;
    feedback();validate();
  }
  topic.oninput=()=>{feedback();validate();};
  topic.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){
      e.preventDefault();e.stopPropagation();
      if(!find.disabled)find.click();
    }
  };
  undo.onclick=()=>{
    if(previous===undefined)return;
    field.value=previous;previous=undefined;
    feedback();validate();field.focus();
  };
  find.onclick=async()=>{
    if(!preview||find.disabled)return;
    const request=preview;
    const {id,index,stamp}=request;
    searching=true;feedback();validate();
    try{
      const value=await bridge.branch({action:'match',id,index,stamp,revise:request.revise,restore:request.restore,topic:topic.value});
      if(request!==preview||!dialog.open)return;
      if(!value){
        feedback(tr('这一轮以前没有找到相关内容。','No matching text through this turn.'));return;
      }
      if(value!==field.value){
        previous=field.value;field.value=value;field.scrollTop=0;
      }
      field.focus();
    }catch(e){if(request===preview)feedback(t(errorText(e)));}
    finally{searching=false;validate();}
  };
  models.onchange=select;
  field.oninput=()=>{feedback();validate();};
  cancel.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(saving)e.preventDefault();};
  dialog.onclose=()=>{
    preview=null;field.value='';topic.value='';previous=undefined;children.replaceChildren();models.replaceChildren();
  };
  create.onclick=async()=>{
    if(!preview||create.disabled||saving||(!preview.restore&&!selected()))return;
    const {id,index,stamp,revise,original}=preview;
    saving=true;feedback();validate();
    try{
      if(preview.restore){
        await bridge.resumeTask({id,stamp,reference:field.value});
      }else{
        const draft=await bridge.branch({action:'create',id,index,stamp,revise,route:Number(models.value),
          reference:field.value,effort:effort.value,allowWrite:write.checked&&!allow.hidden});
        if(revise)editRequest(draft,original);
      }
      dialog.close();
      requestAnimationFrame(focusPrompt);
    }catch(error){feedback(t(errorText(error)));}
    finally{saving=false;validate();}
  };

  async function show(id,index,revise=false,restore=false){
    if(locked||loading||saving||id!==activeId||document.querySelector('dialog[open]'))return;
    loading=true;
    try{
      const data=await bridge.branch({action:'preview',id,index,revise,restore});
      if(locked||id!==activeId||document.querySelector('dialog[open]'))return;
      preview=data;
      header.textContent=tr('从第 '+data.turn+' 轮新建分支','Branch from turn '+data.turn);
      hint.textContent=tr('选好模型，核对要引用的文字。发送新问题时才会共享下方内容。附件、工具记录和单次授权留在原会话。','Review the excerpt before changing models. It is shared only when you send a new question. Attachments, tool logs and one-time permissions stay behind.');
      label.hidden=field.hidden=!!data.revise&&!data.reference;
      row.hidden=restore;
      if(restore){
        header.textContent=tr('恢复为只读任务','Restore as a read-only task');
        hint.textContent=tr('核对或编辑下方节选。发送追问时，原服务才会收到这段文字。请重新添加需要的附件。','Review or edit the excerpt. Your original provider receives it only when you send the next message. Reattach any files you need.')+' · '+data.model;
      }else if(data.revise){
        header.textContent=tr('重新编辑第 '+data.turn+' 轮提问','Edit request from turn '+data.turn);
        hint.textContent=tr('在新分支的输入框中修改，确认后再发送。原会话保留，工作区文件不会回滚。',
          'Edit in a new branch before sending. The original chat and current workspace files stay intact.')+
          (data.original.attachments?tr(' 请重新添加需要的附件。',' Reattach any files you need.'):'');
      }
      grant.textContent=tr('允许新分支修改当前工作区','Allow this branch to edit the workspace');
      label.replaceChildren(tr('引用内容','Shared excerpt'),length);
      filter.hidden=!data.clipped;
      topic.placeholder=tr('按主题找回更早的对话','Find earlier context by topic');
      topic.setAttribute('aria-label',topic.placeholder);
      topic.value='';previous=undefined;
      find.textContent=tr('提取节选','Find excerpts');
      undo.textContent=tr('还原','Restore');
      models.setAttribute('aria-label',tr('分支模型','Branch model'));
      effort.setAttribute('aria-label',tr('推理强度','Reasoning effort'));
      children.replaceChildren();
      children.hidden=!data.children?.length;
      if(data.children?.length){
        children.append(el('span','',tr('已有分支','Existing branches')));
        for(const entry of data.children){
          const button=el('button','ellipsis',entry.title);
          button.title=entry.title;
          button.onclick=()=>{if(!saving){dialog.close();openTask(entry.id);}};
          children.append(button);
        }
      }
      models.replaceChildren();
      if(data.start===-1)models.add(new Option(tr('选择可用模型…','Choose an available model…'),''));
      data.options?.forEach((model,i)=>models.add(new Option(model.title,String(i))));
      models.value=data.start===-1?'':String(data.start);
      field.value=data.reference;
      select();
      cancel.textContent=tr('取消','Cancel');
      create.textContent=restore?tr('恢复任务','Restore task'):data.revise?tr('打开草稿','Open draft'):tr('创建分支','Create branch');
      dialog.showModal();
      if(restore){
        field.focus();field.setSelectionRange(0,0);field.scrollTop=0;
      }else models.focus();
    }catch(e){warn(t(errorText(e)));}
    finally{loading=false;}
  }
  function decorate(node,entry,index,task){
    const revise=entry.role==='user'&&!entry.steered;
    if((!revise&&entry.role!=='assistant')||!entry.text||!task||task.provider==='local')return;
    const button=el('button','icon-button '+(revise?'fork-question':'fork-answer'));
    button.title=revise?tr('在新分支中重新编辑','Edit in a new branch'):tr('从这里开始分支，可切换模型','Branch here or switch models');
    button.setAttribute('aria-label',button.title);
    button.setAttribute('aria-haspopup','dialog');
    button.append(icon(revise?'edit':'fork'));
    button.onclick=()=>show(task.id,index,revise);
    button.disabled=!!locked;
    node.querySelector('.chat-buttons')?.append(button);
  }
  function reference(entry,task){
    const box=el('details','message fork-source');
    const summary=el('summary');
    const tag=task.resumedFrom?tr('恢复的对话节选','Restored excerpt'):task.noExcerpt?tr('新分支 · 未引用历史对话','New branch · No earlier messages'):task.branchTurn?tr('引用原会话至第 '+task.branchTurn+' 轮','Context through turn '+task.branchTurn):tr('引用的对话','Conversation excerpt');
    summary.append(icon('fork'),el('span','',tag),icon('down'));
    box.append(summary);
    if(entry.text)box.append(el('pre','',entry.text));
    const parent=task.branchOf||task.resumedFrom;
    if(parent){
      const jump=el('button','text-button fork-parent',tr('打开原会话','Open parent conversation'));
      jump.dataset.parent=parent;
      jump.onclick=()=>openTask(parent);
      box.append(jump);
    }
    return box;
  }
  function sync(state,blocked){
    activeId=state.activeId;
    locked=!!(blocked||state.sessions.find(s=>s.id===activeId)?.status==='draft');
    if(preview&&dialog.open&&!saving){
      if(preview.id!==activeId)dialog.close();
      else validate();
    }
    for(const button of document.querySelectorAll('.fork-answer,.fork-question'))button.disabled=locked;
    for(const button of document.querySelectorAll('.fork-parent')){
      button.hidden=!state.sessions.some(s=>s.id===button.dataset.parent);
      button.disabled=!!state.resolving;
    }
  }
  return {decorate,reference,sync,show,restore:()=>show(activeId,undefined,false,true)};
}
