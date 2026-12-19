'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {selectEvidence,policyFor,needsCoverage,credits}=require('../context-policy.cjs');
const {Planner}=require('../anticipation.cjs');
const {prepareTurn}=require('../deliverables.cjs');
const {Workspace}=require('../workspace.cjs');

test('Han and English retrieval preserve exact spans and stay within the requested limit',()=>{
  for(const [query,needle] of [['查找蓝鹭小组的最终预算','蓝鹭小组的最终预算是十四万'],['When will Comet Ridge open?','Comet Ridge opens in July']]){
    const text='普通的项目旧记录。😀 hello world\n'.repeat(11000)+needle+'。\n'+'other archived material\n'.repeat(450);
    const r=selectEvidence({text,query,budget:3200});
    assert.equal(r.reason,'relevant');
    assert(r.text.includes(needle));
    assert(r.text.length<=3200&&r.text.isWellFormed());
    let end=0;
    for(const p of r.spans){
      assert(p.offset>=end);
      end=p.offset+p.text.length;
      assert.equal(text.slice(p.offset,end),p.text);
    }
  }
});
test('coverage constraints take precedence over relevance and price',()=>{
  for(const query of ['请逐条审查所有行','translate the entire document','逐句翻译','check every row']){
    assert(needsCoverage(query));
    const r=selectEvidence({text:'large'.repeat(4000),query,budget:2000});
    assert.equal(r.reason,'coverage');
    assert.equal(r.text,'');
    assert.equal(r.full,false);
  }
  assert.equal(selectEvidence({text:'😀123456',budget:1}).text,'');
  assert.equal(selectEvidence({text:'abc',budget:3}).full,true);
  assert.equal(selectEvidence({text:'a'.repeat(400001)}).reason,'oversize');
});
test('planning rates affect crossover, short documents preserve the full source',()=>{
  const data={query:'Compare the named sections',text:'x'.repeat(5080),budget:8000};
  assert.equal(policyFor({...data,ratio:0.05}).mode,'full');
  assert.equal(policyFor({...data,ratio:1}).mode,'ranked');
  assert.equal(policyFor({...data,text:'compact'}).mode,'full');
  assert.equal(policyFor({...data,budget:1000}).mode,'ranked');
  assert.equal(policyFor({...data,ratio:NaN}).cacheRatio,null);
  assert.equal(credits({input:171700,cached:171524,output:34}),1.78444);
  assert.equal(credits({input:9,cached:10,output:1}),null);
  assert.equal(credits({input:9,output:1}),null);
});
async function build(text,query,seen,provider='codex',options={}){
  const inputs={query,...prepareTurn([{name:'file.md',text,...options}],'',provider,null,query,true)};
  const task={provider,model:'gpt-6.3-astra',status:'completed',messages:[]};
  const p=new Planner({inputs,task,history:[],seen,signal:new AbortController().signal});
  const original=query+inputs.instructions;
  const bundle=await p.prepare(original);
  p.finish();
  return {mode:p.trace.policy.mode,trace:JSON.stringify(p.trace),original,bundle};
}
test('stable Codex scope only reuses a complete recently reattached snapshot, with on-demand access',async()=>{
  const text='workshop notes\n'.repeat(100),q='Review the notes',seen=new Map();
  const first=await build(text,q,seen);
  assert.equal(first.mode,'full');assert(!first.bundle);
  const second=await build(text,q,seen);
  assert.equal(second.mode,'reuse');
  assert.equal(JSON.parse(second.bundle.readMaterial({id:'M1',length:35})).text,text.slice(0,35));
  assert(!second.trace.includes('workshop notes'));
  assert(!second.bundle.prompt.includes('workshop notes'));
  assert.equal((await build(text+'x',q,seen)).mode,'full');
  assert.equal((await build(text,q,new Map())).mode,'full');
  assert.notEqual((await build(text,q,seen,'api')).mode,'reuse');
  assert.notEqual((await build(text,q,seen,'codex',{truncated:true})).mode,'reuse');
  assert.equal((await build(text,'请逐行检查全文',seen)).mode,'coverage');
});
test('400k document limit and bounded, explicitly recoverable coverage',async()=>{
  const text='abc sample record\n'.repeat(18000)+'Crescent has 907 reports';
  const r=await build(text,'How many reports for Crescent?',new Map());
  assert.equal(r.mode,'ranked');
  assert(r.bundle.prompt.length<r.original.length);
  assert(r.bundle.prompt.includes('907 reports'));
  assert(JSON.parse(r.bundle.readMaterial({id:'M1',offset:12345})).text===text.slice(12345,15345));
  assert.throws(()=>prepareTurn([{name:'x.md',text:'x'.repeat(400001)}],'','codex',null,'ask',true));
});
test('the backend never presents a provider-independent estimate as charged credits',()=>{
  class Local extends Workspace{save(){}}
  const task={id:'t',messages:[],provider:'codex',model:'gpt-6.3-astra',usage:{input:20000,cached:10000,output:100},status:'completed'};
  const w=new Local({history:{tasks:[task],cwd:process.cwd()},update(){}});
  w.activeId='t';assert.equal(w.getState().standardCredits,2.2);
  task.provider='agy';assert.equal(w.getState().standardCredits,null);
  task.provider='codex';task.status='interrupted';assert.equal(w.getState().standardCredits,null);
});

