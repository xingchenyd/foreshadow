'use strict';
// Extractive retrieval for documents, including option lists. No corpus statistics shared across calls.
const stop = new Set(('a an the and or but if for of in to with as on at from into by after before about how when where why what which who whom whose that this these those it its do does did is are was were be been being has have had will would should could can may might not he she they him her his hers their them you your i we our me my us there here than then all most one following according novel book story character name').split(' '));
function stem(w) {
  w = w.toLowerCase();
  if (w.length<=4||!w.endsWith('s')) return w;
  if (w.length>5&&w.endsWith('ies')) return w.slice(0,-3)+'y';
  if (!'sui'.includes(w.at(-2))) return w.slice(0,-1);
  return w;
}
// Overlapping Han bigrams keep quoted passages searchable without a tokenizer.
function* tokenBatches(s,visit,quantum){
  let left=quantum;
  const pattern=/([\p{Script=Han}]+)|[[\p{L}\p{N}]--\p{Script=Han}]+/gv;
  let m;
  while((m=pattern.exec(s))){
    if(!m[1]){
      if(visit(m.index,m[0])===false)return;
      if(--left===0){left=quantum;yield;}
      continue;
    }
    let pos=m.index, prev='';
    for(const ch of m[0]){
      if(prev&&visit(pos-prev.length,prev+ch)===false)return;
      pos+=ch.length;prev=ch;
      if(--left===0){left=quantum;yield;}
    }
  }
}
function visitTokens(s,visit){
  tokenBatches(s,visit,Infinity).next();
}
function terms(s) {
  const keys = new Map();
  visitTokens(s,(_,word)=>{
    if (stop.has(word.toLowerCase()) || (word.length === 1 && !/\d/.test(word))) return;
    const key = stem(word);
    if(keys.size>=96)return false;
    keys.set(key,Math.max(keys.get(key)||0, /^[\p{Lu}\d]/u.test(word)?1.35:1));
  });
  return keys;
}
// A single bounded, session-scoped posting index. Keep only token offsets,
// lengths and numeric fingerprints. Always compare the actual word at lookup,
// including on collisions. Never use fingerprints for content identity.
function bucket(key) {
  let h=2166136261;
  for(let i=0;i<key.length;i++)h=Math.imul(h^key.charCodeAt(i),16777619);
  return h>>>0;
}
// The ordinary and incremental paths share one cursor. A pause inside a
// run of Han characters keeps the preceding character and original offset.
function* startIndex(context,quantum=2048){
  const offsets=[],lengths=[],next=[],heads=new Uint32Array(65536);
  yield* tokenBatches(context,(pos,word)=>{
    const slot=bucket(stem(word))&65535;
    next.push(heads[slot]);heads[slot]=offsets.length+1;
    offsets.push(pos);lengths.push(word.length);
  },quantum);
  return {offsets:Uint32Array.from(offsets),lengths:Uint32Array.from(lengths),next:Uint32Array.from(next),heads};
}
function buildIndex(context){return startIndex(context,Infinity).next().value;}
// In structured prose, a short window can lose the premise or the last
// sentence of an otherwise relevant paragraph. Rank intact paragraphs when
// their boundaries are clear. Reuse the same term hits as the window path.
function paragraphRanges(text,query,offsets,hits,budget,facets){
  if(!hits.length||budget<900||!text.includes('\n'))return;
  const blocks=[];
  let start=0;
  const add=end=>{
    let lo=start,hi=end;
    while(lo<hi&&/\s/.test(text[lo]))lo++;
    while(hi>lo&&/\s/.test(text[hi-1]))hi--;
    if(hi<=lo)return;
    const length=hi-lo;
    blocks.push({lo,hi,length,tf:new Map(),pairs:new Set(),index:blocks.length,
      heading:length<=92&&!/[.!?。！？]/.test(text[hi-1])});
  };
  for(const gap of text.matchAll(/\r?\n[ \t]*\r?\n/g)){
    add(gap.index);
    if(blocks.length>1800)return;
    start=gap.index+gap[0].length;
  }
  add(text.length);
  // Word paragraphs can be separated by a single newline. Allow them
  // only for Han prose with long lines and few existing blank breaks.
  // Keep offsets in the unmodified input, including both bytes of CRLF.
  if(blocks.length<8 && [...query.keys()].some(k=>/\p{Script=Han}/u.test(k))){
    const sample=text.slice(0,4096);
    if(!/[\t|]/.test(sample)&&(sample.match(/\p{Script=Han}/gu)?.length||0)>=sample.length/4){
      blocks.length=0;
      start=0;
      for(const gap of text.matchAll(/\r?\n/g)){
        add(gap.index);
        if(blocks.length>1800||blocks.length*86>text.length)return;
        start=gap.index+gap[0].length;
      }
      add(text.length);
    }
  }
  // Avoid wrapping code, short lists, tables and sparse line breaks.
  if(blocks.length<8||blocks.length>1800||blocks.length*86>text.length)return;
  const df=new Map();
  let i=0,previous='',last=-100;
  for(const [at,key] of hits){
    const position=offsets[at];
    while(i<blocks.length&&position>=blocks[i].hi)i++;
    const p=blocks[i];
    if(!p||position<p.lo)continue;
    if(!p.tf.has(key))df.set(key,(df.get(key)||0)+1);
    p.tf.set(key,(p.tf.get(key)||0)+1);
    if(last>=p.lo&&position-last<=24)p.pairs.add(previous+' '+key);
    last=position;previous=key;
  }
  if(!df.size)return;
  const mean=Math.max(140,Math.min(900,text.length/blocks.length));
  const weights=[];
  for(const [key,w] of query){
    const n=df.get(key);
    if(n)weights.push([key,w*Math.log(1+(blocks.length-n+.5)/(n+.5))**1.2]);
  }
  for(const p of blocks){
    let sum=0,word='';
    for(const [key,w] of weights){
      const f=p.tf.get(key);
      if(f)sum+=w*(p.pairs.has(word+' '+key)?1.5:1)*f*2.2/(f+1.2*(.32+.68*p.length/mean));
      word=key;
    }
    p.base=sum*(1+.12*Math.min(5,p.tf.size));
  }
  let heading=0;
  for(const p of blocks){
    const j=p.index;
    const near=Math.max(blocks[j-1]?.base||0,blocks[j+1]?.base||0);
    if(p.heading)heading=p.base;
    // An informative heading lends weight to its body, with rapid decay.
    const weight=p.base+(p.heading?0:.75*heading)+.21*near;
    p.score=weight*(p.heading ? .22 : 1)/(1+p.length/mean)**.25;
    heading*=.66;
  }
  const order=facets&&diversify(blocks,weights,facets);
  if(facets&&!order)return;
  const ordered=order||blocks.filter(p=>p.score>0).sort((a,b)=>b.score-a.score||a.lo-b.lo);
  // When the strongest body itself is too long, retain a window around
  // the match rather than filling the prompt with weaker short paragraphs.
  if(!ordered.length||ordered[0].length>budget)return;
  const chosen=new Set(),content=new Set();
  let left=budget;
  function take(p){
    if(!p||chosen.has(p)||p.length>left||chosen.size>=15)return false;
    const body=text.slice(p.lo,p.hi);
    if(content.has(body))return false;
    content.add(body);
    chosen.add(p);
    left-=p.length+2;
    return true;
  }
  for(const p of ordered){
    if(left<50||chosen.size>=15)break;
    if(take(p)&&blocks[p.index-1]?.heading)take(blocks[p.index-1]);
  }
  if(![...chosen].some(p=>p.tf.size))return;
  const ranges=[];
  for(const p of blocks){
    if(!chosen.has(p))continue;
    const before=blocks[p.index-1];
    if(chosen.has(before)&&left+2>=p.lo-before.hi){
      left-=p.lo-before.hi-2;
      ranges.at(-1)[1]=p.hi;
    }else ranges.push([p.lo,p.hi]);
  }
  return ranges;
}

