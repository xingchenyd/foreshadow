'use strict';

const {grid,numeric,identifier,total,scaled,decimal,scale,resolution,divide}=require('./table-grid.cjs');
const actions=['rows','count','distinct','sum','mean','min','max','median'];
const operators=['eq','ne','contains','lt','le','gt','ge'];
const label={type:'string',minLength:1,maxLength:64};
const spec={
  name:'query_table',type:'function',
  description:'Inspect a complete rectangular CSV, TSV or visible single-sheet XLSX by attachment id for this turn. Data only. Headers ignore case. Trim spaces. AND filters: eq/ne/contains on exact text, lt/le/gt/ge on decimals. Rows can project select columns and sort by a numeric orderBy. For other actions set column (optional for count), optionally groupBy one column. Ignore blank metric cells. Distinct counts unique texts. Groups sorted by result descending.',
  inputSchema:{type:'object',additionalProperties:false,required:['id','action'],properties:{
    id:{type:'string',pattern:'^M[1-6]$'},action:{type:'string',enum:actions},column:label,groupBy:label,
    where:{type:'array',maxItems:6,items:{type:'object',additionalProperties:false,required:['column','op','value'],
      properties:{column:label,op:{type:'string',enum:operators},value:{type:'string',maxLength:160}}}},
    select:{type:'array',minItems:1,maxItems:12,items:label},orderBy:label,descending:{type:'boolean'},
    offset:{type:'integer',minimum:0,maximum:20000},limit:{type:'integer',minimum:1,maximum:40}
  }}
};

