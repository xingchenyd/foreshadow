'use strict';
// Plain response transport. File names are logical labels, never input to fs.
function names(value){
  if(value===undefined||value==='')return [];
  const files=Array.isArray(value)?value:typeof value==='string'?value.split(/[\s,，]+/u).filter(Boolean):null;
  if(!files||files.length>12||files.some(f=>typeof f!=='string'||
    !/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,90}\.(?:json|csv|md|txt|tsv)$/iu.test(f))||
    new Set(files.map(f=>f.toLowerCase())).size!==files.length)
    throw Error('最多列出 12 个不同的文件名，支持 JSON、CSV、TSV、MD 和 TXT，不含路径或空格。');
  return [...files];
}
function contract(value){
  const fields=Object.create(null);
  let cleaned=value;
  if(typeof value==='string'){
    if(value.length>1100)throw Error('交付清单过长。');
    cleaned=value.replace(/([^\s,，()]+)\(([^()]+)\)/gu,(_,name,body)=>{
      const keys=body.split(/[,，]/u).map(k=>k.trim());
      if(!/\.(json|csv|tsv)$/i.test(name)||keys.length>24||new Set(keys).size!==keys.length||
        !keys.every(k=>/^[\p{L}\p{N}_-]{1,60}$/u.test(k)))throw Error('请用英文括号列出不同的字段名，例如 report.csv(id,total)。');
      fields[name]=keys;
      return name;
    });
  }
  const files=names(cleaned);
  if(Object.keys(fields).some(f=>!files.includes(f)))throw Error('请核对字段对应的文件名。');
  return {files,fields};
}
function instruction(files,fields={}){
  return files.length?'\n\nDeliver as plain text in this chat. Return each requested file exactly once, '+
    'starting with its own line <<<FILE filename>>> then the raw file contents on new lines. '+
    'No outer code fences, extra commentary or end markers. Exact names: '+files.join(', ')+'.'+
    Object.entries(fields).map(([name,columns])=>' '+name+(/\.json$/i.test(name)?' required top-level keys: ':' ordered headers: ')+columns.join(', ')+'.').join(''):'';
}
function table(text,sep,keys){
  if(keys){
    const header=text.split(/\r?\n/,1)[0].replace(/^\uFEFF/,'').split(sep);
    if(header.length!==keys.length||header.some((s,i)=>s!==keys[i]&&s!=='"'+keys[i]+'"'))return false;
  }
  let width=0,cells=1,rows=0,state='start';
  for(let i=0;i<=text.length;i++){
    const c=i===text.length?'\n':text[i];
    if(state==='quoted'){
      if(c==='"'){
        if(text[i+1]==='"')i++;
        else state='closed';
      }
    }else if(c==='\n'||c==='\r'){
      if(c==='\r'&&text[i+1]==='\n')i++;
      if(state==='start'&&cells===1)continue;
      if(!rows)width=cells;
      if(width!==cells)return false;
      rows++;cells=1;state='start';
    }else if(c===sep){cells++;state='start';}
    else if(c==='"'&&state==='start')state='quoted';
    else if(c==='"'||state==='closed')return false;
    else state='field';
  }
  return rows>0&&state!=='quoted';
}
function inspect(answer,files,fields={}){
  const artifacts=Object.create(null),issues=[];
  const parts=String(answer||'').replace(/\r\n?/g,'\n').split(/^<<<FILE ([^<>\n]{1,105})>>>[ \t]*$/gm);
  if(parts[0].trim())issues.push('preamble');
  for(let i=1;i<parts.length;i+=2){
    const name=parts[i],body=parts[i+1].replace(/^\n/,'').replace(/\n+$/,'');
    if(!files.includes(name)){issues.push('unexpected');continue;}
    if(Object.hasOwn(artifacts,name)){issues.push('duplicate '+name);continue;}
    artifacts[name]=body+'\n';
    const ext=name.toLowerCase().split('.').pop();
    if(!body.trim())issues.push('empty '+name);
    else if(ext==='json'){
      try{
        const data=JSON.parse(body);
        if(fields[name]&&(!data||typeof data!=='object'||Array.isArray(data)||fields[name].some(k=>!Object.hasOwn(data,k))))
          issues.push('invalid JSON fields '+name);
      }catch{issues.push('invalid JSON '+name);}
    }else if(['csv','tsv'].includes(ext)&&!table(body,ext==='csv'?',':'\t',fields[name]))issues.push('invalid table '+name);
  }
  for(const f of files)if(!Object.hasOwn(artifacts,f))issues.push('missing '+f);
  return {artifacts,issues:[...new Set(issues)],valid:!issues.length};
}
module.exports={names,instruction,inspect,table,contract};

// A lone JSON object/array or a single fenced equivalent can be framed locally.
// Leave its exact payload alone. Never splice prose or infer a missing value.
function recoverFrame(answer,files,fields){
  if(files.length!==1||!(/\.json$/i.test(files[0])))return;
  const raw=String(answer||'').trim();
  const fence=/^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(raw);
  const value=fence?fence[1].trim():raw;
  if(!/^[{\[]/.test(value))return;
  try{JSON.parse(value);}catch{return;}
  const framed='<<<FILE '+files[0]+'>>>\n'+value;
  if(inspect(framed,files,fields).valid)return framed;
}
module.exports.recoverFrame=recoverFrame;
