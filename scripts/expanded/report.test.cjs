'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {credits}=require('../../desktop/context-policy.cjs');
const {model}=require('./selection.json');
const {sanitize,total,stats,comparisons,intervals,validateControls}=require('./report.cjs');
const design={turnCount:()=>2,assigned:spec=>{
  const [id,arm,r]=spec.split('-');
  return {id,arm,rep:Number(r),position:arm==='off'?1:2};
}};
function sample(provider='codex',spec='Q2-off-1'){
  const tag=design.assigned(spec);
  const usage=provider==='codex'?{input:1200,cached:1000,output:15}:
    {input:90,cached:7200,output:420,total:510,responses:3,thinking:400};
  return {model:model[provider],...tag,done:true,answers:['private'],started:'never export',pass:false,checks:[true,false],
    rows:[1,2].map(turn=>({turn,ms:500,chars:1000,firstTextMs:400,usageEvents:3,readyMs:32,usage,tools:2,reads:1,
      hits:0,indexReuse:0,sha:'a'.repeat(64),policy:null,reason:null,credits:provider==='codex'?credits(usage):null}))};
}
test('exports counters without responses, prompts, file contents or timestamps',()=>{
  const r=sample();
  r.rows[1].secret='private';
  const s=sanitize(r,'codex','Q2-off-1',design);
  assert.doesNotMatch(JSON.stringify(s),/private|never export/);
  const t=total(s);
  assert.equal(t.credits,.13);
  assert.equal(t.coldStartCredits,.32);
  assert.equal(total({...s,arm:'restart'}).coldStartCredits,.51);
  assert.equal(t.fresh,400);
  assert.equal(t.tokens,2430);
  assert.equal(t.correct,1);
  assert.equal(t.checks,2);
  assert.equal(t.passed,0);
});
test('Google telemetry can report more cache reads than input and has no invented credits',()=>{
  const t=total(sanitize(sample('agy'),'agy','Q2-off-1',design));
  assert.equal(t.tokens,1020);
  assert.equal(t.cached,14400);
  assert.equal(t.thinking,800);
  assert.equal(t.responses,6);
  assert(!('credits' in t||'fresh' in t));
});
test('reject incomplete, impossible, mislabelled, or repriced runs',()=>{
  for(const mutate of [r=>r.rows.pop(),r=>r.rows[1].turn=1,r=>r.model='incorrect',r=>r.rows[0].credits=.001,
    r=>r.done=false,r=>r.pass=true,r=>r.rows[0].usage.cached=1300,r=>r.rows[1].sha='unknown',
    r=>r.rows[0].ms=2,r=>r.rows[0].reads=10,r=>r.checks.push(false)]){
    const r=sample();mutate(r);
    assert.throws(()=>sanitize(r,'codex','Q2-off-1',design));
  }
});
test('aggregate paired times, not percentages, keep repeated trials together in intervals',()=>{
  const set=[];
  for(const id of ['Q1','Q2'])for(const rep of [1,2])for(const arm of ['off','on']){
    const spec=[id,arm,rep].join('-');
    const r=sample('codex',spec);
    if(arm==='off')for(const row of r.rows)row.ms=rep===1?500:1500;
    set.push(sanitize(r,'codex',spec,design));
  }
  const pairs=comparisons(set,'codex');
  const summary=stats(pairs,500);
  assert.equal(summary.pairs,4);
  assert.equal(summary.cases,2);
  assert.equal(summary.left.ms,8000);
  assert.equal(summary.right.ms,4000);
  assert.equal(summary.savings.ms,50);
  assert.equal(summary.faster,2);
  assert.equal(summary.fewerTokens,0);
  assert.equal(summary.fewerCredits,0);
  const priced=pairs.map(p=>structuredClone(p));
  priced[0].left.credits+=.00001;
  priced[1].left.credits+=Number.EPSILON;
  assert.equal(stats(priced).fewerCredits,1);
  assert.deepEqual(summary.interval.ms,[50,50]);
  assert.deepEqual(summary.interval.qualityPoints,[0,0]);
  assert.equal(summary.sharedMix.saving,0);
  assert.equal(intervals([]),null);
  assert.equal(intervals(pairs.slice(0,2)),null);
  assert.throws(()=>comparisons(set.slice(0,-1),'codex'));
});
test('unmodified controls must fail all new tests and pass all regressions',()=>{
  const ctrl={exit:1,new:0,regression:3,expectedNew:2,expectedRegression:3,applied:false,containerMs:900,pass:false};
  const check=c=>validateControls({W1:c},[],{lines:['W1']});
  check(ctrl);
  for(const bad of [{pass:true},{exit:2},{regression:2},{new:1},{applied:true}]){
    assert.throws(()=>check({...ctrl,...bad}));
  }
});

