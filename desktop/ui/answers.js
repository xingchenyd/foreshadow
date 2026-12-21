'use strict';

function answerTarget(href,root=''){
  if(typeof href!=='string'||!href||href.length>2048||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(href))return;
  if(/^https?:\/\//i.test(href)){
    try{
      const url=new URL(href);
      if(url.username||url.password||url.href.length>2048)return;
      if(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)){
        return {url:url.href,host:url.host};
      }
    }catch{}
    return;
  }
  if(!root)return;
  let path;
  try{path=decodeURIComponent(href).replaceAll('\\','/');}catch{return;}
  const range=/(?:#L(\d{1,7})(?:-L?(\d{1,7}))?|:(\d{1,7})(?::\d{1,6})?)$/i.exec(path);
  let start,end;
  if(range){
    path=path.slice(0,range.index);
    start=Number(range[1]||range[3]);end=Number(range[2]||start);
    if(!start||end<start)return;
  }
  const folder=root.replaceAll('\\','/').replace(/\/$/,'')+'/';
  const windows=/^[a-z]:\//i.test(folder);
  if((windows?path.toLowerCase():path).startsWith(windows?folder.toLowerCase():folder))path=path.slice(folder.length);
  path=path.replace(/^\.\//,'');
  // Displayable references only. The main process resolves the actual
  // project root, permissions, file type, size and link restrictions again.
  if(!path||path.startsWith('/')||/[?*:#<>"|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(path)||
     path.split('/').some(p=>!p||p==='..'||p==='.'||/[. ]$/.test(p))||
     !/\.[a-z0-9][a-z0-9_-]{0,12}$/i.test(path))return;
  return {path,start,end};
}

function readableEntities(text){
  return text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#(?:\d{1,7}|x[\da-fA-F]{1,6}));/g,s=>{
    const key=s.slice(1,-1);
    if(key[0]!=='#')return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\xa0'}[key];
    const code=key[1]==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
    return code>=32&&code<=0x10ffff&&(code<0xd800||code>0xdfff)?String.fromCodePoint(code):s;
  });
}

// Build only known DOM elements. HTML, images and unknown constructs stay
// inert. Links open the existing workspace preview or a URL review field.
function answerBlock(token,{el,codeBlock,preview,browse,root}){
  const en=document.documentElement.lang==='en';
  function link(node,target){
    if(!target)return node;
    const btn=el('button','answer-link');
    btn.type='button';
    btn.append(node);
    if(target.url){
      btn.title=(en?'Review address · ':'核对网址 · ')+target.url;
      if(!node.textContent.includes(target.host))btn.append(el('small','',target.host));
      btn.onclick=()=>browse(target.url);
    }else{
      const range=target.start?'#L'+target.start+(target.end>target.start?'-L'+target.end:''):'';
      btn.title=(en?'Preview · ':'预览 · ')+target.path+range;
      btn.onclick=()=>preview(target.path,target);
    }
    return btn;
  }
  function children(node,items,depth,inside=false){
    if(depth>32)throw new RangeError();
    for(const part of items||[])node.append(build(part,depth+1,inside));
    return node;
  }
  function table(part,depth){
    const wrap=el('div','chat-table');
    const box=el('table');
    const row=(cells,heading)=>{
      const tr=el('tr');
      for(const item of cells){
        const cell=el(heading?'th':'td');
        if(heading)cell.scope='col';
        if(item.align==='right'||item.align==='center')cell.className='cell-'+item.align;
        tr.append(children(cell,item.tokens,depth));
      }
      return tr;
    };
    const head=el('thead'),body=el('tbody');
    head.append(row(part.header,true));
    for(const cells of part.rows)body.append(row(cells,false));
    box.append(head,body);wrap.append(box);
    return wrap;
  }
  function build(part,depth=0,inside=false){
    const child=(type,name)=>children(el(type,name),part.tokens,depth,inside);
    const plain=text=>document.createTextNode(text);
    switch(part.type){
      case 'heading':{
        const title=child('h3',part.depth===1?'answer-title':'');
        title.setAttribute('aria-level',String(part.depth));
        return title;
      }
      case 'paragraph':return child('p');
      case 'blockquote':return child('blockquote');
      case 'space':case 'def':return plain('');
      case 'br':return el('br');
      case 'hr':return el('hr');
      case 'strong':case 'em':case 'del':return child(part.type);
      case 'code':return codeBlock((part.lang||'').split(/\s/)[0].slice(0,48),part.text);
      case 'codespan':{
        const node=el('code',null,part.text);
        const target=!inside&&/[/\\]|#L\d|:\d+$/.test(part.text)&&answerTarget(part.text,root);
        return target?.path?link(node,target):node;
      }
      case 'list':{
        const list=el(part.ordered?'ol':'ul');
        if(part.ordered&&Number.isSafeInteger(part.start))list.start=part.start;
        return children(list,part.items,depth);
      }
      case 'list_item':return child('li',part.task?'check-item':'');
      case 'checkbox':return el('span',part.checked?'md-task checked':'md-task',part.checked?'☑ ':'☐ ');
      case 'table':return table(part,depth);
      case 'link':{
        const target=answerTarget(readableEntities(part.href),root);
        if(!target||inside)return plain(part.raw);
        return link(children(el('span'),part.tokens,depth,true),target);
      }
      case 'text':return part.tokens?child('span'):plain(readableEntities(part.text));
      case 'escape':return plain(part.text);
      default:return plain(part.raw||part.text||'');
    }
  }
  return build(token);
}

