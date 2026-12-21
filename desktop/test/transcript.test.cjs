'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {buildIndex}=require('../context-policy.cjs');
const {selectTranscript}=require('../transcript.cjs');
function fixture(han){
  return Array.from({length:440},(_,i)=>{
    const who=han?(i%2?'记录员：':'产品负责人：'):(i%2?'Nora: ':'Product Manager: ');
    const about=i===377?(han?'北翔码头迁移预算和水位指标尚未确认。':'The Mercury warehouse launch deadline moved to Friday. '):'';
    return who+about+'Record '+i+' 📖 Waiting for comments. No additional concerns were raised in the review.';
  }).join('\r\n');
}
for(const han of [false,true])test('keep the speaker and body together, indexed and on demand · '+(han?'Han':'Latin'),()=>{
  const text=fixture(han),query=han?'北翔码头迁移预算是什么？':'What is the Mercury warehouse launch deadline?';
  const a=selectTranscript({text,query,budget:3200});
  assert(a.transcript);
  assert.deepEqual(a,selectTranscript({text,query,budget:3200},buildIndex(text)));
  assert(a.spans.map(s=>s.text).join('\n\n').length<=3200);
  assert(a.spans.some(s=>s.text.includes(han?'记录员：北翔码头':'Nora: The Mercury')));
  let end=0;
  for(const s of a.spans){
    assert(s.offset>=end&&s.text.isWellFormed());
    assert(!s.offset||text[s.offset-1]==='\n');
    end=s.offset+s.text.length;
    assert(end===text.length||s.text.endsWith('\n'));
    assert.equal(s.text,text.slice(s.offset,end));
  }
});
test('skip logs, partial cues, full-coverage jobs and non-dialogue text',()=>{
  const text=fixture(false),query='Mercury warehouse launch deadline',input={text,query,budget:5880};
  for(const other of [
    {text:text.slice(0,26000)},{budget:2400},{query:'Review every line for '+query},
    {query:'Nora'},{query:'When?\nA. Mercury warehouse launch deadline\nB. No'},
    {text:text.replaceAll('Nora:','INFO:').replaceAll('Product Manager:','ERROR:')},
    {text:text.replaceAll('Nora:','Product Manager:')},
    {text:'https://example.test/warehouse/launch\n'.repeat(950)}
  ])assert.equal(selectTranscript({...input,...other}),undefined);
});