test('six-file conversations require both the right answer and the supporting sources for each question',()=>{
  const {grade}=require('./briefs.cjs');
  const turns=[{answer:'no',slots:[1,3]},{answer:'yes',slots:[1,5]}];
  const spec='N1-off-1';
  const record=sample('codex',spec);
  Object.assign(record,grade(turns,['yes M3 M1','YES M1 M1']));
  const t=total(sanitize(record,'codex',spec,design));
  assert.deepEqual([t.labels,t.sources,t.correct,t.checks,t.passed],[1,1,0,2,0]);
  Object.assign(record,grade(turns,['NO M1 M3','YES M5 M1']));
  const good=total(sanitize(record,'codex',spec,design));
  assert.deepEqual([good.labels,good.sources,good.correct,good.passed],[2,2,2,1]);
  record.checks.extra=true;
  assert.throws(()=>sanitize(record,'codex',spec,design));
});

test('count verified tool predictions once and keep warmup totals cumulative across turns',()=>{
  const nav=require('./navigation.cjs');
  const spec='W10051-on-1';
  const r=sample('codex',spec);
  Object.assign(r,nav.assigned(spec),{pass:false,checks:{applied:false,pass:false}});
  for(const row of r.rows){
    row.navigation={attempted:1,completed:1,failed:0,bytes:1296,reads:1,searched:1,listed:0,errors:0,other:0,
      hits:Number(row.turn===1),joined:0,cache:Number(row.turn===2),direct:0,content:'private'};
  }
  const saved=sanitize(r,'codex',spec,nav);
  assert.doesNotMatch(JSON.stringify(saved),/private/);
  const t=total(saved);
  assert.deepEqual([t.projectHits,t.projectCache,t.projectReads,t.projectAttempted,t.projectBytes],[1,1,2,1,1296]);
  r.rows[1].navigation.hits=1;
  r.rows[1].navigation.cache=0;
  assert.throws(()=>sanitize(r,'codex',spec,nav));
  r.rows[1].navigation.hits=0;
  assert.throws(()=>sanitize(r,'codex',spec,nav));
  r.rows[1].navigation.cache=1;
  r.rows[1].navigation.bytes=0;
  assert.throws(()=>sanitize(r,'codex',spec,nav));
});

test('table trial enforces the right tool manifest, filter counters and answer count',()=>{
  for(const provider of ['codex','agy'])for(const extra of [false,true]){
    const s=require('./tables.cjs').study(provider,extra);
    assert.equal(s.lines.length,6);
    for(const id of s.lines){
      const group=s.pair(id);
      assert.equal(group.length,provider==='codex'&&!extra?6:4);
      for(const spec of group){
        const r=sample(provider,spec);
        Object.assign(r,s.assigned(spec));
        r.checks=[false,true,true,true,false];
        const prior=r.arm==='plain',on=r.arm==='on';
        const calls=provider==='codex'&&!prior?1:0;
        r.rows=Array.from({length:5},(_,i)=>({...r.rows[0],turn:i+1,policy:on?'structured':null,
          ...(prior?{}:{tableCalls:calls,tableErrors:0})}));
        const data=sanitize(r,provider,spec,s);
        assert.equal(total(data).tableCalls,5*calls);
        assert.equal(total(data).correct,3);
        r.rows[0].tableErrors=2;
        assert.throws(()=>sanitize(r,provider,spec,s));
        r.rows[0].tableErrors=0;
        if(!calls){
          r.rows[0].tableCalls=1;assert.throws(()=>sanitize(r,provider,spec,s));r.rows[0].tableCalls=0;
        }
        r.rows[0].policy=on?null:'structured';
        assert.throws(()=>sanitize(r,provider,spec,s));
      }
    }
  }
});

