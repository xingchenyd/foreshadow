'use strict';

// Inputs are logical names, UTF-8 text already decoded by the caller, and
// explicit user assertions. No eval, external reads, templates or model calls.
const {names}=require('./delivery.cjs');
const {numeric,scaled}=require('./table-grid.cjs');
const maxRules=16,maxText=2048,maxFile=262144,maxRows=4096;
const word=/^[\p{L}\p{N}_-]{1,60}$/u;
const table=/\.(?:csv|tsv)$/i,json=/\.json$/i;
const types=['number','integer','string','boolean','array','object','null'];

function reference(token){
  const dot=token.lastIndexOf('.');
  return [token.slice(0,dot),token.slice(dot+1)];
}
function syntax(op,args,allowed){
  const [a,b]=args;
  const file=(name,ext)=>{
    if(!ext.test(name))return false;
    if(allowed)return allowed.has(name);
    // Validate logical names even if a caller supplies a serialized rule.
    try{return names([name]).length===1;}catch{return false;}
  };
  const field=(token,ext)=>{
    const [name,key]=reference(token||'');
    return file(name,ext)&&word.test(key);
  };
  switch(op){
    case 'type':return args.length===2&&field(a,json)&&types.includes(b);
    case 'enum':return args.length>=2&&args.length<=17&&(field(a,json)||field(a,table))&&
      args.slice(1).every(s=>word.test(s))&&new Set(args.slice(1)).size===args.length-1;
    case 'rows':return args.length===2&&file(a,table)&&/^(?:0|[1-9]\d{0,3})$/.test(b)&&Number(b)<=maxRows;
    case 'unique':return args.length===1&&field(a,table);
    case 'sum':return args.length===2&&field(a,table)&&field(b,json);
    case 'count':return args.length===2&&file(a,table)&&field(b,json);
    case 'refs':return args.length===2&&field(a,table)&&field(b,table)&&reference(a)[0]!==reference(b)[0];
    case 'quote':return field(a,table)&&(args.length===1||args.length===2&&field(b,table)&&
      reference(a)[0]===reference(b)[0]&&a!==b);
    default:return false;
  }
}
function parseRules(text='',files=[]){
  if(typeof text!=='string'||text.length>maxText)throw Error('验收规则应为不超过 2048 个字符的文本。');
  if(!text.trim())return [];
  const allowed=new Set(names(files)),rows=[],seen=new Set();
  for(const [i,line] of text.split(/\r\n?|\n/).entries()){
    if(!line.trim())continue;
    if(rows.length>=maxRules)throw Error('最多填写 16 条验收规则。');
    const [op,...args]=line.trim().split(/[ \t]+/);
    if(!syntax(op,args,allowed))throw Error('第 '+(i+1)+' 行验收规则无效，请检查操作、交付清单中的文件名和字段。');
    const key=[op,...args].join(' ');
    if(seen.has(key))throw Error('第 '+(i+1)+' 行验收规则重复。');
    seen.add(key);
    rows.push({op,args});
  }
  return rows;
}

// Only fixed diagnostics may enter an execution receipt or a repair. In
// particular, JSON.parse errors can include a snippet of untrusted output.
class Problem extends Error {}
function requireThat(ok,issue='invalid data'){
  if(!ok)throw new Problem(issue);
}
function parseObject(text){
  const data=JSON.parse(text);
  requireThat(data&&typeof data==='object'&&!Array.isArray(data),'expected JSON object');
  // JSON.parse rounds numbers and keeps only the last duplicate key. Scan
  // the validated text once to reject ambiguous keys and retain exact amounts.
  const raw=new Map(),stack=[];
  const tokens=/"(?:\\.|[^"\\])*"|[{}\[\]]/g;
  const colon=/\s*:\s*/y,number=/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  for(const m of text.matchAll(tokens)){
    const t=m[0];
    if(t==='{'||t==='['){
      requireThat(stack.length<32,'unavailable - JSON depth limit');
      stack.push(t==='{'?new Set():null);
    }else if(t==='}'||t===']')stack.pop();
    else{
      colon.lastIndex=m.index+t.length;
      if(!colon.test(text))continue;
      const key=JSON.parse(t),keys=stack.at(-1);
      requireThat(!keys.has(key),'duplicate JSON key');
      keys.add(key);
      if(stack.length===1&&typeof data[key]==='number'){
        number.lastIndex=colon.lastIndex;
        raw.set(key,number.exec(text)[0]);
      }
    }
  }
  return {data,raw};
}

