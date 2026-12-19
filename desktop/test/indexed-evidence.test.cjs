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

test('the preview keeps UTF-16 offsets and credits duplicate substrings only once per window',()=>{
 const {focusWindow}=require('../focus.cjs');
 const query='alphabets alphabet bravo 客户资料';
 const inputs=['a ', '🙂！', '读书 ', 'İx ', '数据'].map(fill=>
   fill.repeat(1400)+'alphabet '.repeat(120)+fill.repeat(2100)+'客户资料 alphabets bravo\n'+fill.repeat(900));
 for(const text of inputs)for(const budget of [700,1950,4000]){
   const size=Math.min(1800,Math.floor(budget*.45));
   const words=['alphabets','alphabet','bravo','客户','户资','资料'];
   let offset=0,high=0;
   for(let i=0;i<text.length;i+=Math.max(120,Math.floor(size*.72))){
     const chunk=text.slice(i,i+size).toLowerCase();
     const weight=words.reduce((n,s)=>n+(chunk.includes(s)?s.length>=4?3:1:0),0);
     if(weight>high){high=weight;offset=i;}
   }
   if(/[\uDC00-\uDFFF]/.test(text[offset]))offset++;
   assert.deepEqual(focusWindow(text,query,budget),
     {offset,text:text.slice(offset,offset+size).replace(/[\uD800-\uDBFF]$/,'')});
 }
});

test('a group of medium references stays reusable within the original posting budget',async()=>{
 const owner=new Map();
 const {hasIndex}=require('../anticipation.cjs');
 const refs=Array.from({length:5},(_,i)=>({name:'agenda-'+i+'.txt',text:source+' appendix '+i}));
 async function step(materials){
   const query='When was Cobalt ridge signed off?';
   const inputs={query,...prepareTurn(materials,'','codex',null,query,true)};
   const planner=new Planner({task:{provider:'codex',model:'gpt-6.3-astra',status:'completed',messages:[]},
     inputs,history:[],seen:owner,signal:new AbortController().signal});
   const answer=await planner.prepare(query+inputs.instructions);
   planner.finish();
   assert.equal(planner.trace.policy.mode,'ranked');
   return {prompt:answer.prompt,hits:planner.trace.indexReuse||0};
 }
 const first=await step(refs);
 assert.equal(first.hits,0);
 assert.ok(refs.every(item=>hasIndex(owner,item)));
 const second=await step(refs);
 assert.equal(second.hits,5);
 assert.equal(second.prompt,first.prompt);
 const changed={...refs[0],text:source+' new observations'};
 assert.equal((await step([changed,...refs.slice(1).reverse()])).hits,4);
 assert.equal(hasIndex(owner,refs[0]),false);
 assert.ok(hasIndex(owner,changed));
 assert.equal((await step([changed])).hits,1);
 assert.equal(hasIndex(owner,refs[1]),false);
});

test('pages advance without splitting a supplementary character or claiming a missed prefetch',()=>{
 const text=('0'.repeat(2999)+'🌳').repeat(6);
 const {pool}=prepareTurn([{name:'report.txt',text}],'','codex',null,'read',true);
 const read=(offset,length)=>JSON.parse(pool.readMaterial({id:'M1',offset,length}));
 assert.throws(()=>read(3000,10),/boundaries/);
 assert.throws(()=>read(2999,1),/boundaries/);
 let hits=0;
 pool.prepared.set('M1',{start:0,end:2999,page:text.slice(0,2999),hit:()=>hits++});
 let offset=0,body='';
 while(offset!==null){
   const page=read(offset,3000);
   assert.equal(page.offset,body.length);
   assert.ok(page.text.isWellFormed()&&page.text.length<=3000);
   body+=page.text;offset=page.next;
 }
 assert.equal(hits,1);
 assert.equal(body,text);
});
