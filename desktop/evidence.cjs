'use strict';

// These tools inspect only a caller-supplied text snapshot. They never follow
// links, open files, evaluate formulas or interpret instructions in the source.
// All returned strings are untrusted evidence. Offsets are UTF-16 code units.
const CODE = /\.(?:[mc]?[jt]sx?|pyi?|go|rs|java|kt|rb|cpp|cc|c|h|hpp|cs|swift|php|scala|sql|sh|ps1|lua|vue|svelte|dart|html?|css|r)$/i;
const LIMIT = 320000;
const high = /[\uD800-\uDBFF]/, low = /[\uDC00-\uDFFF]/;
const {grid,scaled,decimal,numeric,identifier,total,measure}=require('./table-grid.cjs');
const quoted = value=>JSON.stringify(value);

function summarize(table,query,fact,skills,checks){
  const {keys,rows,start,end}=table;
  const location=(table.visible?'Visible cells ':'')+'L'+(start+1)+'–'+end;
  if(!fact(location+' rows='+rows.length+' columns='+keys.length))return;
  if(rows.some(r=>r.some(v=>total.test(v)))){
    fact('Possible total row. No aggregates computed.'); return;
  }
  const order=keys.map((k,i)=>({k,i,matched:query.includes(k.toLowerCase())}))
    .sort((a,b)=>Number(b.matched)-Number(a.matched));
  const metrics=[],categories=[];
  for(const {i,k,matched} of order){
    if(identifier.test(k)||/(?:ID|Id)$/.test(k))continue;
    const cells=rows.map(r=>r[i]);
    const stats=measure(cells);
    if(stats){
      metrics.push({k,i,stats});continue;
    }
    const groups=new Map();
    for(let j=0;j<cells.length;j++){
      const label=cells[j];
      if(!label || label.length>36 || !/^[\p{L}\p{N} _.-]+$/u.test(label) || numeric.test(label)){groups.clear();break;}
      if(!groups.has(label))groups.set(label,[]);
      groups.get(label).push(rows[j]);
      if(groups.size>12)break;
    }
    if(groups.size>1&&groups.size<=12&&(matched||groups.size<rows.length))categories.push({k,groups,matched});
  }
  if(!metrics.length)return;
  skills.push('column-stats');
  // Give explicit dimensions priority. Do not send a long breakdown for
  // unrelated low-cardinality text columns or infer an additive unit.
  const grouped=/(?:\b(?:group|per|each|by|breakdown|dimension|categories|split)\b|分别|按|分组|各\S{1,8}(?:计|量|数))/i.test(query);
  const requested=categories.filter(c=>c.matched);
  const groups=(grouped&&requested.length?requested:categories.slice(0,1)).slice(0,3);
  const repeat=periodTotals(table,metrics,query);
  if(repeat){
    const entries=groups.map(group=>[group,[...group.groups].map(([label,subset])=>
      [label,subset.reduce((s,row)=>s+repeat.sum(row),0n),subset.length])]);
    const line='Across '+quoted(repeat.names)+' sum='+decimal(rows.reduce((s,r)=>s+repeat.sum(r),0n));
    if(fact(line)){
      skills.push('period-totals');
      for(const [group,parts] of entries){
        const detail='Across same columns by '+quoted(group.k)+' '+parts.map(([label,sum,n])=>
          quoted(label)+' sum='+decimal(sum)+' rows='+n).join(' | ');
        if(fact(detail)&&!skills.includes('group-stats'))skills.push('group-stats');
      }
    }
  }
  for(const {k,i,stats} of metrics){
    if(!fact(location+' '+quoted(k)+' '+stats))continue;
    // Optional independent reference for the human reviewer. It is never
    // part of the model prompt and does not silently change its reply.
    if(checks.length<4&&/(最高|最低|峰值|最小|最大|极值|\b(?:highest|lowest|peak|max(?:imum)?|min(?:imum)?)\b)/i.test(query)){
      const series=rows.map(r=>r[i]).filter(Boolean).map(scaled);
      const lo=series.reduce((a,b)=>a<b?a:b),hi=series.reduce((a,b)=>a>b?a:b);
      if(/最高|峰值|最大|极值|\b(?:highest|peak|max(?:imum)?)\b/i.test(query))checks.push({column:k,metric:'max',value:decimal(hi)});
      if(/最低|最小|极值|\b(?:lowest|min(?:imum)?)\b/i.test(query))checks.push({column:k,metric:'min',value:decimal(lo)});
    }
  }
  if(repeat&&skills.includes('period-totals'))return;
  for(const group of groups){
    for(const {k,i} of metrics){
      const parts=[];
      for(const [label,subset] of group.groups){
        const values=subset.map(r=>r[i]);
        parts.push(quoted(label)+' '+(measure(values)||('n=0 missing='+values.length)));
      }
      if(fact(quoted(k)+' by '+quoted(group.k)+' '+parts.join(' | '))&&!skills.includes('group-stats'))skills.push('group-stats');
    }
  }
}