// Materialize the same quoted-cell dialect as delivery.table, including
// multiline fields. A header can identify exactly one column.
function parseTable(input,sep){
  const text=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const records=[];
  let row=[],value='',state='start',cells=0;
  for(let i=0;i<=text.length;i++){
    const c=i===text.length?'\n':text[i];
    if(state==='quoted'){
      if(c!=='"')value+=c;
      else if(text[i+1]==='"'){value+='"';i++;}
      else state='closed';
    }else if(c===sep||c==='\n'){
      if(c==='\n'&&state==='start'&&!row.length)continue;
      requireThat(row.length<128&&++cells<=50000,'unavailable - table size limit');
      row.push(value);
      value='';state='start';
      if(c==='\n'){
        requireThat(records.length<=maxRows,'unavailable - table row limit');
        requireThat(!records.length||row.length===records[0].length,'inconsistent row width');
        records.push(row);row=[];
      }
    }else if(c==='"'&&state==='start')state='quoted';
    else{
      requireThat(c!=='"'&&state!=='closed','invalid quoting');
      value+=c;state='field';
    }
  }
  requireThat(state!=='quoted'&&records.length,'invalid table');
  const [keys,...rows]=records;
  requireThat(keys.every(k=>k&&k===k.trim()&&!/[\p{C}]/u.test(k))&&new Set(keys).size===keys.length,
    'ambiguous header');
  return {keys,rows};
}

function sourceBlocks(input){
  const issue='unavailable - check marked sources';
  requireThat(typeof input==='string'&&input.length<=maxFile,issue);
  const blocks=new Map();
  let id=null,lines=[];
  for(const line of input.replace(/\r\n?/g,'\n').split('\n')){
    if(line.startsWith('<<<SOURCE')){
      const m=/^<<<SOURCE ([^<>\p{C}]{1,160})>>>$/u.exec(line);
      requireThat(!id&&m&&m[1].trim()===m[1]&&!blocks.has(m[1])&&blocks.size<64,issue);
      id=m[1];lines=[];
    }else if(line.startsWith('<<<END SOURCE')){
      const body=lines.join('\n');
      requireThat(line==='<<<END SOURCE>>>'&&id&&body.trim(),issue);
      blocks.set(id,body);id=null;
    }else if(id)lines.push(line);
  }
  requireThat(!id&&blocks.size,issue);
  return blocks;
}
function unique(values){
  return values.every(v=>v&&v===v.trim()&&!/[\p{C}]/u.test(v))&&new Set(values).size===values.length;
}
function decimal(value){
  requireThat(typeof value==='string'&&numeric.test(value),'expected plain decimal');
  return scaled(value);
}

