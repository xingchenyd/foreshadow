'use strict';
// The same strict reader backs projected evidence and explicit table calls.
// Rows always come from the supplied text. No formula or link is evaluated.
const numeric = /^[+-]?(?:0|[1-9]\d{0,11})(?:\.\d{1,18})?$/;
const identifier = /编号|序号|编码|代码|号码|手机|电话|邮编|身份证|学号|工号|年份|月份|日期|时间|季度|百分|比率|占比|汇率|率$|单价|均价|均值|平均|版本|排名|[%％]|(?:^|[^a-z])(?:id|identifier|idx|index|code|sku|uuid|key|serial|no|zip|tel|phone|postal|date|time|year|month|quarter|day|week|rate|pct|percent|ratio|average|mean|price|rank|version)(?:$|[^a-z])|(?:code|date|year|time|price|rate)$/i;
const total = /^(?:合计|总计|小计|汇总|总和|subtotal|sub total|total|grand total|overall|all)$/i;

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
const digits=18,scale=10n**BigInt(digits);
function scaled(s){
  const [whole,fraction='']=s.replace(/^[+-]/,'').split('.');
  return (s.startsWith('-')?-1n:1n)*(BigInt(whole)*scale+BigInt(fraction.padEnd(digits,'0')));
}
function decimal(v){
  const sign=v<0n?'-':'',n=v<0n?-v:v;
  const tail=String(n%scale).padStart(digits,'0').replace(/0+$/,'');
  return sign+String(n/scale)+(tail?'.'+tail:'');
}
function resolution(cells,extra=0){
  let precision=6;
  for(const cell of cells){
    const dot=cell.indexOf('.');
    if(dot>=0)precision=Math.max(precision,cell.length-dot-1+extra);
  }
  return 10n**BigInt(Math.max(0,digits-precision));
}
function divide(sum,count,unit){
  const denominator=count*unit;
  return (sum+(sum<0n?-1n:1n)*(denominator/2n))/denominator*unit;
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
  const mean=divide(sum,count,resolution(cells));
  return 'sum='+decimal(sum)+' mean'+(sum!==mean*count?'≈':'=')+decimal(mean)+' n='+count+' missing='+missing;
}

module.exports={grid,scaled,decimal,numeric,identifier,total,measure,scale,resolution,divide};