function matches(context,keys,index) {
  const offsets = index?.offsets||[], hits = [];
  if(index){
    // Visit each requested bucket once. Common terms can have many matches.
    for(const slot of new Set([...keys.keys()].map(key=>bucket(key)&65535))){
      for(let p=index.heads[slot];p;p=index.next[p-1]){
        const i=p-1,pos=offsets[i];
        const key=stem(context.slice(pos,pos+index.lengths[i]));
        if(keys.has(key))hits.push([i,key]);
      }
    }
    hits.sort((a,b)=>a[0]-b[0]);
  }else{
    visitTokens(context,(pos,word)=>{
      const key=stem(word), i=offsets.length;
      offsets.push(pos);
      if (keys.has(key)) hits.push([i,key]);
    });
  }
  return {offsets,hits};
}

// Several concrete questions can be embedded in one checklist. Give each
// item a chance to point to a distinct paragraph. The normal selector takes
// over when the evidence is concentrated in a single place.
function diversify(blocks,weights,{subject,facets}){
  const words=new Map(weights),targets=new Map();
  for(const [i,group] of [subject,...facets].entries()){
    let winner,high=0;
    for(const b of blocks){
      if(!b.base||b.heading||b.length>1800)continue;
      let total=0,matched=0,prev='';
      for(const term of group.keys()){
        if(b.tf.has(term)){
          total+=words.get(term)*(b.pairs.has(prev+' '+term)?1.7:1);
          matched++;
        }
        prev=term;
      }
      if(matched<2)continue;
      const score=total*(1+.1*Math.min(matched,5))/Math.sqrt(group.size)/(1+b.length/850)**.5;
      if(score>high){winner=b;high=score;}
    }
    if(winner)targets.set(winner,(targets.get(winner)||0)+high*(i?1:1.6));
  }
  if(targets.size<2)return;
  return blocks.filter(b=>b.score>0).sort((a,b)=>(targets.get(b)||0)-(targets.get(a)||0)||b.score-a.score||a.lo-b.lo);
}
function listed(text,query,limit,index){
  if(text.length<=12000||limit<3200||!query.includes('\n'))return;
  // Accept a list without a preamble, including full-width punctuation.
  // Exclude decimal amounts, dates, lone dashes and answer alternatives.
  const marker=/\r?\n[ \t]*(?:[-•*][ \t]+|[1-9](?:[.．](?!\d)|[)）、])|[一二三四五六七八九]、|[（(][1-9一二三四五六七八九][）)])[ \t]*/;
  const [head,...items]=('\n'+query).split(marker,10);
  if(items.length<2||items.length>8)return;
  const group=s=>new Map([...terms(s)].slice(0,32));
  const subject=group(head.split(/(?:Question|问题)\s*[：:]/i).at(-1));
  const facets=items.map(group);
  if(facets.filter(g=>g.size>=3).length<2)return;
  const keys=new Map(subject);
  for(const row of facets)for(const [term,w]of row)if(!keys.has(term))keys.set(term,w);
  const {offsets,hits}=matches(text,keys,index);
  return paragraphRanges(text,keys,offsets,hits,limit,{subject,facets});
}
function ranked(context,input,options,limit,index) {
  const introductions=options.length?undefined:require('./linked-passages.cjs').linkedPassages(context,input,limit,terms);
  if(!introductions)return windows(context,input,options,limit,index);
  const free=limit-introductions.reduce((n,[a,b])=>n+b-a+2,0);
  if(free>=650&&context.length>12000){
    const remaining=terms(input);
    for(const [lo,hi] of introductions){
      visitTokens(context.slice(lo,hi),(_,word)=>{
        remaining.delete(stem(word));
        if(!remaining.size)return false;
      });
    }
    const more=windows(context,input,options,free,index,remaining.size?remaining:undefined);
    introductions.push(...more.ranges);
  }
  // A deep hit can straddle the edge of an introduction. Keep both the
  // overlap and the unseen part without duplicating their bytes.
  const ranges=[];
  for(const [start,end] of introductions.sort((a,b)=>a[0]-b[0])){
    const last=ranges.at(-1);
    if(last&&start<=last[1])last[1]=Math.max(end,last[1]);
    else ranges.push([start,end]);
  }
  return {ranges,linked:true};
}

