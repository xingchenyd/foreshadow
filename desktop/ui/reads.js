'use strict';

// Keep the original message indexes for copy, export and branching. Group
// only completed reads. Never fold errors, commands, edits or active tools.
function readGroups({el,icon}) {
  const names=new Set(['read_file','read_material','list_dir','grep_search']);
  const finished=e=>e?.role==='tool'&&e.status==='done'&&names.has(e.name);
  let previous=new Map();

  function place(parent,nodes,skip=0){
    for(const [i,node] of nodes.entries()){
      const current=parent.children[i+skip];
      if(current!==node)parent.insertBefore(node,current||null);
    }
    while(parent.childElementCount>nodes.length+skip)parent.lastElementChild.remove();
  }

  function summarize(box,group){
    const en=document.documentElement.lang==='en';
    const count=group.length, predictions=group.filter(r=>Number.isFinite(r.prediction?.score)&&
      ['swan_completed_hit','swan_inflight_coalesced'].includes(r.source)).length;
    const label=en?count+' read operations':'已完成 '+count+' 次读取';
    const hits=predictions?(en?predictions+' prediction '+(predictions===1?'hit':'hits'):'预测命中 '+predictions+' 次'):'';
    const latest=group.at(-1).detail||group.at(-1).name;
    const summary=box.firstElementChild;
    const parts=[label,latest,hits];
    if(parts.every((value,i)=>value===summary.children[i+1].textContent))return;
    parts.forEach((value,i)=>{summary.children[i+1].textContent=value;});
    summary.children[3].hidden=!hits;
  }

  return function render(root,entries,nodes,reset){
    if(reset)previous.clear();
    const groups=new Map(),rows=[];
    for(let i=0;i<entries.length;){
      let end=i;
      while(finished(entries[end]))end++;
      if(end-i<3){
        do{rows.push(nodes[i++]);}while(i<end);
        continue;
      }
      const key=entries[i].id||i;
      let box=previous.get(key);
      const children=nodes.slice(i,end);
      if(!box){
        box=el('details','message read-group');
        const summary=el('summary');
        summary.append(icon('read'),el('strong'),el('span','ellipsis'),el('small'),icon('down'));
        box.append(summary);
        if(children.some(node=>node.open||node.contains(document.activeElement)))box.open=true;
      }
      summarize(box,entries.slice(i,end));
      place(box,children,1);
      groups.set(key,box);rows.push(box);
      i=end;
    }
    place(root,rows);
    previous=groups;
  };
}

// Only remember a viewport while the task remains in this window. Keep row
// numbers and offsets, never a copy of the conversation or detached DOM.
function readingPositions(stream,nodes){
  const saved=new Map();
  let target;
  const stop=()=>{target=null;};
  for(const event of ['wheel','pointerdown','keydown','touchstart'])stream.addEventListener(event,stop,{passive:true});
  const gap=entries=>entries.find(e=>e.role==='omitted')?.count||0;
  const group=node=>node.parentElement?.matches('.read-group')?node.parentElement:null;
  function leave(view,next,following){
    stop();
    const id=view?.activeId;
    if(id&&nodes.length){
      const record={gap:gap(view.messages),open:[],groups:[]};
      const top=stream.getBoundingClientRect().top;
      let seek=!following&&!stream.hidden;
      for(const [i,node] of nodes.entries()){
        if(view.messages[i]?.role==='tool'&&node.open)record.open.push(i);
        const box=group(node);
        const first=box&&box.children[1]===node;
        if(first&&box.open)record.groups.push(i);
        if(!seek)continue;
        if(box&&!box.open&&!first)continue;
        const summary=first&&(!box.open||node.getBoundingClientRect().top>top);
        const row=summary?box:node;
        if(row.getBoundingClientRect().bottom<=top)continue;
        const blocks=node.querySelector('.answer-body')?.children;
        const block=blocks?Array.from(blocks).findIndex(n=>n.getBoundingClientRect().bottom>top):-1;
        const anchor=block>=0?blocks[block]:row;
        record.anchor={i,block,box:row!==node,offset:anchor.getBoundingClientRect().top-top};
        seek=false;
      }
      if(record.open.length||record.groups.length||record.anchor)saved.set(id,record);
      else saved.delete(id);
    }
    const ids=new Set(next.sessions.map(t=>t.id));
    for(const id of saved.keys())if(!ids.has(id))saved.delete(id);
  }
  function enter(view){
    const record=saved.get(view.activeId);
    if(!record||record.gap!==gap(view.messages))return false;
    for(const i of record.groups){
      const box=nodes[i]&&group(nodes[i]);
      if(box)box.open=true;
    }
    for(const i of record.open)if(nodes[i]?.tagName==='DETAILS')nodes[i].open=true;
    target=record.anchor;
    return !!target;
  }
  function adjust(busy){
    if(!target)return;
    const {i,box,block,offset}=target,node=nodes[i];
    if(!node?.isConnected)return stop();
    const row=box?group(node)||node:node;
    const anchor=(block>=0&&node.querySelector('.answer-body')?.children[block])||row;
    stream.scrollTop+=anchor.getBoundingClientRect().top-stream.getBoundingClientRect().top-offset;
    // Markdown may be laid out on a later frame. The reader's own scroll,
    // a search, or an explicit jump always takes priority over restoration.
    if(!busy())stop();
  }
  return {leave,enter,adjust,stop,restoring:()=>!!target};
}