function reader(artifacts,userText){
  const cache=new Map();
  let remaining=1048576,blocks,scan=33554432;
  function read(file){
    if(!cache.has(file)){
      requireThat(artifacts&&Object.hasOwn(artifacts,file)&&typeof artifacts[file]==='string','missing file');
      const text=artifacts[file];
      requireThat(text.length<=maxFile&&(remaining-=text.length)>=0,'unavailable - file size limit');
      try{
        cache.set(file,json.test(file)?parseObject(text):parseTable(text,/\.csv$/i.test(file)?',':'\t'));
      }catch(err){
        cache.set(file,err instanceof Problem?err:new Problem('invalid data'));
      }
    }
    const result=cache.get(file);
    if(result instanceof Problem)throw result;
    return result;
  }
  function column(ref){
    const [file,key]=reference(ref);
    const {keys,rows}=read(file);
    const index=keys.indexOf(key);
    requireThat(index!==-1,'missing column');
    return rows.map(row=>row[index]);
  }
  function property(ref){
    const [file,key]=reference(ref);
    const {data,raw}=read(file);
    requireThat(Object.hasOwn(data,key),'missing JSON key');
    return {value:data[key],raw:raw.get(key)};
  }
  function quotes(a,b){
    blocks??=sourceBlocks(userText);
    const excerpts=column(a),ids=b?column(b):null;
    requireThat(excerpts.length,'no excerpts');
    for(const [i,excerpt] of excerpts.entries()){
      requireThat(excerpt.length<=512&&[...excerpt.replace(/\s/g,'')].length>=4,'invalid excerpt length');
      if(ids)requireThat(blocks.has(ids[i]),'unknown source');
      let matched=false;
      for(const source of ids?[blocks.get(ids[i])]:blocks.values()){
        requireThat((scan-=source.length)>=0,'unavailable - quote scan limit');
        if(source.includes(excerpt)){matched=true;break;}
      }
      requireThat(matched,'excerpt not found in source');
    }
  }
  return function check(op,args){
    const [a,b]=args;
    switch(op){
      case 'type':{
        const {value,raw}=property(a);
        const kind=value===null?'null':Array.isArray(value)?'array':typeof value;
        const valid=b==='integer'?Number.isSafeInteger(value)&&/^-?\d+(?:\.0+)?$/.test(raw):
          b===kind&&(kind!=='number'||Number.isFinite(value));
        return requireThat(valid,'type mismatch');
      }
      case 'enum':{
        const values=json.test(reference(a)[0])?[property(a).value]:column(a);
        const allowed=new Set(args.slice(1));
        return requireThat(values.length&&values.every(v=>allowed.has(v)),'value outside allowed set');
      }
      case 'rows':return requireThat(read(a).rows.length===Number(b),'row count mismatch');
      case 'unique':return requireThat(unique(column(a)),'invalid or duplicate id');
      case 'sum':{
        const cells=column(a);
        const sum=cells.reduce((n,v)=>n+decimal(v),0n);
        return requireThat(sum===decimal(property(b).raw),'total mismatch');
      }
      case 'count':return requireThat(BigInt(read(a).rows.length)*scaled('1')===decimal(property(b).raw),
        'row count mismatch');
      case 'refs':{
        const ids=column(b),refs=column(a);
        requireThat(unique(ids),'invalid or duplicate index id');
        const index=new Set(ids);
        return requireThat(refs.length&&refs.every(v=>index.has(v)),'unresolved reference');
      }
      case 'quote':return quotes(a,b);
      default:throw new Problem('unavailable - invalid rule');
    }
  };
}

function verify(rules,artifacts,userText=''){
  const issues=[];
  const malformed={valid:false,issues:['unavailable - invalid rule set'],passed:0,total:0};
  if(!Array.isArray(rules)||rules.length>maxRules)return malformed;
  if(!rules.length)return {valid:true,issues,passed:0,total:0};
  const check=reader(artifacts,userText);
  for(const [i,rule] of rules.entries()){
    if(!rule||typeof rule.op!=='string'||!Array.isArray(rule.args)||rule.args.length>17||
      !rule.args.every(s=>typeof s==='string'&&s.length<=160))return malformed;
    const {op,args}=rule;
    if(!syntax(op,args))return malformed;
    try{check(op,args);}
    catch(err){issues.push('rule '+(i+1)+' ('+op+') '+(err instanceof Problem?err.message:'unavailable - invalid input'));}
  }
  return {valid:!issues.length,issues,passed:rules.length-issues.length,total:rules.length};
}

function requireSources(text){
  try{sourceBlocks(text);}
  catch{throw Error('逐字引文验收需要完整的来源，请使用单独一行 <<<SOURCE 来源编号>>> 和 <<<END SOURCE>>> 标记正文。');}
}
module.exports={parseRules,verify,requireSources};
