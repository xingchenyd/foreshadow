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

const {recentPassages}=require('../transcript.cjs');
const {Planner}=require('../anticipation.cjs');
const {prepareTurn}=require('../deliverables.cjs');
async function send(seen,{provider='codex',query='When is the Mercury warehouse launch deadline?',text=fixture(false),status='completed',pinned=true,ratio,read=false}={}){
  const args={...prepareTurn([{name:'talk.txt',text}],'',provider,null,query,true),query,pinned,cacheRatio:ratio};
  const task={messages:[],status,provider,model:'gpt-6.3-astra'};
  const planner=new Planner({inputs:args,task,seen,history:[],signal:new AbortController().signal});
  const original=query+args.instructions;
  const result=await planner.prepare(original);
  if(read)result.readMaterial({id:'M1',offset:0,length:48});
  planner.finish();
  return {prompt:result?.prompt||original,policy:planner.trace.policy,result};
}

test('references to earlier speaker turns expire without extending themselves',async()=>{
  const seen=new Map();
  const first=await send(seen);
  assert.equal(first.policy.reason,'dialogue');
  assert(first.prompt.includes('moved to Friday'));
  for(let n=0;n<2;n++){
    const repeated=await send(seen);
    assert.equal(repeated.policy.mode,'reuse');
    assert.equal(repeated.policy.sentChars,0);
    assert(repeated.policy.items[0].sharedChars>640);
    assert(repeated.prompt.includes('previousRanges'));
    assert.doesNotMatch(repeated.prompt,/moved to Friday|complete attachment shared|Source line numbers/);
    assert.equal(typeof repeated.result.readMaterial,'function');
    const kept=[...seen.values()][0];
    assert.equal(kept.full,false);
    assert.doesNotMatch(JSON.stringify(kept),/Friday|Mercury/);
    assert(kept.dialogue.length<=2);
  }
  const refresh=await send(seen);
  assert.equal(refresh.policy.sentChars,first.policy.sentChars);
  assert(!refresh.prompt.includes('previousRanges'));
});
test('only an identical successful low-ratio pin in the same supported session can reuse a range',async()=>{
  for(const [start,now]of [
    [{},{text:fixture(false).replace('Friday','Sunday')}],
    [{pinned:false},{}],[{status:'failed'},{}],[{read:true},{}],
    [{},{pinned:false}],[{},{ratio:.4}],[{},{provider:'agy'}],[{},{provider:'api'}]
  ]){
    const seen=new Map();
    await send(seen,start);
    const next=await send(seen,now);
    assert(!next.prompt.includes('previousRanges'));
    assert(next.policy.sentChars>0);
  }
});
test('overlap trimming never creates a new receipt for material it skipped',()=>{
  const text='x'.repeat(3000);
  const part=recentPassages([{offset:400,text}],[[[680,1350],[2600,3500]],[[800,2000]]]);
  assert.deepEqual(part.shared,[[680,2000],[2600,3400]]);
  assert.deepEqual(part.spans.map(s=>[s.offset,s.text.length]),[[400,280],[2000,600]]);
  assert.deepEqual(part.history.at(-1),[[400,680],[2000,2600]]);
  assert.equal(part.chars,2120);
  const tiny=recentPassages([{offset:0,text}],[[[100,519]]]);
  assert.equal(tiny.chars,0);
  assert.deepEqual(tiny.spans,[{offset:0,text}]);
});
