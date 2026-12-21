'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {prepareTurn}=require('../deliverables.cjs');
const {Planner}=require('../anticipation.cjs');
const {collectionQuery,selectCollection}=require('../collection.cjs');
const {buildIndex}=require('../context-policy.cjs');

const filler='Rotating through standard procedures at the regional operations desk keeps project terms up to date. ';
const notes=[
  'After the hydrology review, Cobalt Ridge transferred 12 temporary permits to the north branch. The next audit is in July.',
  'The south branch reported that its Cobalt Ridge permits were extended for ninety days. The audit was deferred until October.',
  'Routine meetings will begin on Thursday.'
];
function items(n=3){
  return notes.slice(0,n).map((v,i)=>({name:'branch'+i+'.txt',text:'Branch '+i+' · April\n\n'+
    filler.repeat(78)+'\n\n'+v+'\n\n'+filler.repeat(11)}));
}
const query='Compare the north and south Cobalt Ridge permits and their scheduled audit dates.';
async function plan({docs=items(),q=query,seen=new Map(),provider='codex',observe=false}={}){
  const inputs={query:q,...prepareTurn(docs,'',provider,null,q,true)};
  const task={provider,model:provider==='codex'?'gpt-6.3-astra':'other',status:'completed',messages:[]};
  const p=new Planner({inputs,task,history:[],seen,signal:new AbortController().signal});
  const original=q+inputs.instructions;
  const result=await p.prepare(original);
  if(observe){
    if(provider==='agy')p.observe({type:'tool',name:'read_file',status:'done'});
    else result.readMaterial({id:'M1',offset:0,length:30});
  }
  p.finish();
  return {original,prompt:result?.prompt||original,policy:p.trace.policy,excerpts:p.excerpts,seen,trace:p.trace};
}

test('rank reports together without moving an excerpt between documents or losing provenance',async()=>{
  const docs=items();
  const {policy,original,prompt,excerpts}=await plan({docs});
  assert.equal(policy.reason,'collection');
  assert.equal(excerpts.length,3);
  assert(prompt.length<.92*original.length);
  assert(policy.sentChars<=5400);
  const lengths=[];
  for(const [i,str] of excerpts.entries()){
    const {id,spans}=JSON.parse(str);
    assert.equal(id,'M'+(i+1));
    assert.equal(spans[0].offset,0);
    assert(spans[0].text.startsWith('Branch '+i+' · April'));
    if(i<2)assert(spans.some(s=>s.text.includes(notes[i])));
    let end=0,total=0;
    for(const {offset,text} of spans){
      assert(end<=offset);
      assert.equal(docs[i].text.slice(offset,offset+text.length),text);
      end=offset+text.length;
      total+=text.length;
    }
    lengths.push(total);
    assert.equal(policy.items[i].limit,total);
  }
  assert(lengths[0]>lengths[2]);
  assert(lengths[1]>lengths[2]);
  assert.equal(lengths.reduce((n,v)=>n+v,0),policy.sentChars);
  assert(!JSON.stringify(policy).includes(notes[0]));
});

test('short, truncated, unrelated, complete-coverage and structured materials keep their existing paths',async()=>{
  const copy=(key,value)=>items().map((item,i)=>i===0?{...item,[key]:value}:item);
  for(const docs of [items(1),copy('truncated',true),copy('text','very short'),copy('name','fees.csv'),
    copy('text',filler.repeat(1803))]){
    assert.notEqual((await plan({docs})).policy.reason,'collection');
  }
  for(const q of ['Summarize.','Compare the arctic and the antarctic snow volume.',query+' Read every line.',query+'\nA. North\nB. South'])
    assert.notEqual((await plan({q})).policy.reason,'collection');
});

test('index and direct lookup agree on bilingual passages, Unicode offsets, insertion order and ordinary names',()=>{
  const docs=items(2).map((entry,i)=>({name:'报告.md',text:'😀 项目'+i+'\r\n\r\n'+
    '定期核对上期明细，采购按照审批单归档，按需记录收货凭证。'.repeat(226)+
    '\r\n\r\n'+(i?'华南仓库':'华东仓库')+'的冷链运输温度上限为'+(i?'7':'6')+'摄氏度。归档人已签字。\r\n\r\n'+entry.text}));
  const q=collectionQuery(docs,'对比华东仓库与华南仓库的冷链运输温度上限。');
  const cold=selectCollection(docs,q,[],4100,3000);
  const hot=selectCollection(docs,q,docs.map(d=>buildIndex(d.text)),4100,3000);
  assert.deepEqual(hot,cold);
  assert.equal(cold.length,2);
  for(const [i,spans] of cold.entries()){
    assert(spans.some(s=>s.text.includes((i?'7':'6')+'摄氏度')));
    assert(spans.every(s=>s.text.isWellFormed()&&docs[i].text.startsWith(s.text,s.offset)));
  }
});

test('a follow-up read widens the requested source and backs out of pooled ranking',async()=>{
  const {policy,seen}=await plan({observe:true});
  assert.equal(policy.reason,'collection');
  assert.equal(policy.additionalReads,1);
  assert.equal([...seen.values()].filter(s=>s.reread).length,1);
  const next=await plan({seen});
  assert.notEqual(next.policy.reason,'collection');
  assert(next.policy.items.some(p=>p.reason==='widen'));
});

test('Google uses the original preview for pooled questions and counts its snapshot reads once',async()=>{
  const seen=new Map();
  for(const observe of [true,false]){
    const run=await plan({provider:'agy',observe,seen});
    assert.equal(run.policy.mode,'standard');
    assert.equal(run.policy.reason,'adapter');
    assert.equal(run.prompt,run.original);
    assert.equal(run.policy.additionalReads,Number(observe));
    assert.equal(run.seen.size,0);
    assert.equal(run.excerpts,undefined);
  }
  assert.notEqual((await plan({provider:'agy',docs:items(1)})).policy.reason,'adapter');
  assert.equal((await plan({provider:'api'})).policy.reason,'collection');
});
