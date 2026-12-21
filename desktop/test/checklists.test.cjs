'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildIndex,selectEvidence}=require('../context-policy.cjs');

function document(){
  const filler='A recurring update from our colleagues. Please see previous records for details. ';
  const paragraphs=Array.from({length:48},(_,i)=>'Notice '+i+'. '+filler.repeat(5));
  paragraphs[6]='East station emergency funding comes from a special grant. 东站应急资金来源为专项拨款。 '+filler.repeat(3);
  paragraphs[43]='North ferry inspection deadline is May. 北区渡船检查完成期限为五月。 '+filler.repeat(3);
  return paragraphs.join('\r\n\r\n');
}
const text=document(),index=buildIndex(text);
const a='East station emergency funding',b='North ferry inspection deadline';
for(const query of [
  '1. '+a+'\n2. '+b,
  'Check the following items\r\n - '+a+'\r\n - '+b,
  '请就以下问题逐一说明\n（一）东站应急资金来源\n（二）北区渡船检查完成期限',
  '一、东站应急资金来源\n二、北区渡船检查完成期限',
  '1.东站应急资金来源\n2.北区渡船检查完成期限'
])test('prepare multiple requested subjects with one shared budget · '+query.slice(0,10).trim(),()=>{
  const item={text,query,budget:3200};
  const plain=selectEvidence(item);
  assert(plain.facets&&plain.paragraphs);
  assert.deepEqual(plain,selectEvidence(item,index));
  assert(plain.text.includes(a)&&plain.text.includes(b));
  assert(plain.text.length<=3200);
  for(const p of plain.spans)assert.equal(p.text,text.slice(p.offset,p.offset+p.text.length));
});
test('do not treat decimals, lettered options, very long lists or vague items as separate requests',()=>{
  for(const query of [
    '1.56 '+a+'\n2.21 '+b,'- '+a+'\n- yes','1. '+a+'\n2. '+a,
    'Question: Which?\nA. '+a+'\nB. '+b,
    Array.from({length:9},(_,i)=>(i+1)+'. '+(i%2?a:b)).join('\n')
  ])assert.equal(selectEvidence({text,query,budget:5880},index).facets,undefined);
});
test('full coverage and a short budget take precedence over lists',()=>{
  const query='1. '+a+'\n2. '+b;
  assert.equal(selectEvidence({text,query,budget:2400},index).facets,undefined);
  const coverage=selectEvidence({text,query:'Keep every paragraph\n'+query,budget:5880},index);
  assert.equal(coverage.reason,'coverage');
  assert.deepEqual(coverage.spans,[]);
});