class TableError extends Error {}
function check(test,msg='Check table arguments.'){if(!test)throw new TableError(msg);}
function failure(error){
  return error instanceof TableError?error.message:'Table unavailable for this turn. Use the original attachment reader if available.';
}
function validObject(o,keys) {
  return o&&typeof o==='object'&&!Array.isArray(o)&&
    Object.keys(o).every(k=>keys.includes(k));
}
const fieldError='Use a single existing column header exactly as shown.';
const numberError='Use plain decimals only, up to 12 integer and 18 fractional digits. Blanks are omitted.';
function asNumber(s){
  check(numeric.test(s),numberError);
  return scaled(s);
}
function run(table,request){
  const {keys,rows,start,visible}=table;
  check(validObject(request,Object.keys(spec.inputSchema.properties)));
  const {id,action,column,groupBy,where=[],select,orderBy,descending,offset=0,limit=20}=request;
  check(actions.includes(action)&&Number.isSafeInteger(limit)&&limit>0&&limit<=40&&
    Number.isSafeInteger(offset)&&offset>=0&&offset<=20000);
  check(Array.isArray(where)&&where.length<=6);
  const find=header=>{
    check(typeof header==='string'&&header.length>0&&header.length<=64,fieldError);
    const i=keys.findIndex(k=>k.toLowerCase()===header.toLowerCase());
    check(i!==-1,fieldError);
    return i;
  };
  const filters=where.map(clause=>{
    check(validObject(clause,['column','op','value']));
    const {column,op,value}=clause;
    check(operators.includes(op)&&typeof value==='string'&&value.length<=160&&value.isWellFormed());
    const i=find(column);
    if(op==='eq')return r=>r[i]===value;
    if(op==='ne')return r=>r[i]!==value;
    if(op==='contains'){
      check(value.length>0);
      return r=>r[i].includes(value);
    }
    const v=asNumber(value);
    return r=>{
      if(!r[i])return false;
      const n=asNumber(r[i]);
      return op==='lt'?n<v:op==='le'?n<=v:op==='gt'?n>v:n>=v;
    };
  });
  const indices=[];
  for(let i=0;i<rows.length;i++)if(filters.every(fn=>fn(rows[i])))indices.push(i);
  const result={id,action,...(visible?{source:'visible cells'}:{}),matched:indices.length};
  // Never cut a value or a row in half. Move a cursor through whole records.
  const page=(items,render)=>{
    result.total=items.length;
    result.offset=offset;
    result.data=[];
    let left=3000-JSON.stringify(result).length-32;
    for(let i=offset;i<Math.min(offset+limit,items.length);i++){
      const part=render(items[i]);
      left-=JSON.stringify(part).length+1;
      if(left<0){
        check(result.data.length,'Select fewer columns or use read_material for large cells.');
        break;
      }
      result.data.push(part);
    }
    if(offset+result.data.length<result.total)result.next=offset+result.data.length;
    return JSON.stringify(result);
  };
  if(action==='rows'){
    check(groupBy===undefined&&column===undefined,'Use select for rows.');
    check(select===undefined||Array.isArray(select)&&select.length>0&&select.length<=12);
    check(descending===undefined||orderBy!==undefined&&typeof descending==='boolean');
    const fields=select?select.map(find):keys.map((_,i)=>i);
    check(new Set(fields).size===fields.length);
    if(orderBy!==undefined){
      const i=find(orderBy);
      const values=rows.map(()=>null);
      for(const n of indices)if(rows[n][i])values[n]=asNumber(rows[n][i]);
      indices.sort((a,b)=>values[a]===values[b]?0:values[a]===null?1:values[b]===null?-1:
        (values[a]<values[b]?-1:1)*(descending?-1:1));
    }
    result.fields=['source line',...fields.map(i=>keys[i])];
    check(JSON.stringify(result.fields).length<1600,'Select fewer columns.');
    return page(indices,n=>[start+n+1,...fields.map(i=>rows[n][i])]);
  }
  check(select===undefined&&orderBy===undefined&&descending===undefined,'Only rows accepts select and orderBy.');
  const group=groupBy===undefined?-1:find(groupBy);
  const col=column===undefined&&action==='count'?-1:find(column);
  if(col>=0)result.column=keys[col];
  if(!['count','distinct'].includes(action)){
    check(!table.totals,'Possible total row. Use rows to check the source.');
    if(action==='sum'||action==='mean')check(!identifier.test(keys[col])&&!/(?:ID|Id)$/.test(keys[col]),
      'No sum or mean for a possible identifier, date, rate or unit price.');
  }
  if(group>=0)result.groupBy=keys[group];
  const groups=new Map();
  if(group<0)groups.set(null,[]);
  for(const n of indices){
    const key=group<0?null:rows[n][group];
    if(!groups.has(key))groups.set(key,[]);
    check(groups.size<=512,'More than 512 groups. Filter first.');
    groups.get(key).push(n);
  }
  const unit=action==='mean'||action==='median'?
    resolution(indices.map(i=>rows[i][col]),action==='median'?1:0):1n;
  let rounded=false;
  const summary=[...groups].map(([key,ids])=>{
    const cells=col<0?[]:ids.map(i=>rows[i][col]).filter(Boolean);
    const nonempty=col<0?ids.length:cells.length;
    let value=null,denominator=1n;
    if(action==='count')value=BigInt(nonempty)*scale;
    else if(action==='distinct')value=BigInt(new Set(cells).size)*scale;
    else if(cells.length){
      const ns=cells.map(asNumber);
      if(action==='min'||action==='max')value=ns.reduce((x,y)=>(action==='min'?x<y:x>y)?x:y);
      else{
        if(action==='median'){
          ns.sort((x,y)=>x===y?0:x<y?-1:1);
          const mid=ns.length>>1;
          value=ns[mid]+ns[(ns.length-1)>>1];denominator=2n;
        }else{
          value=ns.reduce((x,y)=>x+y,0n);
          if(action==='mean')denominator=BigInt(nonempty);
        }
      }
    }
    const display=value===null?null:divide(value,denominator,unit);
    if(value!==null&&value!==display*denominator)rounded=true;
    return {key,value,denominator,display,nonempty,count:ids.length};
  });
  // Compare unrounded ratios, even when the displayed values coincide.
  summary.sort((x,y)=>{
    if(x.value===null||y.value===null)return x.value===y.value?0:x.value===null?1:-1;
    const delta=x.value*y.denominator-y.value*x.denominator;
    return delta>0n?-1:delta<0n?1:0;
  });
  if(rounded)result.rounding='nearest '+decimal(unit);
  result.fields=[...(group>=0?['group']:[]),'result','nonempty','rows'];
  return page(summary,s=>[...(group>=0?[s.key]:[]),s.display===null?null:decimal(s.display),s.nonempty,s.count]);
}

// One capability per turn. Defer parsing until the model asks, then reuse
// only this exact in-memory attachment. Never resolve a path or a formula.
function tableAccess(attachments,texts,consume){
  const files=attachments.filter(a=>a.id&&!a.truncated&&!a.ocr&&a.chars<=320000&&/\.(?:csv|tsv|xlsx)$/i.test(a.name));
  if(!files.length)return;
  const parsed=new Map();
  return function queryTable(request){
    const id=request?.id,attachment=files.find(a=>a.id===id);
    check(attachment,'Use the id of a complete CSV, TSV or XLSX attachment shared this turn.');
    consume();
    if(!parsed.has(id)){
      const text=texts.get(id);
      const data=grid(attachment.name,text.split(/\n|\r(?!\n)/));
      if(data&&data.rows.length<=20000){
        data.totals=data.rows.some(r=>r.some(v=>total.test(v)));
        parsed.set(id,data);
      }else parsed.set(id,null);
    }
    const table=parsed.get(id);
    check(table,'Need one rectangular table with a header and at most 20,000 rows. Try read_material instead.');
    return run(table,request);
  };
}
module.exports={tableAccess,spec,failure};
