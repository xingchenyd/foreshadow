'use strict';
// Only explicit data blocks are eligible. A byte-for-byte round trip, not
// a resemblance threshold, decides whether we may send the short encoding.
const end='<<<END SOURCE>>>';
const tap='[TAP passes, one line per six original lines. Format: indentation, ok number, duration_ms, test name. Other lines unchanged.]';
const data='[JSONL column order, then one array of values per record. Original order and repetitions preserved.]';
const testLine=/^([ \t]*)# Subtest: (.+)$/;
function packTap(lines){
  const out=[tap];
  for(let i=0;i<lines.length;i++){
    const found=testLine.exec(lines[i]);
    const match=found&&/^(\s*)ok (\d+) - (.+)$/.exec(lines[i+1]);
    const time=match&&/^\s+duration_ms: (\d+(?:\.\d+)?)$/.exec(lines[i+3]);
    if(!time||found[1]!==match[1]||found[2]!==match[3]||/#\s*(?:SKIP|TODO)/i.test(found[2])||
       lines[i+4]!==found[1]+"  type: 'test'"){out.push(lines[i]);continue;}
    out.push(found[1]+'@ok '+match[2]+' '+time[1]+' '+found[2]);
    i+=5;
  }
  return out;
}
function packRows(lines){
  if(lines.length<5||lines.length>4096)return;
  let keys;
  const out=[data];
  for(const line of lines){
    const obj=JSON.parse(line);
    if(!obj||Array.isArray(obj)||typeof obj!=='object')return;
    const fields=Object.keys(obj);
    if(!keys){
      if(fields.length>64||!fields.length)return;
      keys=fields;out.push(JSON.stringify(keys));
    }
    if(fields.length!==keys.length||keys.some((k,i)=>fields[i]!==k||obj[k]!==null&&typeof obj[k]==='object'))return;
    out.push(JSON.stringify(keys.map(k=>obj[k])));
  }
  return out;
}
function unpack(lines){
  if(lines[0]===data){
    const keys=JSON.parse(lines[1]);
    return lines.slice(2).map(line=>{
      const values=JSON.parse(line);
      return JSON.stringify(Object.fromEntries(keys.map((k,i)=>[k,values[i]])));
    });
  }
  if(lines[0]!==tap)throw Error('Unknown format');
  return lines.slice(1).flatMap(line=>{
    const m=/^([ \t]*)@ok (\d+) (\d+(?:\.\d+)?) (.+)$/.exec(line);
    if(!m)return [line];
    const [,indent,n,time,name]=m;
    return ['# Subtest: '+name,'ok '+n+' - '+name,'  ---','  duration_ms: '+time,"  type: 'test'",'  ...'].map(s=>indent+s);
  });
}
function pack(text){
  const unchanged={text,blocks:0,before:text.length,after:text.length};
  if(text.length>64000||text.length<800||text.includes('\r'))return unchanged;
  const lines=text.split('\n'),out=[];
  let start=-1,ext='',blocks=0;
  for(const [i,line] of lines.entries()){
    if(line.startsWith('<<<SOURCE ')){
      const match=/^<<<SOURCE ([^<>\p{C}]{1,160})>>>$/u.exec(line);
      if(start!==-1||!match)return unchanged;
      start=i;ext=match[1].split('.').at(-1).toLowerCase();
      out.push(line);
    }else if(line===end){
      if(start===-1)return unchanged;
      const source=lines.slice(start+1,i);
      const raw=source.join('\n');
      start=-1;
      let body=raw;
      try{
        const short=['jsonl','ndjson'].includes(ext)?packRows(source):
          ['tap','log'].includes(ext)?packTap(source):undefined;
        if(short&&short.join('\n').length<=raw.length*.8&&unpack(short).join('\n')===raw){
          body=short.join('\n');blocks++;
        }
      }catch{/* malformed, ambiguous or uncommon encodings retain verbatim data */}
      if(source.length)out.push(body);
      out.push(end);
    }else if(start===-1)out.push(line);
  }
  if(start!==-1||!blocks)return unchanged;
  const prompt=out.join('\n');
  return {text:prompt,blocks,before:text.length,after:prompt.length};
}
module.exports={pack,unpack};
