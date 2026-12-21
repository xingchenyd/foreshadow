'use strict';

// Search only the current transcript. Native highlights leave code, selections
// and the keyed message nodes used by streaming renders intact.
function createChatTools({ $, el, icon, prompt, panels, warn, pause }) {
  const local = (cn,en) => document.documentElement.lang==='en'?en:cn;
  const host=$('chatSearch'), messages=$('messages'), stream=$('stream');
  const input=el('input'), counter=el('span');
  const prev=el('button','icon-button'), next=el('button','icon-button'), exit=el('button','icon-button');
  const trigger=el('button','icon-button');
  trigger.id='findInChat';
  trigger.append(icon('search'));
  $('toggleTerminal').after(trigger);
  input.id='chatQuery';
  input.type='search';
  input.spellcheck=false;
  input.maxLength=160;
  counter.setAttribute('aria-live','polite');
  prev.append(icon('down'));next.append(icon('down'));exit.append(icon('close'));
  prev.classList.add('prev-match');
  host.append(icon('search'),input,counter,prev,next,exit);
  let matches=[], cursor=0, timer, lastLang;
  const hidden=()=>host.hidden;
  function label(node,txt) {node.title=txt;node.setAttribute('aria-label',txt);}
  function sync(changed) {
    if(changed)close();
    trigger.hidden=messages.hidden || !messages.childElementCount;
    if(lastLang===document.documentElement.lang)return;
    lastLang=document.documentElement.lang;
    label(trigger,language.shortcut(local('在对话中查找 (Ctrl+F)','Find in chat (Ctrl+F)')));
    input.placeholder=local('查找本次对话','Find in this chat');
    label(input,input.placeholder);
    label(prev,local('上一个','Previous match'));label(next,local('下一个','Next match'));
    label(exit,t('关闭'));
  }
  function close() {
    if(hidden())return;
    host.hidden=true;
    clearTimeout(timer);
    matches=[];
    input.value='';
    CSS.highlights.delete('fs-results');
    CSS.highlights.delete('fs-current');
    if(!prompt.disabled && !$('composer').hidden)prompt.focus({preventScroll:true});
  }
  function open() {
    if(trigger.hidden)return;
    if(window.innerWidth<1100)panels.close();
    host.hidden=false;
    input.focus();
    input.select();
    search(false);
  }
  function display(move) {
    counter.textContent=input.value ? (matches.length?cursor+1:0)+' / '+matches.length : '';
    prev.disabled=next.disabled=!matches.length;
    const hit=matches[cursor];
    if(!hit){CSS.highlights.delete('fs-current');return;}
    CSS.highlights.set('fs-current',new Highlight(hit));
    if(!move)return;
    pause();
    let block=hit.startContainer.parentElement.closest('details');
    while(block){
      block.open=true;
      block=block.parentElement?.closest('details');
    }
    const rect=hit.getBoundingClientRect(),viewport=stream.getBoundingClientRect();
    stream.scrollTop+=rect.top-viewport.top-viewport.height/2;
    const pre=hit.startContainer.parentElement.closest('pre');
    if(pre)pre.scrollLeft+=rect.left-pre.getBoundingClientRect().left-pre.clientWidth/2;
  }
  function search(move=true,target) {
    clearTimeout(timer);
    if(hidden())return;
    matches=[];
    const value=input.value;
    if(value){
      const needle=new RegExp(value.replace(/[.*+?^$()|[\]\\]/g,'\\$&'),'giu');
      const nodes=document.createTreeWalker(messages,NodeFilter.SHOW_TEXT);
      while(nodes.nextNode() && matches.length<3000){
        const text=nodes.currentNode;
        if(text.parentElement.closest('button:not(.answer-link),.chat-buttons'))continue;
        for(const match of text.data.matchAll(needle)){
          const range=document.createRange();
          range.setStart(text,match.index);
          range.setEnd(text,match.index+match[0].length);
          matches.push(range);
          if(matches.length===3000)break;
        }
      }
    }
    cursor=move?0:Math.min(cursor,Math.max(0,matches.length-1));
    CSS.highlights.set('fs-results',new Highlight(...matches));
    if(target){
      const found=matches.findIndex(range=>target.contains(range.startContainer));
      if(found>=0)cursor=found;
      else {
        // Some Markdown punctuation is not part of the rendered text.
        // Leave the question or answer in view even in that case.
        pause();
        target.scrollIntoView({block:'center'});
        cursor=-1;
        display(false);
        return;
      }
    }
    display(move);
  }
  function locate(phrase,target) {
    open();
    if(hidden())return;
    input.value=phrase;
    search(true,target);
    input.select();
  }
  new MutationObserver(()=>{
    if(!hidden()){clearTimeout(timer);timer=setTimeout(()=>search(false),120);}
  }).observe(messages,{childList:true,subtree:true,characterData:true});
  function step(inc) {
    if(!matches.length)return;
    cursor=cursor===-1?(inc<0?matches.length-1:0):(cursor+matches.length+inc)%matches.length;
    display(true);
  }
  input.oninput=()=>search();
  input.onkeydown=e=>{
    if(e.isComposing || e.keyCode===229)return;
    if(e.key==='Enter'){e.preventDefault();step(e.shiftKey?-1:1);}
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
  };
  prev.onclick=()=>step(-1);
  next.onclick=()=>step(1);
  exit.onclick=close;
  trigger.onclick=()=>hidden()?open():close();
  function reuse(text) {
    if(prompt.disabled||$('composer').hidden)return;
    if(window.innerWidth<1100)panels.close();
    const start=prompt.value?prompt.value.trimEnd()+'\n':'';
    prompt.focus();
    prompt.value=start+text;
    prompt.setSelectionRange(start.length,prompt.value.length);
    prompt.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function decorate(node,role,content) {
    const bar=el('div','chat-buttons');
    const copy=el('button','icon-button');
    copy.append(icon('copy'));
    label(copy,local('复制消息','Copy message'));
    copy.onclick=async()=>{
      try{
        await navigator.clipboard.writeText(typeof content==='function'?content():content);
        copy.replaceChildren(icon('check'));
        setTimeout(()=>copy.replaceChildren(icon('copy')),1100);
      }catch{warn(t('请手动复制'));}
    };
    bar.append(copy);
    if(role==='user'){
      const edit=el('button','icon-button reuse-question');
      edit.append(icon('edit'));
      label(edit,local('放入输入框编辑','Edit in composer'));
      edit.onclick=()=>reuse(content);
      bar.append(edit);
    }
    node.append(bar);
  }
  return {sync,open,close,locate,reuse,decorate};
}