function windows(context,input,options,limit,index,question=terms(input)) {
  const stride=66;
  const choices = options.map(terms);
  const keys = new Set([question,...choices].flatMap(g=>[...g.keys()]));
  const {offsets,hits}=matches(context,keys,index);
  const freq=new Map();
  if(!choices.length){
    const ranges=paragraphRanges(context,question,offsets,hits,limit);
    if(ranges)return {ranges,paragraphs:true};
  }
  const bins = [];
  for (let start=0, left=0; start<offsets.length; start+=stride) {
    const end = Math.min(start+2*stride,offsets.length);
    while (left<hits.length && hits[left][0]<start) left++;
    const tf = new Map(), pairs = new Set();
    for (let j=left;j<hits.length && hits[j][0]<end;j++) {
      const [pos,key] = hits[j];
      if (!tf.has(key)) freq.set(key,(freq.get(key)||0)+1);
      tf.set(key,(tf.get(key)||0)+1);
      if (j>left && pos-hits[j-1][0] <= 3) pairs.add(hits[j-1][1]+' '+key);
    }
    if (tf.size) bins.push({start,end,tf,pairs});
    if (end===offsets.length) break;
  }
  if (!bins.length) return {ranges:[]};
  const N = Math.max(1,Math.ceil(offsets.length/stride)-1);
  const idf = new Map([...freq].map(([k,v])=>[k,Math.log(1+(N-v+0.5)/(v+0.5))**0.8]));
  // BM25 with bounded phrase boosts. Score options independently, not by position.
  function score(b,group) {
    let sum=0, last='', matched=0;
    for(const [k,w] of group) {
      const count=b.tf.get(k)||0;
      if(count) {
        matched++;
        const proximity=b.pairs.has(last+' '+k)?1.5:1;
        sum += w*idf.get(k)*proximity*count*2.2/(count+1.2*(0.25+0.75*(b.end-b.start)/(2*stride)));
      }
      last=k;
    }
    return sum*(0.7+0.3*matched/Math.max(1,group.size))/Math.sqrt(Math.max(1,group.size));
  }
  let maxQ=0;
  for (const b of bins) {
    b.q=score(b,question);
    b.o=choices.map(g=>score(b,g));
    maxQ=Math.max(maxQ,b.q);
  }
  const covered=choices.map(()=>0), slices=[], seen=new Set();
  let remaining=limit;
  while(remaining>=450 && slices.length<18) {
    let best, high=0;
    for(const b of bins) {
      if (b.skip) continue;
      const o=Math.max(0,...b.o.map((v,i)=>v/(1+0.23*covered[i])));
      const rank=b.q+o*(maxQ ? 0.12+0.63*b.q/maxQ : 1);
      if(rank>high){high=rank;best=b;}
    }
    if(!best) break;
    best.skip=true;
    const a=offsets[best.start], z=offsets[best.end]??context.length;
    const fingerprint=context.slice(a,z).toLowerCase().replace(/\s+/g,' ');
    if(seen.has(fingerprint))continue;
    const mid=Math.floor((a+z)/2);
    const width=Math.min(remaining,Math.round(950+470*best.q/(maxQ||1)));
    let lo=Math.max(0,mid-Math.floor(width/2)), hi=Math.min(context.length,lo+width);
    for (const [l,r] of slices) {
      if(l<=mid && mid<r){lo=hi;break;}
      if(r<=mid)lo=Math.max(lo,r);
      if(l>mid)hi=Math.min(hi,l);
    }
    if(hi-lo<430 || lo>a+50 || hi<z-50) continue;
    // Trim inside the allocated span to preserve original sentence boundaries.
    if(lo>0) {
      const left=context.slice(lo,Math.min(a,lo+135));
      const p=left.search(/[.!?]\s|\n/), space=left.search(/\s/);
      if(p>=0 || space>=0)lo+=(p>=0?p:space)+1;
    }
    if(hi<context.length) {
      const right=context.slice(Math.max(z,hi-135),hi);
      let p=Math.max(...['.','!','?','\n'].map(ch=>right.lastIndexOf(ch)));
      if(p<0)p=right.lastIndexOf(' ');
      if(p>=0)hi-=right.length-p-1;
    }
    seen.add(fingerprint);
    slices.push([lo,hi]);
    remaining-=hi-lo+2;
    best.o.forEach((v,i)=>{if(v>0)covered[i]++;});
    for(const b of bins)if(offsets[b.start]>=lo && (offsets[b.end]??context.length)<=hi)b.skip=true;
  }
  return {ranges:slices.sort((a,b)=>a[0]-b[0])};
}

