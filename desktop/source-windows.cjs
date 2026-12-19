'use strict';
// Rank only a source the user explicitly attached or named. Preserve original
// offsets, indentation and line endings, even for adjacent windows.
const noise=new Set(('with that have this what which from would should will where then only about there does other '+
  'when class function import issue code file name model answer please data return true false none self test '+
  'error type example text lines line problem using current change expected actual code python method after before').split(' '));
const id=/[a-z_][a-z_0-9]{2,79}/gi;
const decl=/^\s*(?:(?:export|default|public|private|static|async|pub|abstract|declare)\s+)*(?:class|interface|def|function|fn|func|let|const|type|struct|trait|enum)\s+([$\w]+)/;
const normalize=word=>word.toLowerCase().replace(/^_+|_+$/g,'');
function cues(query,name,compact){
  const words=new Map(),positions=new Set();
  const issue=query.length>16000?query.slice(0,8000)+'\n'+query.slice(-8000):query;
  // On a short reference budget, a repeated directory name should not
  // beat a quoted identifier in the user's problem description.
  const input=compact?issue.replace(/@"[^"\n]+"|@[\w.\/-]+/g,' '):issue;
  const heading=compact&&input.split('\n').find(line=>line.trim().length>=24);
  const start=heading?input.indexOf(heading):-1;
  for(const m of input.matchAll(id)){
    const key=normalize(m[0]);
    if(!key||noise.has(key))continue;
    const left=input[m.index-1],right=input[m.index+m[0].length];
    const marked=/[\x60."']/.test(left||'')||/[\x60(]/.test(right||'');
    const technical=/_|[a-z][A-Z]/.test(m[0]);
    const early=heading&&start<=m.index&&m.index<start+Math.min(180,heading.length);
    const weight=compact?(marked?3:1)*(technical?2:1)*(early?2:1):(marked?2:1)*(technical?1.6:1);
    words.set(key,Math.max(words.get(key)||0,weight));
    if(words.size>=384)break;
  }
  for(const m of issue.matchAll(/([\w.-]+)(?:["'],\s*line\s*|:|#L)(\d{1,6})\b/gi)){
    if(m[1].toLowerCase()===name.toLowerCase())positions.add(Number(m[2])-1);
  }
  return {words,positions};
}

function sourceWindows({name,text,query,budget,compact=false}){
  if(text.length<=budget||text.length>400000||budget<900)return;
  const {words,positions}=cues(query,name,compact);
  if(!words.size&&!positions.size)return;
  const lines=text.split(/\n|\r(?!\n)/);
  if(lines.length>30000)return;
  const df=new Map(),starts=[],matches=[],defs=[];
  let offset=0;
  for(const [n,s] of lines.entries()){
    starts.push(offset);offset+=s.length+1;
    if(!s.trim()||s.length>4000)continue;
    const title=decl.exec(s);
    if(title)defs.push(n);
    const terms=new Set();
    for(const m of s.matchAll(id)){
      const k=normalize(m[0]);
      if(words.has(k))terms.add(k);
    }
    if(!terms.size&&!positions.has(n))continue;
    for(const k of terms)df.set(k,(df.get(k)||0)+1);
    matches.push({n,def:title?normalize(title[1]):'',keys:[...terms]});
  }
  if(!matches.length)return;
  starts.push(text.length);
  for(const m of matches){
    let score=positions.has(m.n)?200:0;
    for(const k of m.keys){
      const specificity=Math.min(7,Math.log(1+lines.length/df.get(k)));
      score+=specificity*words.get(k)*(m.def===k?2.5:1);
    }
    m.score=score;
  }
  // Favor a tight cluster of corroborating evidence over an incidental hit.
  for(const [i,m] of matches.entries()){
    let nearby=0;
    for(let j=Math.max(0,i-6);j<=Math.min(matches.length-1,i+6);j++){
      const distance=Math.abs(matches[j].n-m.n);
      if(distance>0&&distance<=6)nearby+=matches[j].score/(distance+1);
    }
    m.rank=m.score+nearby*.55;
  }
  matches.sort((a,b)=>b.rank-a.rank||a.n-b.n);
  if(matches[0].rank<6)return;
  const selected=[];
  const first=compact ? .35 : .48,other=compact ? .22 : .29;
  let left=budget;
  for(const {n} of matches){
    if(left<300||selected.length>=7)break;
    if(selected.some(r=>n>=r.a&&n<r.b))continue;
    const max=Math.min(left,Math.floor(budget*(selected.length ? other : first)));
    let a=n,b=n+1;
    if(starts[b]-starts[a]>max)continue;
    const prev=selected.reduce((l,r)=>r.b<=n?Math.max(l,r.b):l,0);
    const next=selected.reduce((h,r)=>r.a>n?Math.min(h,r.a):h,lines.length);
    const def=defs.findLast(k=>k<=n&&k>=prev);
    const lead=def!==undefined&&starts[n]-starts[def]<max*.64?def:null;
    if(lead!==null&&starts[b]-starts[lead]<=max)a=lead;
    else while(a>prev&&starts[n]-starts[a-1]<max*.40&&starts[b]-starts[a-1]<=max)a--;
    while(b<next&&starts[b+1]-starts[a]<=max)b++;
    while(a>prev&&starts[b]-starts[a-1]<=max)a--;
    if(starts[b]-starts[a]<80)continue;
    left-=starts[b]-starts[a];
    selected.push({a,b});
  }
  if(!selected.length)return;
  const merged=[];
  for(const r of selected.sort((a,b)=>a.a-b.a)){
    if(merged.at(-1)?.b===r.a)merged.at(-1).b=r.b;
    else merged.push(r);
  }
  const excerpts=merged.map(({a,b})=>({offset:starts[a],line:a+1,text:text.slice(starts[a],starts[b])}));
  return {kind:'code',excerpts,facts:[],checks:[]};
}
module.exports={sourceWindows};
