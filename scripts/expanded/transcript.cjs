'use strict';
// Extract complete turns for dialog transcripts. Offsets are relative to the
// exact local text. Keep neither a speaker directory nor a cross-task cache.
const {terms,matches,needsCoverage}=require('../../desktop/context-policy.cjs');
const WIDTH=420;
function segments(text){
  const turns=[],speakers=new Map();
  let switches=0,last;
  const label=/^[ \t]*([\p{L}][\p{L}\p{N} ._'’/()\-]{0,48})[:：][ \t]*/gmu;
  for(const m of text.matchAll(label)){
    const key=m[1].trim();
    if(/^(?:https?|ftp|file|warn(?:ing)?|info|debug|trace|error|fatal)$/i.test(key))continue;
    if(turns.length>=6500)return;
    if(last&&last!==key)switches++;
    last=key;
    speakers.set(key,(speakers.get(key)||0)+1);
    turns.push({start:m.index,body:m.index+m[0].length});
  }
  if(turns.length<28||switches<12||text.length/turns.length>920||
      speakers.size>turns.length/3||[...speakers.values()].filter(n=>n>=3).length<2)return;
  let count=0;
  for(const _ of text.matchAll(/\n[^ \n\r\t]/g))if(++count>turns.length*1.5)return;
  // Stop at the closest speaker change to the target width. Preserve long
  // utterances in one block. An isolated label alone is not body evidence.
  const blocks=[];
  turns.push({start:text.length});
  for(let j=0;j+1<turns.length;j++){
    const line=turns[j],end=turns[j+1].start;
    let block=blocks.at(-1);
    if(!block||line.start-block.lo>=WIDTH/2&&
        Math.abs(line.start-block.lo-WIDTH)<Math.abs(end-block.lo-WIDTH)){
      block={lo:line.start,tf:new Map(),named:false,pairs:new Set(),index:blocks.length};
      blocks.push(block);
    }
    line.block=block;
    block.hi=end;
  }
  if(blocks.length>=12)return {blocks,turns};
}
function score({blocks,turns},keys,{offsets,hits}){
  const df=new Map();
  let pos=0,prev=-40,last='';
  for(const [i,key]of hits){
    const off=offsets[i];
    if(off<turns[0].start)continue;
    while(turns[pos+1].start<=off)pos++;
    const {block:b,body}=turns[pos];
    if(off<body){b.named=true;continue;}
    if(!b.tf.has(key))df.set(key,(df.get(key)||0)+1);
    b.tf.set(key,(b.tf.get(key)||0)+1);
    if(i-prev<=3)b.pairs.add(last+' '+key);
    prev=i;last=key;
  }
  // Repeated speaker names must not drown out the subject. Match the
  // body first, then reward the requested speaker and nearby discussion.
  if(!df.size)return false;
  const weights=[];
  for(const [key,w]of keys){
    const n=df.get(key);
    if(n)weights.push([key,w*Math.log(1+(blocks.length-n+.5)/(n+.5))**1.25]);
  }
  for(const b of blocks){
    let total=0,word='';
    for(const [key,w]of weights){
      const f=b.tf.get(key);
      if(f)total+=w*(b.pairs.has(word+' '+key)?1.4:1)*(1+.65*Math.log(f));
      word=key;
    }
    b.score=total*(1+.2*b.tf.size)*(b.named?1.8:1)/(.55+.45*(b.hi-b.lo)/WIDTH);
  }
  const value=i=>blocks[i]?.score||0;
  for(const [i,b]of blocks.entries()){
    const near=d=>value(i+d)+value(i-d);
    b.context=b.score+.4*(near(1)+.55*near(2)+.24*near(3));
  }
  return true;
}

function selectTranscript({text,query,budget},index){
  if(typeof text!=='string'||typeof query!=='string'||text.length<=27000||text.length>400000||
      !Number.isSafeInteger(budget)||budget<3200||budget>12000||needsCoverage(query))return;
  const prompt=query.slice(-4096);
  if(!/[:：]/.test(text.slice(0,1500))||/\n[ \t]*(?:[A-H][.)、]|[1-9][.)、]|[-•*][ \t])/.test(prompt))return;
  const keys=terms(prompt.split(/(?:Question|Query|问题)\s*[：:]/i).at(-1));
  if(!keys.size)return;
  const layout=segments(text);
  if(!layout||!score(layout,keys,matches(text,keys,index)))return;
  const {blocks}=layout;
  // Seed separated matches before filling in context. The same limit
  // covers every speaker and all separators combined.
  const raw=blocks.filter(b=>b.score>0).sort((a,b)=>b.score-a.score||a.lo-b.lo);
  const seeds=[];
  for(const b of raw){
    if(seeds.length>=Math.max(1,Math.round(budget/WIDTH*.28)))break;
    if(b.hi-b.lo>WIDTH*1.7||seeds.some(p=>Math.abs(p.index-b.index)<=1))continue;
    seeds.push(b);
  }
  const ordered=blocks.filter(b=>b.context>0).sort((a,b)=>b.context-a.context||a.lo-b.lo);
  let left=Math.floor(budget*.98);
  const selected=new Set();
  if(ordered[0].hi-ordered[0].lo>left)return;
  for(const b of [...seeds,...ordered]){
    const cost=b.hi-b.lo+2;
    if(cost>left||selected.has(b))continue;
    selected.add(b);
    left-=cost;
    if(left<128||selected.size>=16)break;
  }
  if(![...selected].some(b=>b.score>0))return;
  const ranges=[];
  for(const b of blocks)if(selected.has(b)){
    if(ranges.at(-1)?.end===b.lo)ranges.at(-1).end=b.hi;
    else ranges.push({offset:b.lo,end:b.hi});
  }
  const spans=ranges.map(({offset,end})=>({offset,text:text.slice(offset,end)}));
  return {spans,reason:'relevant',transcript:true};
}

// Receipts are offsets of passages actually sent on the preceding two
// successful turns in this live conversation. An omitted passage never
// refreshes its age. Identity and pinning are checked by the caller.
function recentPassages(spans,history=[]){
  const older=history.slice(-2),union=[];
  for(const [lo,hi]of older.flat().sort((a,b)=>a[0]-b[0])){
    const prev=union.at(-1);
    if(prev&&lo<=prev[1])prev[1]=Math.max(prev[1],hi);
    else union.push([lo,hi]);
  }
  const fresh=[],shared=[];
  for(const {offset,text}of spans){
    const end=offset+text.length;
    let next=offset;
    for(const [a,b]of union){
      const lo=Math.max(a,next),hi=Math.min(b,end);
      // One short repeated utterance can be cheaper than its reference.
      if(hi-lo<320)continue;
      shared.push([lo,hi]);
      if(next<lo)fresh.push({offset:next,text:text.slice(next-offset,lo-offset)});
      next=hi;
    }
    if(next<end)fresh.push({offset:next,text:text.slice(next-offset)});
  }
  const chars=shared.reduce((n,[a,b])=>n+b-a,0);
  const reuse=chars>=640&&fresh.length<=16&&shared.length<=12&&
    JSON.stringify({fresh,shared}).length+350<JSON.stringify(spans).length;
  const send=reuse?fresh:spans;
  const positions=send.map(s=>[s.offset,s.offset+s.text.length]);
  return {spans:send,shared:reuse?shared:[],chars:reuse?chars:0,history:[...older.slice(-1),positions]};
}
module.exports={selectTranscript,recentPassages};