test('use complete paragraphs around short headings and return identical material with a prepared index',()=>{
  const {buildIndex}=require('../context-policy.cjs');
  const paragraph='巡护队在傍晚确认了湿地边界。'.repeat(16)+'下次入场是八月十日。';
  const document=['序言',...Array.from({length:22},(_,i)=>'第'+i+'份普通记录。'+'🙂普通林地盘点工作已经完成。'.repeat(12)),
    '海湾巡护安排',paragraph,'后记','沿途新建的步道开放了。'.repeat(15)];
  for(const sep of ['\n\n','\r\n \r\n']){
    const text=document.join(sep);
    const input={text,query:'海湾巡护安排的下次入场时间',budget:1580};
    const selected=selectEvidence(input);
    assert.equal(selected.paragraphs,true);
    assert.equal(selected.reason,'relevant');
    assert.ok(selected.text.includes(paragraph)&&selected.text.includes('海湾巡护安排'));
    assert(selected.text.isWellFormed()&&selected.text.length<=input.budget);
    assert.deepEqual(selected,selectEvidence(input,buildIndex(text)));
    let end=0;
    for(const hit of selected.spans){
      assert.ok(hit.offset>=end);
      end=hit.offset+hit.text.length;
      assert.equal(text.slice(hit.offset,end),hit.text);
    }
    assert(!selectEvidence({...input,query:'Question: where?\nA. sea\nB. 海湾'}).paragraphs);
    assert.equal(selectEvidence({...input,query:'逐段翻译海湾巡护安排'}).reason,'coverage');
  }
});
test('a single long relevant paragraph keeps its match even when shorter neighbors fit',()=>{
  const text=Array.from({length:16},(_,i)=>'part '+i+' '+
    (i===9?'filler word '.repeat(310)+'puffin nesting window: August 22. '+'filler word '.repeat(310):'generic topic '.repeat(20))).join('\n\n');
  const r=selectEvidence({text,query:'puffin nesting window',budget:1500});
  assert(!r.paragraphs);
  assert(r.text.includes('August 22.'));
  assert(r.text.length<=1500);
});

test('single-break Han prose keeps the full matching paragraph and exact source offsets',()=>{
  const query='蓝鹭港的采购验收日期是哪天？';
  for(const br of ['\r\n','\n']){
    const entry='蓝鹭港签订了餐饮供应合同，收货后须留存单据。'+'📍市区货运单据需存档一年。'.repeat(65)+'采购验收日期定在五月七日。';
    const rows=Array.from({length:18},(_,i)=>i===12?entry:'第'+i+'次讨论。'+'会议讨论了活动安排与会员权益。'.repeat(20));
    const text=rows.join(br);
    const a={text,query,budget:1400};
    const sel=selectEvidence(a);
    assert.equal(sel.paragraphs,true);
    assert.ok(sel.text.includes(entry));
    assert.ok(sel.text.length<=a.budget);
    for(const {offset,text:body} of sel.spans)assert.equal(text.slice(offset,offset+body.length),body);
    assert.deepEqual(sel,selectEvidence(a,require('../context-policy.cjs').buildIndex(text)));
    assert.equal(selectEvidence({...a,text:rows.join('\t'+br)}).paragraphs,undefined);
    assert.equal(selectEvidence({...a,text:rows.map(s=>s.slice(0,75)).join(br),budget:950}).paragraphs,undefined);
    assert.equal(selectEvidence({...a,query:'请逐段校对蓝鹭港的采购文档'}).reason,'coverage');
  }
});