test('Chinese question-level mean F1 differs from the perfect-answer rate',()=>{
  const s=require('./chinese.cjs');
  const runs=[];
  for(const id of ['Z22','Z55'])for(const spec of s.pair(id)){
    const x=sample('codex',spec);
    Object.assign(x,s.assigned(spec));
    const on=x.arm==='on';
    if(on)for(const a of x.rows)a.policy='incremental';
    x.f1=[1,on?.75:.25];
    runs.push(sanitize(x,'codex',spec,s));
    for(const invalid of [[1,2],[1,1],[1,NaN],[.1,.2],[1,'value'],[1]]){
      x.f1=invalid;
      assert.throws(()=>sanitize(x,'codex',spec,s));
    }
  }
  const {all,pinned,single}=require('./report.cjs').chineseResults(runs,100).codex;
  assert.deepEqual(all.f1,{left:62.5,right:87.5,points:25});
  assert.deepEqual(all.interval.f1Points,[25,25]);
  assert.equal(all.qualityPoints,0);
  assert.deepEqual(pinned,all);
  assert.equal(single,null);
});

test('meeting questions compare three independent arms and count exact text reuse separately',()=>{
  const s=require('./speech.cjs');
  const {speechResults}=require('./report.cjs');
  const {display}=require('./site.cjs');
  const runs=[];
  for(const id of ['M2','M3'])for(const spec of s.pair(id)){
    const x=sample('codex',spec);
    Object.assign(x,s.assigned(spec));
    const on=x.arm==='on',rank=x.arm==='rank';
    x.f1=[1,.25,.5,on?.75:rank?.5:0];
    x.checks=x.f1.map(v=>v===1);
    x.rows=Array.from({length:4},(_,i)=>{
      const usage={...x.rows[0].usage,input:on?1100:1200};
      return {...x.rows[0],turn:i+1,ms:on?450:500,usage,credits:credits(usage),
        policy:s.predict(x.arm)?'ranked':null,reason:on?'dialogue':null,
        ...(on?{sharedChars:i?120:0,includedChars:500}:{})};
    });
    const row=sanitize(x,'codex',spec,s);
    assert.deepEqual(sanitize(row,'codex',spec,s),row);
    runs.push(row);
    if(on){
      for(const [i,obj] of [[0,{sharedChars:1}],[1,{sharedChars:12001}],[1,{reason:'other'}],
        [1,{includedChars:null}],[2,{includedChars:-1}],[3,{policy:null}]]){
        const copy=structuredClone(x);
        Object.assign(copy.rows[i],obj);
        assert.throws(()=>sanitize(copy,'codex',spec,s));
      }
    }
  }
  const result=speechResults(runs,100);
  assert.equal(result.passed,true);
  assert.equal(result.versusOff.all.f1.points,18.75);
  const visible=display(result.versusRank.all);
  assert.equal(visible.f1.points,6.25);
  assert.equal(visible.right.withShared,12);
  assert.equal(visible.right.sharedChars,1440);
  assert.equal(visible.right.hits,0);
  assert.equal(visible.pairs,4);
  assert.equal(visible.interval.f1Points[0],6.25);
  for(const r of runs.filter(r=>r.arm==='on'))r.rows.forEach(a=>{a.ms=526;});
  assert.equal(speechResults(runs,0).passed,false);
  for(const r of runs.filter(r=>r.arm==='on')){
    r.rows.forEach(a=>{a.ms=450;});
    r.f1[3]=.4;
  }
  assert.equal(speechResults(runs,0).passed,false);
});

test('adoption rules use raw paired totals, correct units and available provider counters',()=>{
  const {decisions}=require('./report.cjs');
  const make=(values={})=>{
    const left={ms:100,tokens:90,credits:9,correct:5,tools:4};
    return {all:{left,right:{...left,ms:95,tokens:80,credits:8,tools:3,...values}}};
  };
  const current={
    tableCheck:{codex:make(),agy:make()},
    retained:{codex:{ordinary:make({tokens:93})},agy:{ordinary:make({credits:14})}},
    anchors:{agy:make()},pinAll:make().all,
    briefs:{codex:make({tokens:90}),agy:make({ms:103})},
    queryTool:make({tableCalls:2,tokens:94}),
    adjacent:make({requested:3,credits:13}),meetings:{passed:true}
  };
  const expected={codex:{articles:true,pin:true,tableCheck:true,tableTool:true,adjacent:true,meeting:true},
    agy:{articles:true,pin:true,tableCheck:true,repair:true,pinAll:true}};
  assert.deepEqual(decisions(current),expected);
  current.pinAll=make({ms:100}).all;
  assert.equal(decisions(current).agy.pin,true);
  assert.equal(decisions(current).agy.pinAll,false);
  current.tableCheck.codex=make({credits:9.02});
  current.tableCheck.agy=make({correct:4});
  current.retained.codex.ordinary=make({credits:9});
  current.retained.agy.ordinary=make({tokens:90});
  current.briefs.codex=make({correct:4});
  current.briefs.agy=make({tokens:91});
  current.anchors.agy=make({ms:100});
  current.queryTool=make({tableCalls:0});
  current.adjacent=make({requested:2,tools:4});
  current.meetings.passed=false;
  for(const row of Object.values(decisions(current)))assert(Object.values(row).every(v=>v===false));
});

