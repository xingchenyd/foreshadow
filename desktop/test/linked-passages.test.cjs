'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {selectEvidence,buildIndex}=require('../context-policy.cjs');

function outline({ordered=false,names,contents}){
  return names.map((name,j)=> (ordered?'Article '+(j+1)+':\n':'# ')+name+'\n'+contents[j]).join('\n\n');
}
const plain='The office will be closed for renovations. Visitors should contact the coordinator. ';
const names=['Harbor works','Wharf notes','Harbor authority','Grafton commission','Parking officer','Billing details'];
const contents=[
  'Harbor works was submitted to the Grafton commission for final approval. '+plain.repeat(7),
  ...Array(2).fill(('An annual report on approval applications is available. '+plain).repeat(6)),
  'The commission approved the projects in 2007. '+plain.repeat(8),
  ...Array(2).fill(plain.repeat(8))];
const q='In what year did the organization responsible for Harbor works approve its projects?';

for(const ordered of [true,false])test('follow an explicit reference from a named heading on the same page, '+(ordered?'numbered':'Markdown'),()=>{
  const text=outline({ordered,names,contents});
  const source={text,query:q,budget:1650};
  const e=selectEvidence(source);
  assert(e.linked);
  assert.equal(e.full,false);
  assert(e.text.includes('submitted to the Grafton commission'));
  assert(e.text.includes('approved the projects in 2007'));
  assert(e.text.length<=source.budget);
  assert.deepEqual(e,selectEvidence(source,buildIndex(text)));
  for(const s of e.spans){
    assert.equal(s.text,text.slice(s.offset,s.offset+s.text.length));
    assert(s.text.isWellFormed());
  }
});

test('two named Chinese headings are usable without spaces and keep their offsets',()=>{
  const text=outline({names:['沿海物流园','设备处置','采购评估','北部冷库','检测记录','出勤安排'],contents:[
    '上季度沿海地区的电费为人民币一万五千元。'+plain.repeat(50),plain.repeat(30),plain.repeat(40),
    '上季度北部地区的电费为人民币两万元。'+plain.repeat(40),plain.repeat(38),plain.repeat(50)]}).replaceAll('\n','\r\n');
  const picked=selectEvidence({text,query:'对比沿海物流园和北部冷库的电费。',budget:3600});
  assert(picked.linked);
  assert(picked.text.includes('一万五千元'));
  assert(picked.text.includes('人民币两万元'));
  assert(picked.text.length<=3600);
  for(const s of picked.spans)assert(text.startsWith(s.text,s.offset));
});

test('ambiguous repeated headings, full coverage, code, choices and lone mentions do not trigger a link',()=>{
  const text=outline({names,contents});
  const pick=(query=q,s=text)=>selectEvidence({text:s,query,budget:1600});
  assert.equal(pick(q+' Read every paragraph.').reason,'coverage');
  assert(!pick(q+'\nA. 2007\nB. 2008').linked);
  assert(!pick('Where is the parking officer?').linked);
  assert(!pick(q,text.replace('Harbor authority','Harbor works')).linked);
  assert(!pick(q,text+'\n~~~\nend\n~~~').linked);
  assert(!pick('Projects / park').linked);
  const rows=outline({names,contents,ordered:true}).replace('Article 3:','Article 4:');
  assert(!pick(q,rows).linked);
});

test('a long report keeps space for the exact terms deeper in the body',()=>{
  const note='Confirmed delivery of the noctilucent instrument on Friday.';
  const long=contents.map(v=>v+plain.repeat(35));
  long[4]=plain.repeat(15)+note+plain.repeat(26);
  const text=outline({names,contents:long});
  const result=selectEvidence({text,query:'Compare Harbor works and Grafton commission. Find noctilucent instrument delivery.',budget:5400});
  assert(result.linked);
  assert(result.text.includes('noctilucent instrument'));
  let end=0;
  for(const s of result.spans){
    assert(end<=s.offset);
    assert(text.startsWith(s.text,s.offset));
    end=s.offset+s.text.length;
  }
  assert(result.text.length<=5400);
});