function createAnswers(options){
  const byMessage=new WeakMap();
  const pending=new Set();
  let worker,current,timer,frame,notifyFrame,disabled=false;
  function schedule(){
    if(frame||current||!pending.size)return;
    frame=requestAnimationFrame(flush);
  }
  function showPlain(state){
    if(state.original?.isConnected&&state.original.textContent===state.text)return;
    state.parts=[];
    state.original=options.el('p','unformatted',state.text);
    state.body.replaceChildren(state.original);
  }
  function complete({tokens,refs}={}){
    clearTimeout(timer);
    const item=current;
    current=null;
    if(item&&item.state.body.isConnected&&item.text===item.state.text){
      const state=item.state;
      try{
        if(!tokens)throw new Error();
        // Reuse the common block prefix. Link definitions can change
        // earlier spans, so re-render the whole message in that case.
        const visible=tokens.filter(t=>t.type!=='space'&&t.type!=='def');
        let first=0;
        if(!state.refs&&!refs){
          while(first<visible.length&&first<state.parts.length&&
            visible[first].type===state.parts[first].type&&visible[first].raw===state.parts[first].raw)first++;
        }
        const fragment=document.createDocumentFragment();
        for(let i=first;i<visible.length;i++)fragment.append(answerBlock(visible[i],state.options));
        while(state.body.childNodes.length>first)state.body.lastChild.remove();
        state.body.append(fragment);
        state.parts=visible.map(({type,raw})=>({type,raw}));
        state.refs=refs;
        state.original=null;
      }catch{showPlain(state);}
      if(!notifyFrame)notifyFrame=requestAnimationFrame(()=>{
        notifyFrame=null;
        options.updated();
      });
    }
    // A worker round-trip already yields to the browser. Process a backlog
    // without waiting a whole frame between archived messages.
    if(pending.size)queueMicrotask(flush);
  }
  function stop(){
    worker?.terminate();worker=null;
    complete();
  }
  function flush(){
    frame=null;
    if(current)return;
    for(const state of [...pending].reverse()){
      pending.delete(state);
      if(!state.body.isConnected)continue;
      if(disabled){showPlain(state);continue;}
      current={state,text:state.text};
      try{
        if(!worker){
          const parser=worker=new Worker('./answer-worker.js');
          parser.onmessage=e=>{if(parser===worker)complete(e.data);};
          parser.onerror=()=>{if(parser===worker){disabled=true;stop();}};
        }
        worker.postMessage(current.text);
        timer=setTimeout(stop,2000);
      }catch{disabled=true;stop();}
      return;
    }
  }
  function set(node,text,root){
    let state=byMessage.get(node);
    if(!state){
      const body=options.el('div','answer-body');
      node.append(body);
      state={body,parts:[],text,options:{...options,root}};
      byMessage.set(node,state);
      showPlain(state);
    }else{
      state.text=text;
      if(state.original)state.original.textContent=text;
    }
    // At most one pending update per message. Never replay intermediate
    // deltas that arrived faster than this window can paint.
    pending.delete(state);pending.add(state);schedule();
  }
  return {set,text:node=>byMessage.get(node)?.text||'',rendering:()=>
    !!current?.state.body.isConnected||[...pending].some(part=>part.body.isConnected)};
}
if(typeof module!=='undefined')module.exports={answerTarget,readableEntities};