test('Markdown recount retains regressions and distinguishes F1 from passed checks',()=>{
  const {reduction,score}=require('./overview.cjs');
  const row={left:{ms:120,checks:30,correct:19},right:{ms:144,checks:30,correct:17},interval:{ms:[-52,5.1234]}};
  assert.equal(reduction(row,'ms'),'-20.00% [-52.00, 5.12]');
  assert.equal(score(row),'19 → 17 / 30');
  assert.equal(score({...row,f1:{left:37.41,right:35.876}}),'37.41 → 35.88');
  assert.throws(()=>score({...row,left:{checks:31}}));
  assert.throws(()=>reduction(row,'credits'));
  assert.throws(()=>reduction({...row,left:{ms:0}},'ms'));
});

test('single-study checks keep all repetitions without a pilot or another provider',()=>{
  const {choose}=require('./compare.cjs');
  const {validateRouting}=require('./report.cjs');
  const primary=choose('primary','agy');
  const history=choose('history','codex');
  assert.equal(primary.lines.length,30);
  assert.equal(history.lines.length,22);
  assert.deepEqual(primary.providers,['agy']);
  assert.equal(choose('tables','codex').pair('U015').length,6);
  assert.equal(choose('tableCheck','codex').pair('V015').length,4);
  assert.equal(choose('tables','agy').pair('U015').length,4);
  for(const name of ['meetings','navigation','adjacent'])assert.throws(()=>choose(name,'agy'));
  assert.throws(()=>choose('unknown','codex'));
  assert.throws(()=>choose('toString','codex'));
  assert.throws(()=>choose('reading','unknown'));
  const native={id:'Q1',arm:'native',provider:'codex',rep:1,rows:[{sha:'x',hits:0,policy:null}]};
  const restart={...native,arm:'restart'};
  validateRouting('reading',[native,restart]);
  assert.throws(()=>validateRouting('reading',[native,{...restart,rows:[{...native.rows[0],sha:'y'}]}]));
  assert.throws(()=>validateRouting('primary',[{arm:'off',rows:[{policy:'ranked'}]}]));
  assert.throws(()=>validateRouting('retained',[{arm:'on',rows:[{reason:'not-pinned'}]}]));
});

test('paired outcomes use the same comparison, respect score changes and count the 1.5 boundary',()=>{
  const make=(a,b,ms,score)=>({
    id:'Z1',left:{checks:2,ms:10,tokens:100,credits:a,correct:1,f1Sum:1.25},
    right:{checks:2,ms,tokens:150,credits:b,correct:1,f1Sum:score}
  });
  const pairs=[make(.00002,.00003,9,1.5),make(.4,.3,9,1.25),make(.4,.3,9,1.24),
    make(.4,.3,10,1.9),make(0,.00001,7,1.8),make(.2,.29999,11,1.7)];
  const result=stats(pairs).outcomes;
  assert.deepEqual(result.credits,{fasterLowerNoLoss:1,positiveBase:5,atLeast150:1});
  assert.deepEqual(result.tokens,{fasterLowerNoLoss:0,positiveBase:6,atLeast150:6});
  for(const {left,right}of pairs){
    delete left.credits;delete right.credits;delete left.f1Sum;delete right.f1Sum;
    right.tokens=30;
  }
  pairs[0].right.correct=0;
  assert.deepEqual(stats(pairs).outcomes,{tokens:{fasterLowerNoLoss:3,positiveBase:6,atLeast150:0}});
});
