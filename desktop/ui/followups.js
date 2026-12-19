'use strict';

function createFollowUps({$,el,icon,prompt,bridge,invoke,focusPrompt,warn,kept,predict,extras}) {
  const tr=(zh,en)=>document.documentElement.lang==='en'?en:zh;
  const panel=$('followUps'),list=$('followList'),submit=$('queueMessage'),steer=$('steerMessage');
  const editor=$('followEditor'),edit=$('followText');
  let requested;
  let view,task,locked,stamp='',selection=null;
  const request=(action,params={})=>({action,taskId:view.activeId,turn:view.followUps.turn,...params});
  function act(action,params,after) {
    const data=request(action,params);
    return invoke(()=>bridge.followUp(data),after,true);
  }

  function submitText(guide) {
    if (locked || !prompt.value.trim()) return;
    input();
    const button=guide?steer:submit;
    if (button.disabled || button.hidden) return warn(guide
      ? tr('当前轮暂不接受指示，请使用排队。','Steering is unavailable on this turn. Queue a follow-up instead.')
      : $('followHint').textContent);
    const original=prompt.value, origin=view.activeId;
    act(guide?'steer':'add',{text:original,...(!guide&&kept().length?{pinned:true}:{})},()=>{
      if (origin===view.activeId && prompt.value===original) prompt.value='';
    }).finally(focusPrompt);
  }
  submit.onclick=()=>submitText(false);
  steer.onclick=()=>submitText(true);

  function openEditor(m,write=false) {
    const taskId=view.activeId;
    const open=()=>{
      if (view.activeId!==taskId) return;
      selection={id:m.id,taskId,write,asText:!!m.missing};
      $('followLabel').textContent=write?tr('确认发送这条写入任务','Send with project write access?'):tr('编辑追问','Edit follow-up');
      $('followNote').textContent=write?tr('这条消息会沿用当前会话的项目写入权限。其余追问保持暂停。','This message keeps the session’s write access. Remaining follow-ups stay paused.'):
        tr('编辑期间暂停自动发送。保存后可手动继续。','Automatic sending is paused. Resume when ready.');
      $('followSave').textContent=write?tr('确认发送','Confirm send'):tr('保存','Save');
      $('followIssue').hidden=true;
      if(m.missing){
        $('followNote').textContent=tr('这条追问的材料已移除。可保存为纯文字，再手动继续。需要原文时，请复制问题并重新附上材料。','The attachment is gone. Save as text and resume manually, or copy the question and reattach your source in the composer.');
        $('followSave').textContent=tr('改为纯文字','Save as text');
      }else if(m.pinned){
        $('followNote').textContent=tr('这条追问会沿用已保留的材料。编辑时自动暂停，保存后可继续。','This follow-up includes the pinned material. Editing pauses the queue until you resume it.');
      }
      edit.value=m.text;
      edit.readOnly=write;
      $('followSave').disabled=false;
      editor.showModal();
      if (!write) edit.focus();
    };
    if (view.followUps.reason) open();
    else act('pause',{},open);
  }
  edit.oninput=()=>{$('followSave').disabled=!edit.value.trim();};
  $('followCancel').onclick=()=>editor.close();
  $('followSave').onclick=()=>{
    if (!selection || selection.taskId!==view.activeId || locked) return;
    const {id,write}=selection;
    const text=edit.value;
    act(write?'resume':'edit',write?{id,confirmWrite:true}:{id,text,asText:selection.asText},()=>editor.close());
  };

  function button(action,name,tip,onClick,disabled=false) {
    const node=el('button','icon-button');
    node.type='button';node.dataset.follow=action;
    node.title=node.ariaLabel=tip;
    node.disabled=disabled;
    node.append(icon(name));
    node.onclick=onClick;
    return node;
  }

  function input() {
    if (!view?.followUps?.canAdd) return;
    const {items,limit,canSteer,reason}=view.followUps;
    const attached=kept().length;
    const blocked=extras()||attached&&attached!==view.followUps.pinCount;
    const disabled=locked||!prompt.value.trim();
    submit.hidden=false;
    submit.disabled=disabled||blocked||items.length>=limit;
    steer.hidden=!canSteer;
    steer.disabled=disabled;
    submit.textContent=tr('排队 ↵','Queue ↵');
    submit.title=tr('加入追问，每条单独消耗模型用量。','Queue a follow-up. Each message uses a separate model turn.');
    steer.textContent=tr('补充本轮指示','Steer now');
    steer.title=tr('立即向当前 Codex 回合补充文字指示，可能增加用量','Steer this turn with text only. May use additional tokens')+
      (/^Mac/.test(navigator.platform)?' (⌘+Enter)':' (Ctrl+Enter)');
    submit.title+=attached&&!blocked?tr(' 本轮会附上已保留的材料。',' Includes pinned material.'):'';
    const held=task.mode==='workspace-write' || reason;
    const hint=$('followHint');
    hint.title=hint.textContent=blocked?tr('材料或选项有变化，请在本轮结束后发送。','Wait for this turn to finish before sending changed attachments or options.'):
      items.length>=limit?tr('最多 8 条追问','Queue full · 8 follow-ups'):
      attached?tr('沿用已保留材料 · '+attached,'With pinned files · '+attached):
      held?tr('纯文字 · 排队后手动发送','Text only · Manual send'):
        tr('纯文字 · 完成后逐条发送','Text only · Sent after completion');
  }

  function sync(next,active,busy) {
    view=next;task=active;locked=busy;
    const f=next.followUps;
    if (!f) return;
    if(f.pinRequest&&requested!==f.pinRequest){
      requested=f.pinRequest;
      const params=request('providePins',{id:f.items[0].id,token:requested,materials:kept(),anticipate:predict()});
      bridge.followUp(params).catch(e=>{
        if(view.activeId===params.taskId&&view.followUps?.pinRequest===params.token)warn(t(e.message));
      });
    }
    if (editor.open && selection?.taskId!==next.activeId) editor.close();
    panel.hidden=!f.canAdd&&!f.items.length;
    $('followSend').hidden=!f.canAdd;
    $('followHeader').hidden=list.hidden=!f.items.length;
    input();
    const key=JSON.stringify([document.documentElement.lang,next.activeId,next.busy,next.canContinue,
      next.reviewPending,next.checkpointActive,f.reason,f.pinRequest,f.persistent,f.items]);
    if (key===stamp) return;
    stamp=key;
    list.replaceChildren();
    if (!f.items.length) return;
    const write=task.mode==='workspace-write';
    const paused=!!f.reason;
    const note={
      missing:tr('材料已移除，请编辑追问','Source removed · Edit follow-up'),
      stop:tr('已停止，保留待发消息','Stopped · Unsent messages kept'),
      failed:tr('本轮未确认完成','Previous turn incomplete'),
      switch:tr('切换会话，已暂停','Paused on switching tasks'),
      restore:tr('已恢复，等待确认','Restored · Awaiting confirmation'),
      write:tr('写入需逐条确认','Confirm each write'),
      blocked:tr('请检查连接和工作区','Check connection and workspace'),
      paused:tr('暂停中','Paused')
    };
    const archived=!view.busy&&!view.canContinue;
    const review=next.reviewPending&&!next.checkpointActive;
    const label=f.items[0].missing?note.missing:archived?tr('恢复为新任务后可继续','Restore this task to continue'):
      review?tr('请先审查改动','Review changes first'):note[f.reason]||tr('本轮完成后发送','After this turn');
    $('followStatus').textContent=label+(f.persistent?'':tr(' · 仅本次运行',' · In memory'));
    $('followCount').textContent=tr('追问 ','Follow-ups ')+f.items.length;
    const toggle=$('followToggle');
    toggle.hidden=!!f.items[0].missing||!!f.pinRequest||archived||!!review||(paused&&write&&next.busy);
    toggle.textContent=!paused?tr('暂停','Pause'):write?tr('发送下一条','Send next'):tr('继续发送','Resume');
    toggle.onclick=()=>{
      if (!paused) act('pause');
      else if (write) openEditor(f.items[0],true);
      else act('resume',{id:f.items[0].id});
    };
    for (const [i,m] of f.items.entries()) {
      const row=el('li','follow-row');
      const content=el('button','ellipsis',m.text);
      content.dataset.follow='edit';
      content.title=tr('编辑追问','Edit follow-up');
      content.onclick=()=>openEditor(m);
      if(m.pinned){
        const mark=el('span','follow-pin');
        mark.append(icon(m.missing?'warning':'files'));
        mark.title=m.missing?note.missing:tr('含已保留的材料','Includes pinned material');
        content.setAttribute('aria-label',mark.title+' · '+m.text);
        content.title=mark.title+' · '+content.title;
        content.prepend(mark);
      }
      row.append(el('span','follow-index',i+1),content,
        button('up','down',tr('上移','Move up'),()=>act('up',{id:m.id}),i===0),
        button('down','down',tr('下移','Move down'),()=>act('down',{id:m.id}),i===f.items.length-1),
        button('remove','close',tr('移除追问','Remove follow-up'),()=>act('remove',{id:m.id})));
      list.append(row);
    }
  }
  return {sync,input,submitText};
}
