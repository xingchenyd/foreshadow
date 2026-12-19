'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {setTimeout:delay}=require('node:timers/promises');
const {Preparation}=require('../preparation.cjs');
const {prepareTurn}=require('../deliverables.cjs');
const {Planner}=require('../anticipation.cjs');
const {Workspace}=require('../workspace.cjs');
const {feedback,planSource,admission}=require('../utility.cjs');

const doc={name:'notes.txt',text:'Conference agenda and speakers.\n'.repeat(1700)+'Cobalt Ridge opened in August.\n'+'other venues.\n'.repeat(600)};
const table={name:'orders.csv',text:'region,quantity\n'+'East,32\nWest,21\n'.repeat(2250)};
const q='When did Cobalt Ridge open?';
async function stage(files,query=q){
  const prep=new Preparation();
  prep.stage(files,query);
  assert(prep.jobs.size);
  await Promise.all([...prep.jobs.values()].map(job=>job.promise));
  return prep;
}
async function bundle({files=[doc],query=q,provider='codex',draft,seen=new Map(),read=false}={}){
  const inputs={query,preparation:draft?.claim(),...prepareTurn(files,'',provider,null,query,true)};
  const planner=new Planner({inputs,task:{provider,model:provider==='codex'?'gpt-6.3-astra':'other',status:'completed',messages:[]},history:[],seen,signal:new AbortController().signal});
  const original=query+inputs.instructions;
  const result=await planner.prepare(original);
  if(read)result.readMaterial({id:'M1',offset:34000,length:100});
  planner.finish();draft?.close();
  return {original,prompt:result?.prompt||original,trace:planner.trace};
}
test('background index and table analysis preserve exact visible data and report only local work', async()=>{
  for(const [item,query,kind] of [[doc,q,'index'],[table,'Show total quantity by region','analysis']]){
    const options={files:[item],query};
    const cold=await bundle(options);
    const warm=await bundle({...options,draft:await stage([item],query)});
    assert.equal(warm.prompt,cold.prompt);
    assert.notEqual(cold.prompt,cold.original);
    assert.equal(warm.trace.prepared[0].kind,kind);
    assert.equal(warm.trace.prepared[0].early,true);
    assert.equal(warm.trace.hits,0);
    assert(warm.trace.prepared[0].buildMs>=0);
    assert.doesNotMatch(JSON.stringify(warm.trace),/August|East,32|West,21/);
  }
});
test('draft changes invalidate computed values, prose postings can serve a changed query',async()=>{
  const draft=await stage([table,doc]);
  draft.claim();
  assert.equal(await draft.take(table,'different','analysis',2200),undefined);
  assert.equal(await draft.take(table,q,'analysis',800),undefined);
  assert.equal(await draft.take({...doc,text:doc.text.replace('August','winter')},q,'index'),undefined);
  assert.equal(await draft.take({...doc,truncated:true},q,'index'),undefined);
  assert((await draft.take(doc,'different','index')).metrics.early);
  assert.equal(await draft.take(doc,q,'index'),undefined);
  draft.close();
  assert.equal(draft.jobs.size,0);
});
test('worker failure, cancellation and expired drafts degrade to a normal response',async()=>{
  const failed=new Preparation({spawn:()=>{throw Error('unavailable');}});
  failed.stage([table],q);
  assert(failed.closed);
  const early=new Preparation();
  early.stage([doc],q);early.claim();
  const pending=early.take(doc,q,'index');
  early.close();
  assert.equal(await pending,undefined);
  const expired=new Preparation({ttl:5});
  expired.stage([doc],q);
  await delay(40);
  assert(expired.closed);
  assert.equal((await bundle({draft:expired})).prompt,(await bundle()).prompt);
});
test('work stays within selected snapshot, scope and cost limits',async()=>{
  const refused=new Preparation();
  refused.stage([doc,{...doc,image:true}],'check every row');
  assert(!refused.jobs.size);
  const secret=new Preparation();
  secret.stage([table],'Which region?', 'East,32');
  assert(!secret.jobs.size);
  const draft=new Preparation();
  draft.stage(Array.from({length:6},(_,i)=>({...doc,name:i+'.txt'})));
  assert.equal(draft.jobs.size,3);
  draft.stage([table],q);
  assert.equal(draft.jobs.size,1);
  draft.close();
  const w=new Workspace({history:{cwd:process.cwd(),tasks:[]},update(){}});
  w.prepareDraft({cwd:process.cwd(),taskId:'wrong',provider:'codex',query:q,materials:[doc]});
  assert.equal(w.draftWork,null);
  w.prepareDraft({cwd:process.cwd(),taskId:null,provider:'codex',query:q,materials:[doc]});
  const old=w.draftWork;
  assert.equal(old.jobs.size,1);
  w.newTask();assert(old.closed);
  await w.close();
});
test('read-back feedback widens once, then backs off without disabling the next turn',async()=>{
  const seen=new Map();
  const first=await bundle({seen,read:true});
  assert.equal(first.trace.policy.reason,'cached');
  assert.equal(first.trace.policy.additionalReads,1);
  const next=await bundle({seen,read:true});
  assert.equal(next.trace.policy.reason,'widen');
  assert(next.trace.policy.items[0].limit>first.trace.policy.items[0].limit);
  const third=await bundle({seen});
  assert.equal(third.trace.policy.reason,'backoff');
  assert.equal(third.original,third.prompt);
  assert.equal((await bundle({seen})).trace.policy.reason,'cached');
});
test('per-session indices survive interleaved tasks, outside contexts never get the same index',async()=>{
  const one=new Map(),two=new Map();
  assert(!(await bundle({seen:one})).trace.indexReuse);
  assert(!(await bundle({seen:two})).trace.indexReuse);
  assert.equal((await bundle({seen:one})).trace.indexReuse,1);
  assert.equal((await bundle({seen:two})).trace.indexReuse,1);
});
test('small, marginal or ungrounded excerpts cannot silently displace a better preview',async()=>{
  const short={name:'s.txt',text:'short complete notes\n'.repeat(350)};
  const result=await bundle({files:[short]});
  assert.equal(result.prompt,result.original);
  const absent=await bundle({query:'NonexistentPhotocopy'});
  assert.equal(absent.trace.policy.reason,'ambiguous');
  assert.equal(absent.prompt,absent.original);
  const row={item:{id:'M1'},kind:'document',mode:'ranked',facts:[]};
  assert.equal(admission('X'.repeat(2100),'X'.repeat(2080),[row],'agy').accept,false);
  const state={full:true};feedback(state,2);
  const opts={item:{id:'M1',text:short.text},query:q,budget:16000,previewBudget:12000,kind:'document',provider:'agy'};
  assert.equal(planSource({...opts,previous:state}).mode,'full');
  assert.equal(planSource({...opts,previous:{full:true,age:0}}).mode,'reuse');
});

