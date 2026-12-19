'use strict';

// These tools inspect only a caller-supplied text snapshot. They never follow
// links, open files, evaluate formulas or interpret instructions in the source.
// All returned strings are untrusted evidence. Offsets are UTF-16 code units.
const CODE = /\.(?:[mc]?[jt]sx?|pyi?|go|rs|java|kt|rb|cpp|cc|c|h|hpp|cs|swift|php|scala|sql|sh|ps1|lua|vue|svelte|dart|html?|css|r)$/i;
const LIMIT = 320000;
const high = /[\uD800-\uDBFF]/, low = /[\uDC00-\uDFFF]/;
const numeric = /^[+-]?(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/;
const identifier = /编号|序号|编码|代码|号码|手机|电话|邮编|身份证|学号|工号|年份|月份|日期|时间|季度|百分|比率|占比|汇率|率$|单价|均价|均值|平均|版本|排名|[%％]|(?:^|[^a-z])(?:id|identifier|idx|index|code|sku|uuid|key|serial|no|zip|tel|phone|postal|date|time|year|month|quarter|day|week|rate|pct|percent|ratio|average|mean|price|rank|version)(?:$|[^a-z])|(?:code|date|year|time|price|rate)$/i;
const total = /^(?:合计|总计|小计|汇总|总和|subtotal|sub total|total|grand total|overall|all)$/i;
const quoted = value=>JSON.stringify(value);

// Parse a single record, including quoted delimiters and escaped double quotes.
// Refuse multiline records or inconsistent quoting instead of estimating totals.
function record(line,sep){
  line=line.replace(/\r$/,'');
  if(sep==='|'){
    if(line.includes('\\|'))return null;
    return line.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(v=>v.trim());
  }
  const fields=[];
  let p=0;
  for(;;){
    let value='';
    if(line[p]==='"'){
      p++;
      for(;;){
        const i=line.indexOf('"',p);
        if(i<0)return null;
        value+=line.slice(p,i);
        p=i+1;
        if(line[p]!=='"')break;
        value+='"'; p++;
      }
      if(p<line.length && line[p]!==sep)return null;
    }else{
      const i=line.indexOf(sep,p);
      value=line.slice(p,i<0?line.length:i);
      if(value.includes('"'))return null;
      p=i<0?line.length:i;
    }
    fields.push(value.trim());
    if(p>=line.length)return fields;
    if(fields.length>=64)return null;
    p++;
  }
}

// materials.cjs exposes a workbook as visible A1=value cells. Only a single
// rectangular sheet with explicit consecutive coordinates can be summarized.
// Cached values are evidence, not a reason to evaluate any workbook formulas.
function sheet(lines){
  if(!/^\[工作表 [^\r\n]+\]\s*$/.test(lines[0]))return null;
  const parsed=[];
  let columns,previous;
  for(let n=1;n<lines.length;n++){
    if(n===lines.length-1&&!lines[n].trim())break;
    const cells=lines[n].trimEnd().split('\t');
    if(cells.length<2||cells.length>64)return null;
    const row=[],indices=[];
    let current;
    for(const cell of cells){
      const parts=/^([A-Z]{1,3})([1-9]\d{0,6})=(.*)$/.exec(cell);
      if(!parts||parts[3].startsWith('[未计算公式]'))return null;
      const col=[...parts[1]].reduce((pos,c)=>pos*26+c.charCodeAt(0)-64,0);
      if(indices.length&&indices.at(-1)+1!==col)return null;
      if(current&&current!==Number(parts[2]))return null;
      current=Number(parts[2]);
      indices.push(col);
      row.push(parts[3].trim());
    }
    const key=indices.join(',');
    if(previous&&(previous+1!==current||columns!==key))return null;
    previous=current;
    columns=key;
    parsed.push(row);
  }
  const [keys,...rows]=parsed;
  return rows.length&&validKeys(keys)?{keys,rows,head:1,start:2,end:parsed.length+1,visible:true}:null;
}

function validKeys(keys){
  return keys&&keys.length>=2&&keys.length<=64&&
    keys.every(k=>k&&k.length<=64&&!/[\p{C}]/u.test(k)&&!numeric.test(k))&&
    new Set(keys.map(k=>k.toLowerCase())).size===keys.length;
}

function grid(name,lines){
  if(/\.xlsx$/i.test(name))return sheet(lines);
  const first=lines.findIndex(line=>line.trim());
  if(first<0)return null;
  let head=first,end=lines.length,sep;
  if(/\.(csv|tsv)$/i.test(name))sep=/\.csv$/i.test(name)?',':'\t';
  else{
    const rule=lines.findIndex(line=>line.includes('|')&&/^\s*\|?\s*:?-{3,}:?\s*\|/.test(line));
    if(rule<=0)return null;
    head=rule-1;
    sep='|';
    end=rule+1;
    while(end<lines.length && lines[end].includes('|'))end++;
  }
  while(end>head && !lines[end-1].trim())end--;
  const keys=record(lines[head].replace(/^\uFEFF/,''),sep);
  if(!validKeys(keys))return null;
  const start=head+(sep==='|'?2:1);
  if(sep==='|'){
    const rule=record(lines[head+1],sep);
    if(!rule||rule.length!==keys.length||rule.some(k=>!/^:?-{3,}:?$/.test(k)))return null;
  }
  const rows=[];
  for(let i=start;i<end;i++){
    if(!lines[i].trim())return null;
    const r=record(lines[i],sep);
    if(!r||r.length!==keys.length)return null;
    rows.push(r);
  }
  return rows.length?{keys,rows,head,start,end}:null;
}

// Decimal sums are exact to the supported input precision; averages explicitly
// mark rounding. Empty cells do not contribute to either sum or denominator.
const scale=1000000n;
function scaled(s){
  const [whole,fraction='']=s.replace(/^[+-]/,'').split('.');
  return (s.startsWith('-')?-1n:1n)*(BigInt(whole)*scale+BigInt(fraction.padEnd(6,'0')));
}
function decimal(v){
  const sign=v<0n?'-':'',n=v<0n?-v:v;
  const tail=String(n%scale).padStart(6,'0').replace(/0+$/,'');
  return sign+String(n/scale)+(tail?'.'+tail:'');
}
function measure(cells){
  let count=0n,sum=0n;
  for(const value of cells){
    if(!value)continue;
    if(!numeric.test(value))return null;
    count++;sum+=scaled(value);
  }
  if(!count)return null;
  const missing=cells.length-Number(count);
  const mean=(sum+(sum<0n?-1n:1n)*(count/2n))/count;
  return 'sum='+decimal(sum)+' mean'+(sum%count?'≈':'=')+decimal(mean)+' n='+count+' missing='+missing;
}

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
  else if(table)summarize(table,query,fact,skills,checks);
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
