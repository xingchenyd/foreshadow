'use strict';

// A large, complete grid gets a few field summaries and intact source
// records. No generated filter expression and no claim that a selected
// column, cell or comparison is what the user meant.
const {numeric,scaled,decimal,total,identifier,measure}=require('./table-grid.cjs');
const intent=/\b(count|unique|distinct|different|many|frequency|frequent|common|most|least|any|largest|smallest|highest|lowest|more|less|above|below|greater|fewer|exceed\w*|over|under|top|bottom|first|last|minimum|maximum|maximums|max|min|which|average|mean)\b|几[条个种]|多少|计数|去重|有没有|是否|各有|哪些|哪种|最[高低大小多少常]|峰值|极值|超过|大于|小于|少于|不低于|低于|以上|以下|前\s*\d|平均/iu;
const high=/\b(?:highest|largest|most|top|greater|maximum|max)\b|最[高大多]|峰值|前\s*\d/i;
const low=/\b(?:lowest|smallest|least|bottom|minimum|min)\b|最[低小少]/i;
const han=/\p{Script=Han}/u;
const quoted=s=>JSON.stringify(s);
const normalize=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const stem=s=>s.length>4?s.replace(/ies$/,'y').replace(/(?<!s)s$/,''):s;

function requests(query){
  if(!intent.test(query)||/\b(sum|totals?|subtotal|breakdown|group by|each|per)\b|总和|合计|汇总|分组|按.+统计/i.test(query))return;
  const q=' '+normalize(query)+' ';
  const words=new Set(q.trim().split(' ').map(stem));
  const names=text=>{
    const name=normalize(text);
    return !!name&&(han.test(name)?name.length>=2&&q.includes(name):q.includes(' '+name+' '));
  };
  const relevance=name=>{
    const parts=normalize(name).split(' ').filter(w=>w.length>=2);
    let score=names(name)?32:0;
    for(const part of parts)if(words.has(stem(part)))score+=Math.min(part.length,12);
    return score;
  };
  const cutoffs=[];
  if(/\b(?:above|below|more|less|higher|lower|fewer|greater|over|under|exceed\w*)\b|超过|高于|大于|不低于|小于|少于|低于|以上|以下|[<>≥≤]/i.test(query)){
    for(const [literal] of query.matchAll(/(?<![\d.,%+\-/^])[-+]?\d+(?:\.\d+)?(?![\d%％,+\-/]|\.\d)/g)){
      if(numeric.test(literal)&&!cutoffs.includes(literal))cutoffs.push(literal);
      if(cutoffs.length===2)break;
    }
  }
  return {names,relevance,cutoffs,hi:high.test(query),lo:low.test(query)};
}

function describe({rows,keys,start},column,indices,q,pick){
  const cells=indices.map(i=>rows[i][column]);
  const name=keys[column];
  const counts=new Map();
  let numbers=true,count=0;
  for(const cell of cells){
    if(!cell)continue;
    count++;
    if(!numeric.test(cell))numbers=false;
    counts.set(cell,(counts.get(cell)||0)+1);
  }
  let line=quoted(name)+' nonempty='+count+' distinct texts='+counts.size;
  if(!count)return line;
  if(numbers){
    const values=[];
    for(let i=0;i<cells.length;i++)if(cells[i])values.push({value:scaled(cells[i]),row:indices[i]});
    const min=values.reduce((a,b)=>b.value<a.value?b:a);
    const max=values.reduce((a,b)=>b.value>a.value?b:a);
    const at=v=>decimal(v.value)+' (first at L'+(start+1+v.row)+')';
    line+=' min='+at(min)+' max='+at(max);
    if(q.hi)pick(max.row);
    if(q.lo)pick(min.row);
    if(!identifier.test(name)&&!/(?:ID|Id)$/.test(name)){
      const stats=measure(cells);
      if(stats)line+=' '+stats.split(' ')[1];
    }
    for(const number of q.cutoffs){
      const boundary=scaled(number);
      let before=0,at=0;
      for(const {value} of values){
        if(value<boundary)before++;
        else if(value===boundary)at++;
      }
      line+=' | vs '+number+' counts(lt,eq,gt)=['+before+','+at+','+(count-before-at)+']';
    }
  }
  if(counts.size<=12||!numbers&&counts.size<count){
    const top=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,6);
    if(top.every(([v])=>v.length<=40&&!/[\p{C}]/u.test(v))){
      line+=(counts.size<=6?' counts ':' first 6 by count ')+top.map(([value,n])=>quoted(value)+'×'+n).join(', ');
    }
  }
  return line;
}

function focusTable(table,query,fact,candidates){
  const q=requests(query);
  if(!q||table.rows.length<40||table.rows.length>20000||table.rows.some(r=>r.some(v=>total.test(v))))return false;
  const {keys,rows,start,end}=table;
  const order=keys.map((name,i)=>({i,score:q.relevance(name)})).sort((a,b)=>b.score-a.score);
  // A mentioned cell may select the rows, even when the header is absent.
  // Retain the exact spelling and avoid inferring predicates from substrings.
  let named;
  for(const {i} of order){
    for(const row of rows){
      const v=row[i];
      if(v.length<2||v.length>56||numeric.test(v)||/^(?:true|false|yes|no|of|in|to|is|as|at|do|it|on|are|or|and|the|all|none|null|unknown)$/i.test(v)||!q.names(v)||!/\p{L}/u.test(v))continue;
      if(!named||v.length>named.value.length)named={i,value:v};
    }
  }
  if(!order[0].score&&!named)return false;
  const lines=new Set();
  const pick=row=>{if(lines.size<5)lines.add(start+row);};
  if(!fact((table.visible?'Visible cells ':'')+'L'+(start+1)+'–'+end+' rows='+rows.length+' columns='+keys.length+
    '. Each count is independent. Fields trimmed.'))return false;
  const add=(entry,ids,prefix='')=>{
    const preferred=[];
    const ok=fact(prefix+describe(table,entry.i,ids,q,i=>preferred.push(i)));
    if(ok&&entry.score)for(const i of preferred)pick(i);
    return ok;
  };
  const all=rows.map((_,i)=>i);
  if(named){
    const ids=all.filter(i=>rows[i][named.i]===named.value);
    const prefix='For '+quoted(keys[named.i])+'='+quoted(named.value)+' ('+ids.length+' rows) ';
    if(fact(prefix.trim())){
      if(ids.length<=5)ids.forEach(pick);
      else{
        for(const field of order.filter(x=>x.score>0&&x.i!==named.i).slice(0,2))add(field,ids,prefix);
      }
    }
  }
  for(const field of order.slice(0,8))add(field,all);
  if(lines.size){
    const rank=new Map([...lines].map((n,i)=>[n,500-i]));
    for(const c of candidates)if(rank.has(c.n))c.score+=rank.get(c.n);
    candidates.sort((a,b)=>b.score-a.score||a.center-b.center);
  }
  return true;
}
module.exports={focusTable};