test('continue from a partial text index and retain Han bigrams across batch boundaries',async()=>{
  const {buildIndex}=require('../context-policy.cjs');
  const item={name:'笔记.txt',text:('蓝色海岸'+String.fromCodePoint(131033)+'河水').repeat(22000)};
  const draft=new Preparation({spawn:()=>assert.fail('a prose draft needs no worker')});
  draft.stage([item],q);
  await new Promise(resolve=>setImmediate(resolve));
  const [job]=draft.jobs.values();
  assert(!job.ready&&job.ms>0);
  draft.claim();
  const taken=await draft.take(item,q,'index');
  assert(!taken.metrics.early);
  assert.deepEqual(taken.value,buildIndex(item.text));
  assert.equal(await draft.take(item,q,'index'),undefined);
  draft.close();
});
test('drop obsolete partial indexes and reclaim all pending promises on close',async()=>{
  const draft=new Preparation();
  draft.stage([doc,table],q);
  const promises=[...draft.jobs.values()].map(j=>j.promise);
  draft.stage([{...doc,text:doc.text+'changed'}],q);
  assert.deepEqual(await Promise.all(promises),[null,null]);
  const [job]=draft.jobs.values();
  draft.close();
  assert.equal(await job.promise,null);
});
test('foreground indexing yields to a cancelled or cleared turn',async()=>{
  const {finishIndex}=require('../preparation.cjs');
  const {startIndex}=require('../context-policy.cjs');
  let cancel=false;
  setImmediate(()=>{cancel=true;});
  const index=await finishIndex(startIndex('多语言资料'.repeat(72000)),()=>cancel);
  assert.equal(index,undefined);
});

test('the Antigravity source route names only its available snapshot reader',async()=>{
  const head='# minutes, warehouses and fields\n'.repeat(510);
  const code=head+'def shipment_due(item):\n    return item.date\n'+'# footer\n'.repeat(540);
  const files=[{name:'shipping.py.txt',text:code}],seen=new Map();
  const one=await bundle({files,seen,provider:'agy',query:'Diagnose the regression in shipment_due(item) in shipping.py:511'});
  assert.equal(one.trace.policy.reason,'anchors');
  assert(one.prompt.length<one.original.length);
  assert.match(one.prompt,/def shipment_due/);
  assert.match(one.prompt,/read_file on the supplied local snapshot/);
  assert.doesNotMatch(one.prompt,/For missing code use read_material/);
  const follow=await bundle({files,seen,provider:'agy',query:'Return your patch.'});
  assert.equal(follow.trace.policy.reason,'continue');
  assert.equal([...seen.values()][0].full,false);
});

