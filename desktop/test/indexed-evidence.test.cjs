'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {buildIndex,selectEvidence}=require('../context-policy.cjs');
const {Planner}=require('../anticipation.cjs');
const {prepareTurn}=require('../deliverables.cjs');
const source=('Gamma work meetings schedule. 重要档案，海洋研究计划。\n'.repeat(1325)+'Cobalt ridge signed off on 17 July.\n'+'Other work plans.\n'.repeat(920));
test('numeric document postings preserve ranking and exact offsets including Han and option lists',()=>{
 const idx=buildIndex(source);
 assert(Object.values(idx).every(a=>a instanceof Uint32Array));
 for(const query of ['海洋研究计划','When did Cobalt Ridge sign off?','Question: meeting schedule?\nA. July\nB. August','NotInSource','全文检查','meetings work']){
   for(const budget of [600,3000,6240]){
     const request={text:source,query,budget};
     assert.deepEqual(selectEvidence(request,idx),selectEvidence(request));
   }
 }
});
test('reuse requires the same session, signed content and consecutive, successful attachment turns',async()=>{
 const owner=new Map(),other=new Map();
 async function execute(seen,text=source,status='completed'){
   const query='When was Cobalt ridge signed off?';
   const inputs={query,...prepareTurn([{name:'plan.md',text}],'','codex',null,query,true)};
   const p=new Planner({task:{provider:'codex',status,messages:[]},inputs,history:[],seen,signal:new AbortController().signal});
   await p.prepare(query+inputs.instructions);p.finish();
   assert.equal(p.trace.policy.mode,'ranked');
   return p.trace.indexReuse||0;
 }
 assert.equal(await execute(owner),0);
 assert.equal(await execute(owner),1);
 assert.equal(await execute(other),0);
 assert.equal(await execute(other,source+'!'),0);
 assert.equal(await execute(other,source+'!','interrupted'),1);
 assert.equal(await execute(other,source+'!'),0);
});