const WHOLE=/全文|全篇|逐[字行条页段项句]|无遗漏|原样|所有(?:行|条目|章节|段落)|完整(?:翻译|保留|审查|校对)|\b(?:verbatim|unabridged|entire (?:text|document|file)|every (?:line|row|page|paragraph|clause)|translate all|full text|line[- ]by[- ]line)\b/i;
const needsCoverage=q=>WHOLE.test(q);
function slice(text,a,b){
  if(/[\uDC00-\uDFFF]/.test(text[a]))a++;
  if(/[\uD800-\uDBFF]/.test(text[b-1]))b--;
  return {offset:a,text:text.slice(a,Math.max(a,b))};
}
// Pure function shared with the DSH integration. Never truncate a full-coverage
// request into an apparently complete answer. Callers must arrange a read path.
function selectEvidence({text,query='',name='',budget=4800},index){
  if(typeof text!=='string'||typeof query!=='string'||typeof name!=='string')throw TypeError('Expected text');
  const limit=Number.isFinite(budget)?Math.max(0,Math.min(48000,Math.floor(budget))):0;
  const result=(spans,reason,full=false)=>({spans,reason,full,text:spans.map(x=>x.text).join('\n\n')});
  if(!text.length||!limit)return result([],'empty');
  if(text.length<=limit)return result([{offset:0,text}],'complete',true);
  if(needsCoverage(query))return result([],'coverage');
  if(text.length>400000)return result([],'oversize');
  // Long free text is indexed in overlapping windows. Consume a bounded part
  // of the query so that pasted preambles cannot dominate a question at its end.
  const prompt=query.slice(-4096);
  const options=prompt.split(/\n\s*[A-H][.)、]\s*/);
  const question=options.shift().split(/(?:Question|问题)\s*[：:]/i).at(-1);
  const group=listed(text,prompt,limit,index);
  if(group)return {...result(group.map(([l,r])=>slice(text,l,r)),'relevant'),facets:true,paragraphs:true};
  const {ranges,paragraphs,linked}=ranked(text,question,options.slice(0,8),limit,index);
  if(!ranges.length)return result([slice(text,0,limit)],'opening');
  const selected=result(ranges.map(([l,r])=>slice(text,l,r)),'relevant');
  if(paragraphs)selected.paragraphs=true;
  if(linked)selected.linked=true;
  return selected;
}