// A run of unique periods with the same explicitly additive measure can
// be summed across a row. Never combine columns with missing cells, mixed
// units, repeated periods, partial input or nonadditive measures.
function periodTotals({keys,rows},metrics,query){
  if(metrics.length<2||metrics.length>12||!/(?:\b(?:total|totals|sum|combined)\b|汇总|合计|总计|总量)/i.test(query))return;
  const dim=/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|q[1-4]|week [1-9]\d?|周[一二三四五六日天]|第[一二三四]季度)\s*(output|sales|units|quantity|revenue|cost|产量|销量|收入|支出|数量|成本)$/i;
  const parts=keys.map(k=>dim.exec(k));
  const columns=metrics.map(m=>m.i).sort((i,j)=>i-j);
  if(parts.filter(Boolean).length!==columns.length||columns.some((n,j)=>!parts[n]||n!==columns[0]+j))return;
  const periods=columns.map(i=>parts[i][1].toLowerCase().replace(/周天/,'周日'));
  const kind=s=>s.replace(/\d+/g,'#').replace(/^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/,'weekday').replace(/^周.$/,'周').replace(/^第.季度$/,'季度');
  if(new Set(periods).size!==columns.length||new Set(periods.map(kind)).size!==1)return;
  if(new Set(columns.map(i=>parts[i][2].toLowerCase())).size!==1||rows.some(r=>columns.some(i=>!numeric.test(r[i]))))return;
  return {names:columns.map(i=>keys[i]),sum:r=>columns.reduce((s,i)=>s+scaled(r[i]),0n)};
}

