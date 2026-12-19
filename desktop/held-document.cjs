'use strict';
const {selectEvidence}=require('./context-policy.cjs');

// Only for an explicitly pinned, uncut prose attachment in a live thread.
// Track block numbers, never copies of text. Block boundaries are functions
// of the source alone, so a later question cannot move an old offset.
const LIMIT=9000, BLOCK=1125, HORIZON=10;
function blocks(text){
  const parts=[];
  let start=0;
  while(start<text.length){
    let end=Math.min(start+BLOCK,text.length);
    if(end<text.length){
      const tail=text.slice(end-190,end);
      const boundary=Math.max(tail.lastIndexOf('\n'),tail.lastIndexOf('。'),tail.lastIndexOf('. '));
      const cut=boundary<0?tail.lastIndexOf(' '):boundary;
      if(cut>=0)end=end-tail.length+cut+1;
      if(/[\uDC00-\uDFFF]/.test(text[end]))end--;
    }
    parts.push({start,end});
    start=end;
  }
  return parts;
}

function nextSections({text,query,prior}){
  const parts=blocks(text);
  const previous=prior&&prior.turn<HORIZON?prior:undefined;
  const shared=new Set(previous?.ids);
  const needed=parts.map((part,i)=>({...part,i})).filter(b=>!shared.has(b.i));
  if(needed.length>0){
    const {spans}=selectEvidence({text,query,budget:LIMIT});
    for(const b of needed){
      b.score=0;
      for(const s of spans)b.score+=Math.max(0,Math.min(b.end,s.offset+s.text.length)-Math.max(b.start,s.offset));
    }
    // Cover what the question points to first. Break ties in source order
    // and use the remaining budget to fill gaps across successive turns.
    needed.sort((a,b)=>b.score-a.score||a.start-b.start);
  }
  const fresh=[];
  let left=LIMIT;
  for(const part of needed){
    if(part.end-part.start>left)continue;
    shared.add(part.i);
    left-=part.end-part.start;
    fresh.push(part);
  }
  const excerpts=[];
  for(const {start,end} of fresh.sort((a,b)=>a.start-b.start)){
    const last=excerpts.at(-1);
    if(last&&last.offset+last.text.length===start)last.text+=text.slice(start,end);
    else excerpts.push({offset:start,text:text.slice(start,end)});
  }
  const covered=[...shared].reduce((n,i)=>n+parts[i].end-parts[i].start,0);
  return {excerpts,covered,complete:covered===text.length,
    receipt:{ids:[...shared],turn:(previous?.turn||0)+1}};
}

function heldDocument({item,query,previous,ratio,provider,budget}){
  // A configured high cache weight rules out carrying the file forward.
  // Google exposes no comparable price. Its route is tested separately
  // on elapsed time, quality and reported total tokens.
  const eligible=provider==='agy'&&ratio===undefined||
    (provider==='codex'||provider==='agy')&&Number.isFinite(ratio)&&ratio>=0&&ratio<=.1;
  if(!eligible||!item.id||item.truncated||budget<LIMIT||
    item.text.length<=12000||item.text.length>LIMIT*3||previous?.reread)return;
  return nextSections({text:item.text,query,prior:previous?.receipt});
}
module.exports={heldDocument,nextSections,blocks};