// Input-equivalent estimates for planning only. Never present a character
// estimate as measured usage or assume that past history produced a KV hit.
function estimate(text){
  const nonAscii=(text.match(/[^\x00-\x7F]/g)||[]).length;
  return Math.ceil((text.length-nonAscii)/3.7+nonAscii*.85);
}
function policyFor({text,query='',budget,ratio,prior=false,kind='document',previewBudget=12000}){
  const units=estimate(text), fits=text.length<=budget;
  const coverage=needsCoverage(query);
  const stable=Number.isFinite(ratio)&&ratio>=0&&ratio<=1;
  // Leave room for offsets, labels and re-reads. Do not spend more on
  // retrieval than on the existing preview just because the document is long.
  const span=Math.min(budget,Math.max(280,Math.floor(previewBudget*.52)),
    Math.max(1500,Math.ceil(text.length*.08)));
  // Estimate one turn for unique lookups, three when a source is already in
  // use or the task explicitly requests comparison across multiple sections.
  const turns=prior||/compare|across|reconcile|follow.up|对照|对比|比较|多个|分别|追问/i.test(query)?3:1;
  const selected=Math.ceil(units*Math.min(1,span/Math.max(1,text.length)));
  const cache=stable?ratio:1;
  const fullCost=Math.ceil(units*(1+(turns-1)*cache));
  const excerptCost=Math.ceil((selected+110)*(turns+turns*(turns-1)*cache/2));
  const preferFull=coverage||kind!=='document'||text.length<=4500||fullCost<=excerptCost;
  const mode=coverage&&!fits?'coverage':fits&&preferFull?'full':kind==='document'?'ranked':'structured';
  return {mode,limit:mode==='full'?text.length:span,turns,fullCost,excerptCost,cacheRatio:stable?ratio:null};
}
function credits(usage){
  const {input,cached,output}=usage||{};
  if(![input,cached,output].every(n=>Number.isSafeInteger(n)&&n>=0)||input<cached)return null;
  return ((input-cached)*200+cached*10+output*1000)/1e6;
}
module.exports={terms,matches,startIndex,buildIndex,selectEvidence,policyFor,needsCoverage,credits,estimate};
