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
  let score=0,offset=0,delta=0;
  for(let at=0;at<text.length;at+=Math.max(120,Math.floor(limit*.72))){
    const window=text.slice(at,at+limit).toLowerCase();
    let weight=0;
    for(const key of words)if(window.includes(key))weight+=key.length>=4?3:1;
    if(at<budget-limit)delta=Math.max(delta,weight);
    if(weight>score){score=weight;offset=at;}
  }
  if(score<2||offset<budget-limit||score<=delta)return null;
  if(/[\uDC00-\uDFFF]/.test(text[offset]))offset++;
  return {offset,text:text.slice(offset,offset+limit).replace(/[\uD800-\uDBFF]$/,'')};
}
module.exports={focusWindow};
