'use strict';
function createTaskTools({$,el,icon,bridge,panels,warn,errorText,prompt,draftKey,controls,focusPrompt}){
  const tr=(zh,en)=>document.documentElement.lang==='en'?en:zh;
  const labels={docx:'Word',xlsx:'Excel',pptx:'PowerPoint',md:'Markdown'};
  const drafts=new Map();
  // A pin is an explicit renderer-only grant, scoped to the current live task.
  // Never serialize it into exported history, jobs or another draft.
  const pins=new WeakSet();
  const used=new WeakSet();
  let view, key, current, choice, busy=false, previous='';
  const empty=()=>({files:[],format:'',loading:false,build:false});
  function button(label,fn,cls='text-button'){
    const b=el('button',cls,label); b.type='button'; b.onclick=()=>Promise.resolve().then(fn).catch(e=>warn(errorText(e)));
    return b;
  }
  function enter(next,before){
    const id=draftKey(next);
    if(id!==key){
      if(current)current.files=current.files.filter(f=>!used.has(f));
      const carry=before && ((!before.cwd && !before.activeId && !next.activeId && next.cwd)
        || next.sessions.some(t=>t.id===next.activeId&&t.resumedFrom===before.activeId&&t.status==='draft'));
      if(carry && !drafts.has(id) && current){
        drafts.set(id,current); drafts.delete(key);
      }
      if(current && !current.loading && !current.files.length && !current.format && !current.build)drafts.delete(key);
      key=id;
      if(!drafts.has(key))drafts.set(key,empty());
      current=drafts.get(key);
      $('commandApproval').checked=false;
      draw();
    }
    if(before&&before.sessions!==next.sessions){
      for(const task of before.sessions){
        if(task.id!==key && drafts.has(task.id) && !next.sessions.some(t=>t.id===task.id))drafts.delete(task.id);
      }
    }
    view=next;
  }
  function unsent(){
    const keys=[];
    for(const [id,d] of drafts)if(d.loading||d.files.some(f=>!used.has(f)))keys.push(id);
    return keys;
  }
  const peek=el('dialog','material-peek');
  const heading=el('h3','ellipsis');
  const body=el('div','material-body');
  const close=button('×',()=>peek.close(),'icon-button');
  const top=el('header'); top.append(heading,close); peek.append(top,body);document.body.append(peek);
  function preview(item){
    heading.textContent=item.name; close.ariaLabel=tr('关闭','Close');
    const note=el('p','material-size',item.image?tr('选择支持图片的 Codex 模型后发送','Send with a vision-capable Codex model'):
      item.text.length.toLocaleString()+' '+tr('字符','characters')+(item.truncated?tr(' · 内容已截断',' · Truncated'):''));
    if(item.encoding)note.textContent+=' · '+item.encoding+(item.estimatedEncoding?tr('（推测），请核对文字',' (estimated), check the text'):'');
    if(item.ocr)note.textContent+=tr(' · OCR 识别结果，请核对原件',' · Verify OCR against the source');
    const source=el(item.image?'img':'pre');
    if(item.image){source.src=item.image;source.alt=item.name;}
    else source.textContent=item.text;
    body.replaceChildren(note,source);peek.showModal();
  }
  function draw(){
    const holder=$('attachments');
    holder.replaceChildren();
    for(const f of current.files){
      const chip=el('div','material-chip');
      const name=button(f.name,()=>preview(f),'ellipsis material-view');
      name.title=tr('预览 · ','Preview · ')+f.name;
      name.prepend(icon('files'));
      const remove=button('×',()=>{current.files=current.files.filter(x=>x!==f);draw();controls();},'remove-material');
      remove.ariaLabel=tr('移除 ','Remove ')+f.name;
      chip.append(name);
      if(f.image){
        const draft=current;
        const convert=button('OCR',async()=>{
          if(draft.loading)return;
          draft.loading=true;draw();controls();
          try{
            const bytes=Uint8Array.from(atob(f.image.split(',')[1]),c=>c.charCodeAt(0));
            const text=await bridge.parseMaterial({name:f.name,bytes,ocr:true});
            if(draft.files.includes(f))draft.files[draft.files.indexOf(f)]=text;
            if(current===draft)preview(text);
          } finally {draft.loading=false;draw();controls();}
        },'ocr-button');
        convert.title=tr('在本机识别文字，替换图片','Replace the image with text using local OCR');
        chip.append(convert);
      } else if(f.ocr)chip.append(el('small','ocr-button','OCR'));
      else if(f.estimatedEncoding)chip.append(el('small','ocr-button',f.encoding+'?'));
      if(!f.image){
        const held=pins.has(f);
        const pin=button(held?tr('已保留','Pinned'):tr('保留','Pin'),()=>{
          if(held){pins.delete(f);if(used.has(f))current.files=current.files.filter(v=>v!==f);}
          else pins.add(f);
          draw();controls();
        },'retain-material');
        pin.title=tr('在当前会话的后续提问中继续附上，切换会话即清除','Reattach in this conversation until removed or you leave it');
        pin.setAttribute('aria-pressed',String(held));
        chip.append(pin);
      }
      chip.append(remove);
      holder.append(chip);
    }
    if(current.loading)holder.append(el('span','spinner'));
    holder.hidden=!holder.childElementCount;
    $('outputFormat').value=current.format;
  }
  const picker=$('attachmentPicker');
  $('attach').onclick=()=>picker.click();
  picker.onchange=()=>{const files=[...picker.files];picker.value='';void add(files);};
  async function add(files){
    if(!current||$('attach').disabled||!files.length)return;
    const draft=current;
    draft.loading=true;
    const errors=[];
    draw();controls();
    try{
      const count=6-draft.files.length;
      if(files.length>count)errors.push(tr('每轮最多 6 份附件。','Up to six files per turn.'));
      for(const f of files.slice(0,count)){
        try{
          if(f.size>16*1024*1024)throw new Error(tr('超过 16 MiB','Over 16 MiB'));
          const parsed=await bridge.parseMaterial({name:f.name,bytes:new Uint8Array(await f.arrayBuffer())});
          if(parsed.image && draft.files.filter(x=>x.image).length>=3)throw new Error(tr('最多 3 张图片','Up to three images'));
          draft.files.push(parsed);
          if(parsed.estimatedEncoding)errors.push(f.name+tr(' 暂按 GB18030 打开，发送前请点击文件名核对文字。',' was decoded as GB18030. Preview it before sending.'));
        }catch(e){errors.push(f.name+' · '+errorText(e));}
      }
    }finally{
      draft.loading=false;
      if(current===draft){draw();controls();warn(errors.join('  '));focusPrompt();}
    }
  }
  document.addEventListener('paste',e=>{
    const files=[...(e.clipboardData?.files||[])];
    if(files.length && !document.querySelector('dialog[open]')&&!$('attach').disabled){e.preventDefault();void add(files);}
  });
  document.addEventListener('dragover',e=>{
    if(!e.dataTransfer.types.includes('Files'))return;
    e.preventDefault();
    if(!$('attach').disabled&&!document.querySelector('dialog[open]'))$('composer').classList.add('dropping');
  });
  document.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('composer').classList.remove('dropping');});
  document.addEventListener('drop',e=>{
    e.preventDefault();$('composer').classList.remove('dropping');
    if(!document.querySelector('dialog[open]'))void add([...e.dataTransfer.files]);
  });
  $('outputFormat').onchange=()=>{current.format=$('outputFormat').value;current.build=false;controls();focusPrompt();};
  function kept(){
    return current.files.filter(f=>used.has(f)&&pins.has(f)&&!f.image);
  }
  function collect(){
    const draft=current;
    const data={materials:[...current.files],pinned:current.files.length===1&&pins.has(current.files[0]),format:current.format,commandApproval:$('commandApproval').checked};
    const slots=data.materials.flatMap((m,i)=>pins.has(m)&&!m.image?[i]:[]);
    if(slots.length)data.pinSlots=slots;
    return {data,clear(taskId){
      const repeat=data.materials.filter(f=>pins.has(f)&&draft.files.includes(f));
      draft.files=draft.files.filter(f=>!data.materials.includes(f));draft.format='';draft.build=false;
      if(taskId&&view?.activeId===taskId&&key===taskId){
        for(const f of repeat)if(current.files.length<6){used.add(f);current.files.push(f);}
      }
      draw();controls();
    }};
  }
  function sync(selected,locked){
    choice=selected; busy=locked;
    const local=selected.provider==='local';
    $('attach').disabled=$('outputFormat').disabled=local||$('composer').hidden||prompt.disabled||current.loading;
    $('formatText').textContent=labels[current.format]||tr('对话','Chat');
    $('formatPicker').classList.toggle('chosen',!!current.format);
    $('formatPicker').title=tr('输出格式 · 在本机生成文件','Output format · Create a file locally');
    $('commandOption').hidden=selected.provider!=='api'||selected.mode!=='workspace-write'||!!view.activeId;
    if($('commandOption').hidden)$('commandApproval').checked=false;
    const note=$('attachmentNote'),files=current.files;
    note.hidden=!files.length;
    const cut=files.some(f=>f.truncated),ocr=files.some(f=>f.ocr);
    note.textContent=tr('点击预览 · 发送后模型可按需读取附件','Preview before sending · The model can read attached content')+
      (cut?tr(' · 有材料被截断，请核对',' · Truncated, check content'):'');
    if(files.some(f=>pins.has(f)))note.textContent=tr('已保留的材料每轮都可发给模型，离开会话后清除。','Pinned material is shared on each turn until you leave this conversation.')+
      (cut?tr(' · 有材料被截断，请核对',' · Truncated, check content'):'');
    if(ocr)note.textContent+=tr(' · OCR 请核对数字与专有名词',' · Check OCR for names and numbers');
    note.classList.toggle('cut',cut||ocr);
    const target=$('deliveryNote');
    target.replaceChildren();
    if(current.format) {
      target.append(tr('将回复导出为 ','Export reply as ')+labels[current.format]+tr(' · 文档 / Foreshadow / Exports',' · Documents / Foreshadow / Exports'));
    }
    target.hidden=!target.childNodes.length;
    if(local){$('attachments').hidden=true;note.hidden=target.hidden=true;}
    else $('attachments').hidden=!files.length&&!current.loading;
    document.querySelectorAll('.answer-export').forEach(b=>b.disabled=busy);
    results();
  }
  function showResult(action,name){
    return bridge.showResult({id:view.activeId,action,name});
  }
  function results(){
    const box=$('results'),active=view.sessions.find(s=>s.id===view.activeId);
    const kept=name=>!view.review?.files.some(f=>f.path===name&&f.status==='undone');
    const list=(active?.outputs||[]).filter(kept);
    const web=(active?.webFiles||list).filter(kept);
    const page=web.find(name=>/(^|\/)index\.html?$/i.test(name))||web.find(name=>/\.html?$/i.test(name));
    const signature=JSON.stringify([document.documentElement.lang,view.activeId,view.busy,list,page]);
    if(signature===previous)return;
    previous=signature;
    box.replaceChildren();
    box.hidden=(!list.length&&!page)||view.busy;
    if(box.hidden)return;
    const top=el('div','output-head');
    top.append(icon('folder'),el('strong','',tr('本轮文件','Files this turn')+' · '+list.length),
      button(tr('打开目录','Open folder'),()=>showResult('folder')));
    box.append(top);
    if(page)top.append(button(tr('预览应用','Preview app'),()=>showResult('web',page),'open-web'));
    for(const name of list.slice(0,5)){
      const b=button(name,()=>panels.preview(name),'output-name ellipsis');b.title=name;b.prepend(icon('files'));box.append(b);
    }
  }
  const save=el('dialog','deliver-menu');
  const saveHead=el('header');
  const done=button('×',()=>save.close(),'icon-button');
  save.append(saveHead);
  const options=el('div','deliver-choices');
  save.append(options,el('p','', 'Documents / Foreshadow / Exports'));
  document.body.append(save);
  function decorate(node,entry,index){
    if(entry.role==='artifact'){
      node.className='message artifact';
      const label=el('strong','ellipsis',entry.text);
      label.title=entry.text;
      node.replaceChildren(icon('files'),label,button(tr('定位','Show in folder'),()=>showResult('reveal',entry.text)),
        button(tr('打开','Open'),()=>showResult('open',entry.text)));
    }else if(entry.role==='user' && (entry.attachments||entry.format)){
      const line=el('div','attached-list');
      for(const item of entry.attachments||[]){
        const offset=item.focus?.offset;
        const label=item.name+(item.ocr?' · OCR':'')+(offset!=null?tr(' · 相关段落',' · Matched excerpt'):'');
        const badge=el('span','ellipsis',label);
        badge.title=offset==null?label:item.name+tr(' · 摘录起始位置 ',' · Excerpt offset ')+offset+tr('，长度 ', ', length ')+item.focus.chars;
        line.append(badge);
      }
      if(entry.format)line.append(el('span','',labels[entry.format]));
      node.append(line);
    }else if(entry.role==='assistant' && choice.provider!=='local' && entry.text){
      const b=button(tr('导出','Export'),()=>{
        if(busy)return;
        const id=view.activeId;
        done.ariaLabel=tr('关闭','Close');
        saveHead.replaceChildren(el('h3','',tr('导出这条回复','Export this answer')),done);
        options.replaceChildren();
        for(const [format,label] of Object.entries(labels)){
          options.append(button(label,async()=>{
            save.close();
            await bridge.saveAnswer({id,index,format});
            requestAnimationFrame(()=>$('stream').scrollTop=$('stream').scrollHeight);
          },'deliver-choice'));
        }
        save.showModal();
      },'text-button answer-export');
      b.disabled=busy;node.querySelector('.chat-buttons')?.prepend(b);
    }
  }
  function restoreFormat(id,format){
    if(!Object.hasOwn(labels,format))return;
    const target=drafts.get(id)||empty();
    if(target.format)return;
    target.format=format;
    drafts.set(id,target);
    if(id===key)draw();
  }
  return {enter,add,sync,unsent,collect,kept,decorate,restoreFormat,loading:()=>!!current?.loading};
}