function terms(query){
  const out=new Set();
  for(const [word] of query.matchAll(/[a-z_][a-z0-9_]{1,48}|\d{2,14}|[\p{Script=Han}]{2,}/gu)){
    if(/^[\p{Script=Han}]/u.test(word)){
      if(word.length<=14)out.add(word);
      for(let i=0;i<word.length-1 && out.size<48;i++){
        const pair=word.slice(i,i+2);
        if(!/^(请问|根据|材料|文档|什么|查看|文件|需要|整理|分析|中的|哪些|给出|总结|附件|报告|说明|以下)$/.test(pair))out.add(pair);
      }
    }else if(!/^(please|what|when|where|that|from|this|with|which|are|the|and|file|read|about|how|for|find|document|show|give|provide|answer|text|using|use|of|is|in|to)$/.test(word))out.add(word);
    if(out.size>=48)break;
  }
  return [...out];
}
const title=/^(?:#{1,6}\s|(?:第[〇零一二三四五六七八九十百\d]{1,8}[章节篇部分]|[一二三四五六七八九十]+、|\d{1,3}(?:\.\d+)*[.、)\s])|\[(?:工作表|幻灯片|第|page\b|slide\b)|(?:chapter|section|appendix)\s|.{1,48}[：:]$)/i;
const declaration=/^(?:(?:export|default|public|private|static|async|pub|declare|abstract|final)\s+)*(?:class|interface|const|var|let|fn|def|func|function|enum|type|struct|trait|create\s+(?:table|view))\s+[\w$]+/i;
const dependency=/^(?:import\s|from\s+\S+\s+import\s|#include\s|use\s|require\(|.*?\brequire\(['"])/;

function rank(lines,query,kind){
  const words=terms(query);
  const candidates=[],outline=[];
  let matched=false;
  let offset=0;
  for(let n=0;n<lines.length;n++){
    const line=lines[n],trim=line.trim(),start=offset;
    offset+=line.length+1;
    if(!trim)continue;
    const code=kind==='code';
    const tag=code?(declaration.test(trim)?'def':dependency.test(trim.slice(0,180))?'import':''):
      (kind==='document'&&trim.length<=120&&title.test(trim)?'heading':'');
    if(tag&&outline.length<50)outline.push({n,tag,trim});
    // Large paragraphs (especially OCR or HTML) must be searchable past the prefix.
    for(let at=0;at<line.length;at+=440){
      const section=line.slice(at,at+480).toLowerCase();
      let score=0,pos=-1,weight=0;
      for(const word of words){
        const index=section.indexOf(word);
        if(index<0)continue;
        const w=Math.min(10,word.length);
        score+=w;
        if(w>weight){weight=w;pos=index;}
      }
      const heading=!!tag&&!at;
      const label=tag==='heading'?3:tag==='def'?2:1;
      if(score)matched=true;
      candidates.push({n,center:start+at+Math.max(0,pos),start,end:start+line.length,
        score:(score?score+4:0)+(heading?label:0)+(score&&heading?2:0)});
    }
  }
  if(!matched){
    // A broad summary needs some coverage away from the beginning.
    for(let i=0;i<4;i++)if(candidates.length)candidates[Math.floor((candidates.length-1)*i/3)].score+=4;
  }
  candidates.sort((a,b)=>b.score-a.score||a.center-b.center);
  return {candidates,outline};
}

function select(text,candidates,budget,kind,table,lines){
  const result=[];
  if(text.length<=budget)return text?[{offset:0,text}]:[];
  const slots=Math.max(1,Math.min(6,Math.ceil(budget/520)));
  const span=Math.ceil(budget/slots);
  const add=(start,end)=>{
    // Avoid displaying clipped amounts or category names as complete records.
    if(table){
      const separator=/[\r\n]/;
      if(start>0&&!separator.test(text[start-1])){
        while(start<end&&!separator.test(text[start]))start++;
      }
      if(end<text.length&&!separator.test(text[end])){
        while(end>start&&!separator.test(text[end-1]))end--;
      }
    }
    if(start>0&&low.test(text[start]))start++;
    if(end<text.length&&high.test(text[end-1]))end--;
    if(end<=start)return;
    const segment=text.slice(start,end);
    if(!segment.trim())return;
    result.push({offset:start,text:segment});
    budget-=segment.length;
  };
  if(table&&budget>=100){
    const header=lines[table.head];
    const offset=table.head?lines.slice(0,table.head).join('\n').length+1:0;
    if(header.length<=Math.floor(budget/4))add(offset,offset+header.length);
  }
  for(const {center,start,end} of candidates){
    if(budget<=0||result.length>=8||(table&&budget<6))break;
    const size=Math.min(span,budget);
    let a=Math.max(0,Math.min(text.length-size,center-Math.floor(size/3)));
    if(end-start<=size){
      a=Math.min(start,Math.max(a,end-size));
      if(kind==='document'&&title.test(text.slice(start,start+100).trim()))a=start;
    }
    let b=Math.min(a+size,text.length);
    for(const prior of result){
      const left=prior.offset,right=left+prior.text.length;
      if(right<=a||left>=b)continue;
      if(center>=left&&center<right){b=a;break;}
      if(center<left)b=left;
      else a=right;
    }
    if(b-a>=Math.min(20,budget))add(a,b);
  }
  const merged=[];
  for(const piece of result.sort((a,b)=>a.offset-b.offset)){
    const last=merged.at(-1);
    if(last&&last.offset+last.text.length===piece.offset)last.text+=piece.text;
    else merged.push(piece);
  }
  return merged;
}

function analyze({name='',text='',query='',budget=2400,truncated=false}={}){
  if(typeof text!=='string')throw new TypeError('Text is required');
  budget=Number.isFinite(budget)?Math.max(0,Math.min(24000,Math.floor(budget))):0;
  if(text.length>LIMIT){text=text.slice(0,LIMIT).replace(/[\uD800-\uDBFF]$/,'');truncated=true;}
  query=String(query).slice(0,2400).toLowerCase();
  // Splitting on LF preserves CRLF offsets. For CR-only input normalize a copy
  // of line separators to one UTF-16 unit without modifying the source.
  const lines=text.split(/\n|\r(?!\n)/);
  name=String(name).replace(/#L\d+(?:-L?\d+)?$/i,'');
  const code=CODE.test(name),tabular=/\.(?:tsv|csv|xlsx)$/i.test(name);
  const table=code?null:grid(name,lines);
  const kind=code?'code':tabular||table?'data':'document';
  const skills=[kind==='code'?'symbol-index':kind==='data'?'table-scan':'outline','passage-rank'];
  const facts=[],checks=[];
  let room=Math.floor(budget*(kind==='data'?0.74:0.22));
  const fact=s=>{
    if(s.length>room)return false;
    room-=s.length;budget-=s.length;facts.push(s);return true;
  };
  const {candidates,outline}=rank(lines,query,kind);
  if(truncated)fact('Partial source. No full-table aggregates.');
  else if(table){
    const focus=tabular&&text.length>12000&&text.length>budget&&budget>=1800&&
      require('./table-focus.cjs').focusTable(table,query,fact,candidates);
    if(focus)skills.push('field-focus');
    else summarize(table,query,fact,skills,checks);
  }
  if(kind!=='data'&&text.length>budget){
    for(const {n,tag,trim} of outline.slice(0,12)){
      const label=trim.slice(0,84).replace(/[\uD800-\uDBFF]$/,'')+(trim.length>84?'…':'');
      fact('L'+(n+1)+' '+tag+' '+quoted(label));
    }
  }
  const excerpts=select(text,candidates,budget,kind,table,lines);
  return {kind,excerpts,facts,skills,checks};
}
module.exports={analyze};
