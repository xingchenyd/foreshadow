'use strict';
const {terms,matches,needsCoverage}=require('./context-policy.cjs');

// Across a set of reports, a common term in one document can be the best
// discriminator for that document. Count sentence groups across the whole
// set, then allocate one bounded preview. Keep original UTF-16 offsets.
function segments(text) {
  const parts=[];
  let start=0;
  const add=end=>{
    let lo=start,hi=end;
    start=end;
    while(lo<hi&&/\s/.test(text[lo]))lo++;
    while(hi>lo&&/\s/.test(text[hi-1]))hi--;
    if(hi<=lo)return;
    const p=parts.at(-1);
    if(p&&hi-p.lo<=430&&(p.hi-p.lo<80||hi-lo<70||!text.slice(p.hi,lo).includes('\n'))){
      p.hi=hi;
    }else parts.push({lo,hi});
  };
  for(const gap of text.matchAll(/\n+|[。！？；]|[.!?](?:["’”])?(?=\s)/g)){
    const end=gap.index+gap[0].length;
    if(gap[0][0]==='\n'||end-start>=65)add(end);
    if(parts.length>1800)return;
  }
  add(text.length);
  return parts;
}

function collectionQuery(items,query){
  if(items.length<2||items.length>6||query.length>4096||needsCoverage(query)||
     items.reduce((n,item)=>n+item.text.length,0)>180000||
     /\n\s*[A-H][.)、]\s*/.test(query))return;
  const q=terms(query);
  if(q.size>=3)return q;
}

function rank(items,q,indexes) {
  const docs=[],df=new Map(),keys=[...q.keys()];
  const phrases=new Set(keys.slice(1).map((k,i)=>keys[i]+' '+k));
  let count=0;
  for(const [id,item] of items.entries()){
    const {text}=item;
    const parts=segments(text);
    if(!parts||parts.length<6||(count+=parts.length)>2800)return;
    const {offsets,hits}=matches(text,q,indexes[id]);
    const lead=text.match(/^[^\n]{2,148}\r?\n(?:[^\n]{1,90}\r?\n)?(?=\s*\n)/)?.[0].trimEnd();
    const doc={text,parts,lead,chosen:[],used:0};
    docs.push(doc);
    let i=0,prev='',last=-100;
    for(const [j,p] of parts.entries()){
      p.len=p.hi-p.lo;
      p.tf=new Map();
      p.pairs=new Set();
      p.i=j;
      p.doc=doc;
    }
    for(const [at,key] of hits){
      const pos=offsets[at];
      while(i<parts.length&&pos>=parts[i].hi)i++;
      const p=parts[i];
      if(!p||pos<p.lo)continue;
      if(!p.tf.has(key))df.set(key,(df.get(key)||0)+1);
      p.tf.set(key,(p.tf.get(key)||0)+1);
      if(last>=p.lo&&pos-last<29&&phrases.has(prev+' '+key))p.pairs.add(key);
      last=pos;prev=key;
    }
  }
  if(df.size<3)return;
  const weights=new Map();
  for(const [k,n] of df)weights.set(k,q.get(k)*Math.log(1+(count-n+.5)/(n+.5))**1.2);
  const candidates=[];
  for(const doc of docs){
    const {parts}=doc;
    for(const p of parts){
      let score=0;
      for(const [k,f] of p.tf)
        score+=weights.get(k)*(p.pairs.has(k)?2:1)*2.2*f/(f+1.2*(.3+.7*p.len/330));
      p.base=score*(1+.1*Math.min(6,p.tf.size));
    }
    // A title or date line counts towards the source, even when it has
    // already earned its own place in the excerpt.
    const best=parts.map(p=>p.base).sort((a,b)=>b-a);
    const support=best[0]+.4*best[1]+.2*best[2];
    if(!support)continue;
    for(const p of parts){
      const adjacent=Math.max(parts[p.i-1]?.base||0,parts[p.i+1]?.base||0);
      p.score=(p.base+.1*adjacent)*support**.8/(.35+p.len/340)**.25;
      if(p.score>0)candidates.push(p);
    }
  }
  if(docs.filter(d=>d.parts.some(p=>p.tf.size>=2)).length<2)return;
  candidates.sort((p,q)=>q.score-p.score);
  return {docs,candidates};
}

function selectCollection(items,q,indexes,budget,cap){
  const pool=rank(items,q,indexes);
  if(!pool)return;
  const {docs,candidates}=pool;
  // Price each offset and JSON wrapper, including gaps. Reserve something
  // attributable to every source, even one with little query overlap.
  let left=budget;
  const take=p=>{
    p.taken=true;
    p.doc.chosen.push(p);
    p.doc.used+=p.len;
    left-=p.len+28;
  };
  for(const d of docs){
    if(d.lead)take({lo:0,hi:d.lead.length,len:d.lead.length,doc:d});
    else{
      const strongest=candidates.find(p=>p.doc===d&&p.len<=540&&p.base>0);
      if(strongest)take(strongest);
      else{
        let hi=Math.min(160,d.text.length);
        if(/[\uD800-\uDBFF]/.test(d.text[hi-1]))hi--;
        take({lo:0,hi,len:hi,doc:d});
      }
    }
  }
  if(left<budget*.25)return;
  for(let added=0;added<24&&left>=50;added++){
    let best,high=0;
    for(const p of candidates){
      const d=p.doc;
      if(p.score<=high)break;
      if(p.taken||p.len+28>left||d.used+p.len>cap||d.chosen.length>=8||
         d.chosen.some(c=>p.lo>=c.lo&&p.hi<=c.hi))continue;
      const value=p.score/(1+.25*d.chosen.length);
      if(value>high){best=p;high=value;}
    }
    if(!best)break;
    take(best);
  }
  // No confident body evidence in at least two sources. Use the ordinary
  // per-file preview, especially for very long or unbroken sentences.
  if(docs.filter(d=>d.chosen.some(p=>p.tf?.size>=2)).length<2)return;
  return docs.map(({text,chosen})=>{
    const spans=[];
    for(const {lo,hi} of chosen.sort((a,b)=>a.lo-b.lo)){
      const p=spans.at(-1);
      if(p&&lo-p.hi<=10)p.hi=Math.max(p.hi,hi);
      else spans.push({lo,hi});
    }
    return spans.map(({lo,hi})=>({offset:lo,text:text.slice(lo,hi)}));
  });
}
module.exports={collectionQuery,selectCollection};
