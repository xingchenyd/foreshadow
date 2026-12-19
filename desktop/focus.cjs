'use strict';
// Use some of the existing excerpt budget to include a relevant region. An
// offset is always supplied. The full text stays available for exact reads.
function focusWindow(text,query,budget){
  if(text.length<budget+400||!query)return null;
  const keys=new Set();
  for(const [token] of query.toLowerCase().slice(0,1500).matchAll(/[a-z_][a-z0-9_-]{3,40}|[\u4e00-\u9fff]{2,}/gu)){
    if(/^[a-z_]/.test(token)){
      if(!/^(please|what|from|this|that|with|have|file|text|document|find|read|about|which|given)$/.test(token))keys.add(token);
    }else{
      for(let i=0;i<token.length-1;i++)if(!/^(请问|根据|内容|分析|材料|附件|说明|包括|文件|报告|总结|查看)$/.test(token.slice(i,i+2)))keys.add(token.slice(i,i+2));
    }
    if(keys.size>=48)break;
  }
  const words=[...keys].slice(0,48);
  if(!words.length)return null;
  const limit=Math.min(1800,Math.floor(budget*0.45));
  const stride=Math.max(120,Math.floor(limit*.72));
  const weights=new Uint16Array(Math.ceil(text.length/stride));
  const lower=text.toLowerCase();
  if(lower.length===text.length) {
    // All terms are ASCII words of at least four characters or Chinese
    // bigrams. Filter by the first pair, then verify the entire term.
    const firstPair=new Uint8Array(8192), chain=new Uint8Array(words.length);
    const next=new Uint32Array(words.length);
    const pair=(s,i)=>(s.charCodeAt(i)*131+s.charCodeAt(i+1))&8191;
    for(let i=0;i<words.length;i++){
      const bucket=pair(words[i],0);
      chain[i]=firstPair[bucket];firstPair[bucket]=i+1;
    }
    for(let pos=0;pos+1<lower.length;pos++){
      for(let n=firstPair[pair(lower,pos)];n;n=chain[n-1]){
        const i=n-1,word=words[i];
        if(pos<next[i]||!lower.startsWith(word,pos))continue;
        const first=Math.max(next[i]/stride,Math.ceil((pos+word.length-limit)/stride));
        const last=Math.floor(pos/stride);
        for(let j=first;j<=last;j++)weights[j]+=word.length>=4?3:1;
        next[i]=(last+1)*stride;
      }
    }
  } else {
    // A lowercase mapping may expand, changing the original offsets.
    for(let i=0;i<weights.length;i++){
      const part=text.slice(i*stride,i*stride+limit).toLowerCase();
      for(const key of words)if(part.includes(key))weights[i]+=key.length>=4?3:1;
    }
  }
  let score=0,offset=0,delta=0;
  for(let i=0;i<weights.length;i++){
    const at=i*stride,weight=weights[i];
    if(at<budget-limit)delta=Math.max(delta,weight);
    if(weight>score){score=weight;offset=at;}
  }
  if(score<2||offset<budget-limit||score<=delta)return null;
  if(/[\uDC00-\uDFFF]/.test(text[offset]))offset++;
  return {offset,text:text.slice(offset,offset+limit).replace(/[\uD800-\uDBFF]$/,'')};
}
module.exports={focusWindow};