test('an attached repair can refer to an earlier partial view once, never a different snapshot or a new symbol',async()=>{
  const head='// build 88 a normal line\r\n'.repeat(500);
  const code=head+'function verifyShipment(flag) {\r\n  return flag === 0;\r\n}\r\n'+'// footer line\r\n'.repeat(540);
  const files=[{name:'shipping.js.txt',text:code}],seen=new Map();
  const one=await bundle({files,seen,query:'Diagnose the regression in verifyShipment(flag) at shipping.js:501'});
  assert.equal(one.trace.policy.reason,'anchors');
  assert(one.prompt.length<one.original.length);
  assert.match(one.prompt,/verifyShipment/);
  assert.match(one.prompt,/"line":/);
  const follow=await bundle({files,seen,query:'Return your patch.',read:false});
  assert.equal(follow.trace.policy.reason,'continue');
  assert.match(follow.prompt,/earlier partial/);
  assert.doesNotMatch(follow.prompt,/complete attachment/);
  assert.equal([...seen.values()][0].full,false);
  for(const override of [{},{query:'Return your patch for verify_shipment()'},{files:[{...files[0],text:code+'// changed'}]}]){
    if(Object.keys(override).length)await bundle({files,seen,query:'Repair verifyShipment, shipping.js:501'});
    const turn=await bundle({files,seen,query:'Return your patch.',...override});
    assert.notEqual(turn.trace.policy.reason,'continue');
  }
});
test('source windows preserve exact original lines at any EOL, abstain on weak evidence, never expand a clipped input',()=>{
  const {sourceWindows}=require('../source-windows.cjs');
  for(const eol of ['\r','\n','\r\n']){
    const text=('注记🐱'+eol).repeat(2800)+'export function actualTarget() {'+eol+' return "原样";'+eol+'}'+eol+('inert'+eol).repeat(1000);
    const options={text,name:'main.ts',budget:3100,query:'Debug main.ts:2801'};
    const result=sourceWindows(options);
    assert(result.excerpts.some(s=>s.text.includes('export function actualTarget()')));
    assert(result.excerpts.reduce((n,s)=>n+s.text.length,0)<=options.budget);
    for(const {text:part,offset,line} of result.excerpts){
      assert.equal(part,text.slice(offset,offset+part.length));
      assert.equal(line,text.slice(0,offset).split(eol).length);
      assert(part.isWellFormed());
    }
    assert.equal(sourceWindows({...options,query:'Fix an unrelated module'}),undefined);
    const plan=planSource({item:{id:'M1',text,truncated:true},query:options.query,kind:'source',provider:'codex',budget:34000,previewBudget:12000});
    assert.notEqual(plan.reason,'anchors');
  }
});

test('a long matching line leaves no room for an oversized leading block',()=>{
  const {sourceWindows}=require('../source-windows.cjs');
  const text='function save() {\n// '+'.'.repeat(360)+'\n'+'x'.repeat(700)+' matchHere\n}\n'+'// tail\n'.repeat(320);
  const view=sourceWindows({name:'index.js',text,query:'Fix index.js:3',budget:1500});
  assert(view.excerpts.some(s=>s.text.includes('matchHere')));
  assert(view.excerpts.reduce((n,s)=>n+s.text.length,0)<=1500);
});

test('IPC preparation reports only still-current successes and never counts a claimed or replaced draft',async()=>{
  const w=new Workspace({history:{cwd:process.cwd(),tasks:[]},update(){}});
  const args={cwd:process.cwd(),taskId:null,provider:'codex',query:q,materials:[doc]};
  const original=w.prepareDraft(args);
  const changed=w.prepareDraft({...args,materials:[table]});
  assert.equal(await original,0);
  assert.equal(await changed,1);
  const claiming=w.prepareDraft({...args,materials:[table]});
  const draft=w.draftWork.claim();
  assert.equal(await claiming,0);
  draft.close();
  const pending=w.prepareDraft(args);
  w.clearDraft();
  assert.equal(await pending,0);
  assert.equal(await w.prepareDraft({...args,query:'Translate all'}),0);
  await w.close();
});
