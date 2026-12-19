'use strict';

// Follow one explicit reference to another heading in the same document.
// No generated keywords, traversal into other files or cross-turn graph.
function sections(text){
  const groups=new Map();
  const add=(key,name,m,ordinal)=>{
    let rows=groups.get(key);
    if(!rows)groups.set(key,rows=[]);
    if(rows.length<65)rows.push({name:name.trim(),start:m.index,at:m.index+m[0].length,ordinal});
  };
  for(const m of text.matchAll(/^ {0,3}(#{1,4})[ \t]{1,4}([^\r\n]{2,120})\r?\n/gm))add(m[1],m[2],m);
  for(const m of text.matchAll(/^(\p{L}{1,24})[ \t]{0,3}([1-9]\d{0,2})[.:：]?[ \t]{0,4}\r?\n([^\r\n]{2,120})\r?\n/gmu)){
    const key=m[1];
    if(groups.has(key)||m[2]==='1'&&m.index<256)add(key,m[3],m,Number(m[2]));
  }
  for(const rows of groups.values()){
    if(rows.length<4||rows.length>64||rows[0].start>=256||
       rows.some((r,i)=>!r.name||(r.ordinal&&r.ordinal!==i+1)))continue;
    for(const [i,r] of rows.entries()){
      r.end=rows[i+1]?.start??text.length;
      while(r.end>r.at&&/\s/.test(text[r.end-1]))r.end--;
    }
    if(rows.filter(r=>r.end-r.at>=80).length>=rows.length*.8)return rows;
  }
}

function normalize(s){return ' '+s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';}
function mentions(body,title){
  if(title.length<5)return false;
  return body.includes(/\p{Script=Han}/u.test(title)?title.trim():title);
}

function linkedPassages(text,question,budget,terms){
  if(budget<1300||question.length>2048||text.includes('~~~')||text.includes('\x60\x60\x60'))return;
  if(!/^(?: {0,3}#{1,4}[ \t]|\p{L}{1,24}[ \t]{0,3}1[.:：]?[ \t]{0,4}\r?$)/mu.test(text.slice(0,300)))return;
  const docs=sections(text);
  if(!docs)return;
  const q=normalize(question);
  const seen=new Map();
  for(const d of docs){
    d.title=normalize(d.name);
    d.base=normalize(d.name.replace(/\s*[(（][^()（）]{1,60}[)）]$/u,''));
    for(const key of new Set([d.base,d.title]))seen.set(key,1+(seen.get(key)||0));
  }
  function link(body,d){
    if(seen.get(d.title)===1&&mentions(body,d.title))return 1;
    if(d.base!==d.title&&seen.get(d.base)===1&&d.base.length>=7&&mentions(body,d.base))return .75;
    return 0;
  }
  for(const d of docs)d.direct=link(q,d)>0;
  const named=docs.filter(d=>d.direct);
  if(!named.length)return;
  const lookup=terms(question),df=new Map(),headings=new Map();
  for(const d of docs){
    d.body=normalize(text.slice(d.at,Math.min(d.end,d.at+1500)));
    d.names=terms(d.name);
    d.content=terms(d.body);
    for(const k of d.names.keys())headings.set(k,(headings.get(k)||0)+1);
    for(const k of d.content.keys())if(lookup.has(k))df.set(k,(df.get(k)||0)+1);
  }
  function score(words,freq){
    let n=0;
    for(const k of words.keys()){
      if(lookup.has(k))n+=lookup.get(k)*Math.log(1+(docs.length+.5)/(.5+freq.get(k)));
    }
    return n;
  }
  for(const d of docs){
    d.value=(d.direct?7:0)+score(d.names,headings)/(1+d.names.size)**.4+score(d.content,df);
    d.follow=0;
  }
  let supported=named.length>=2;
  for(const d of docs){
    if(!d.value)continue;
    const references=docs.filter(b=>b!==d&&link(d.body,b));
    if(d.direct&&references.length)supported=true;
    const share=d.value/(1+Math.max(0,references.length-1)*.3);
    for(const b of references)b.follow=Math.max(b.follow,share*link(d.body,b));
  }
  if(!supported)return;
  // Long articles also need room for passages well beyond the introduction.
  const width=Math.floor(budget*(text.length>12000 ? .62 : .90));
  const cap=Math.min(1200,Math.floor(width*.54));
  const ranges=[];
  let left=width;
  for(const d of docs.sort((a,b)=>b.value+b.follow-a.value-a.follow||a.start-b.start)){
    if(left<100||!(d.value+d.follow)||ranges.length>=8)break;
    const n=Math.min(d.end-d.start,left,cap);
    if(n<Math.max(100,d.at-d.start+45,.45*Math.min(cap,d.end-d.at)))continue;
    ranges.push([d.start,d.start+n]);
    left-=n+14;
  }
  if(ranges.length>=2)return ranges;
}
module.exports={linkedPassages};
