'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {heldDocument,nextSections}=require('../held-document.cjs');
const {Planner}=require('../anticipation.cjs');
const {prepareTurn}=require('../deliverables.cjs');
const text=Array.from({length:480},(_,i)=>'第 '+i+' 段。Here is the evidence for our claims 🌳 '+String(i*i)+'.\r\n').join('');
const item={name:'outline.txt',text};
const run=async(seen,{query='Show claims for evidence',pinned=true,file=item,status='completed',extra=[],provider='codex'}={})=>{
  const args={...prepareTurn([file,...extra],'',provider,null,query,true),query,pinned};
  const task={messages:[],status,provider,model:'gpt-6.3-astra'};
  const planner=new Planner({inputs:args,task,seen,history:[],signal:new AbortController().signal});
  const original=query+args.instructions;
  const result=await planner.prepare(original);
  planner.finish();
  return {result,policy:planner.trace.policy,original};
};
test('pinned selections retain exact offsets and cover each input once, even on repeated or unrelated questions',()=>{
  const samples=[text,'中文🪴'.repeat(6750),'a'.repeat(12100),'a\t\r\n"\\'.repeat(3900),'🌎🌙 🌏'.repeat(3621)];
  for(const t of samples){
    let prior,excerpts=[],chars=0;
    for(let turn=0;turn<6;turn++){
      const choice=nextSections({text:t,query:turn%2?'Across both examples':'Which claims?',prior});
      prior=choice.receipt;
      const count=choice.excerpts.reduce((n,e)=>n+e.text.length,0);
      assert(count<=9000);
      chars+=count;
      assert.equal(choice.covered,chars);
      for(const e of choice.excerpts){
        assert(e.text.isWellFormed());
        assert.equal(e.text,t.slice(e.offset,e.offset+e.text.length));
        excerpts.push(e);
      }
      if(turn===5)assert.equal(count,0);
    }
    assert.equal(excerpts.sort((a,b)=>a.offset-b.offset).map(e=>e.text).join(''),t);
    const restart=nextSections({text:t,query:'More',prior:{...prior,turn:10}});
    assert(restart.excerpts.length&&restart.receipt.turn===1);
  }
});
test('reuse never borrows from an unpublished, failed, replaced, unpinned or untrusted document',async()=>{
  const seen=new Map();
  assert.equal((await run(seen,{status:'error'})).policy.mode,'incremental');
  assert.equal(seen.size,0);
  for(let i=0;i<5;i++){
    const {policy,result,original}=await run(seen);
    assert(['incremental','reuse'].includes(policy.mode));
    assert.equal(policy.reason,'pinned');
    assert(result.prompt.length<original.length);
    assert(policy.estimate.accept);
    assert.equal(JSON.parse(result.readMaterial({id:'M1',offset:12000,length:100})).text,text.slice(12000,12100));
    assert.doesNotMatch(JSON.stringify([...seen.values()]),/evidence|claims/);
  }
  assert.equal((await run(seen)).policy.mode,'reuse');
  const replaced=await run(seen,{file:{...item,text:'changed!'+text}});
  assert.equal(replaced.policy.mode,'incremental');
  assert.equal(replaced.policy.sentChars,replaced.policy.items[0].covered);
  assert.notEqual((await run(seen,{pinned:false})).policy.reason,'pinned');
  assert.notEqual((await run(seen,{extra:[{name:'list.txt',text:'Hi there.'}]})).policy.reason,'pinned');
  assert.equal((await run(seen,{query:'Translate the full text'})).policy.mode,'coverage');
  assert.equal(seen.size,0);
});
test('pinned prose needs a compatible thread, unchanged source and no expensive cache override',()=>{
  const cfg={item:{...item,id:'M1'},ratio:.05,budget:16000,provider:'codex',query:'Cite a claim.'};
  assert(heldDocument(cfg));
  assert(heldDocument({...cfg,provider:'agy',ratio:undefined}));
  for(const override of [{provider:'api'},{provider:'agy',ratio:.5},{ratio:null},{ratio:1},{budget:8000},
    {previous:{reread:true}},{item},{item:{...cfg.item,truncated:true}},{item:{...cfg.item,text:text.repeat(2)}}]){
    assert.equal(heldDocument({...cfg,...override}),undefined);
  }
});
