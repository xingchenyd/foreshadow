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
