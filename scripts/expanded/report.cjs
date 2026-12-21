'use strict';
// Export an allowlist of counters from the private run folder. No model
// output, tool text, conversation IDs, credentials or workstation paths.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {lines,pair,turnCount,assigned}=require('./live.cjs');
const {model}=require('./selection.json');
const threads=require('./threads.cjs');
const repairs=require('./repair-study.cjs');
const navigation=require('./navigation.cjs');
const adjacent=require('./adjacent.cjs');
const shortProbe={...adjacent,lines:adjacent.lines.slice(0,4),pair:id=>adjacent.pair(id).filter(s=>s.endsWith('-1'))};
const isNavigation=design=>design.workspace===navigation.workspace;
const retained=require('./retained.cjs');
const briefs=require('./briefs.cjs');
const chinese=require('./chinese.cjs');
const speech=require('./speech.cjs');
const {study:tableStudy}=require('./tables.cjs');
const {articles}=require('./quality.json');
const additional=require('./quality-additional.json').articles;
const trials={lines,pair,assigned,turnCount};
const {credits}=require('../../desktop/context-policy.cjs');
const hash=s=>createHash('sha256').update(s).digest('hex');
const load=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const root=path.join(__dirname,'../..');
const folder=path.join(root,'docs');
const numeric=['turn','ms','chars','usageEvents','readyMs','tools','reads','hits','indexReuse'];
const keys=['input','output','cached'];
const counters=['attempted','completed','failed','bytes'];
const calls=['reads','searched','listed','errors','other','hits','joined','cache','direct'];
const navField=k=>'project'+k[0].toUpperCase()+k.slice(1);
const google=['responses','thinking','total'];
const count=n=>Number.isSafeInteger(n)&&n>=0;
const round=n=>Math.round(n*1e6)/1e6;
const sum=ns=>ns.reduce((a,b)=>a+b,0);
const median=ns=>{
  const sorted=ns.slice().sort((a,b)=>a-b);
  const i=Math.floor(ns.length/2);
  return ns.length?(sorted[i]+sorted[ns.length-1-i])/2:null;
};

function sanitize(r,provider,spec,design={assigned,turnCount}) {
  const tag=design.assigned(spec),g=provider==='agy';
  assert.equal(r.model,model[provider]);
  for(const k of Object.keys(tag))assert.equal(r[k],tag[k],spec);
  assert(r.done && typeof r.pass==='boolean',spec+' incomplete');
  const {id}=tag,n=design.turnCount(id);
  assert(r.rows.length===n||id.startsWith('T')&&!r.pass&&r.rows.length>0&&r.rows.length<n,spec);
  const rows=r.rows.map((row,i)=>{
    const out={};
    for(const k of numeric){assert(count(row[k]),spec+' '+k);out[k]=row[k];}
    assert.equal(out.turn,i+1);
    assert(out.ms>=out.readyMs&&out.ms>0&&out.reads<=out.tools);
    for(const k of ['firstTextMs','earlier','retained']){
      const v=row[k]??null;
      assert(v===null||count(v));
      out[k]=v;
    }
    assert(out.firstTextMs===null||out.firstTextMs<=out.ms);
    assert.match(row.sha,/^[a-f0-9]{64}$/);
    out.sha=row.sha;
    for(const k of ['policy','reason']){
      assert(row[k]===null||/^[a-z-]{1,24}$/.test(row[k]));
      out[k]=row[k];
    }
    out.usage={};
    for(const k of g?[...keys,...google]:keys){
      assert(count(row.usage[k]),spec+' '+k);
      out.usage[k]=row.usage[k];
    }
    // Google cache_read_tokens is a separate counter. It can exceed this turn’s input.
    if(!g)assert(out.usage.input>=out.usage.cached);
    out.credits=g?null:credits(out.usage);
    assert.equal(out.credits,row.credits);
    if(design.meetingStudy&&tag.arm==='on'){
      assert(count(row.sharedChars)&&count(row.includedChars));
      assert(row.sharedChars===0||row.reason==='dialogue'&&i>0&&row.sharedChars<=12000);
      assert(row.includedChars<=400000);
      out.sharedChars=row.sharedChars;
      out.includedChars=row.includedChars;
    }
    if(design.tableStudy){
      const prior=tag.arm==='plain';
      for(const k of ['tableCalls','tableErrors']){
        const value=row[k]??(prior?0:null);
        assert(count(value));
        if(g||prior)assert.equal(value,0);
        out[k]=value;
      }
      assert(out.tableErrors<=out.tableCalls&&out.tableCalls+out.reads<=out.tools);
      assert.equal(out.policy!==null,tag.arm==='on');
    }
    if(isNavigation(design)){
      const a=out.navigation={};
      for(const k of counters.concat(calls)){
        const value=row.navigation[k];
        assert(count(value),spec+' '+k);
        if(i&&counters.includes(k))assert(value>=r.rows[i-1].navigation[k]);
        a[k]=value;
      }
      assert.equal(a.completed+a.failed,a.attempted);
      assert.equal(a.reads,a.hits+a.joined+a.cache+a.direct);
      assert(a.reads<=out.reads&&a.reads+a.searched+a.listed+a.other<=out.tools);
      assert.equal(a.searched+a.listed+a.other+out.reads,out.tools);
      assert(a.errors>=out.reads-a.reads);
      if(design.offerContext){
        const q=out.search={};
        for(const key of ['requested','delivered','chars']){
          assert(count(row.search[key]));
          q[key]=row.search[key];
        }
        assert(q.requested<=a.searched&&q.delivered<=q.requested*4&&q.chars<=q.requested*3200);
        if(tag.arm==='off')assert.equal(q.requested+q.delivered+q.chars,0);
      }else if(tag.arm==='off')assert.equal(a.attempted+a.hits+a.joined+a.bytes,0);
    }
    return out;
  });
  if(isNavigation(design)){
    const last=rows.at(-1).navigation;
    assert(sum(rows.map(a=>a.navigation.hits+a.navigation.joined))<=last.completed);
  }
  const c=r.checks;
  if(id.startsWith('W')){
    assert(!Array.isArray(c)&&typeof c.applied==='boolean'&&r.pass===c.pass);
    if(c.applied){
      for(const k of ['new','expectedNew','regression','expectedRegression','exit','containerMs'])assert(count(c[k]));
      assert.equal(r.pass,c.exit===0&&c.new===c.expectedNew&&c.regression===c.expectedRegression);
    }else assert(!r.pass);
    assert(Object.keys(c).every(k=>['pass','applied','new','regression','expectedNew','expectedRegression','exit','containerMs'].includes(k)));
  }else{
    assert(Object.keys(c).length>0&&Object.values(c).every(v=>typeof v==='boolean'));
    assert.equal(r.pass,Object.values(c).every(Boolean),spec);
    if('SFLQUVZM'.includes(id[0]))assert(Array.isArray(c)&&c.length===n);
    else if(id[0]==='N')assert.deepEqual(Object.keys(c).sort(),Array.from({length:n},(_,i)=>['answer'+i,'source'+i]).flat().sort());
    else assert(!Array.isArray(c)&&Object.keys(c).every(k=>/^[a-zA-Z0-9_-]{1,36}$/.test(k)));
  }
  const out={provider,...tag,model:r.model,done:true,pass:r.pass,checks:c,rows};
  if(design.scoreF1){
    assert(Array.isArray(r.f1)&&r.f1.length===n);
    out.f1=r.f1.map((v,i)=>{
      assert(Number.isFinite(v)&&v>=0&&v<=1&&c[i]===(v===1));
      return v;
    });
    const predicted=design.predict?design.predict(tag.arm):tag.arm==='on';
    assert(rows.every(row=>predicted?row.policy!==null:row.policy===null));
  }
  return out;
}

function readRuns(dir,partial=false,design={lines,pair,assigned,turnCount}){
  const runs=[];
  for(const provider of design.providers||Object.keys(model))for(const id of design.lines){
    const block=[];
    for(const spec of design.pair(id)){
      const f=path.join(dir,provider,spec+'.json');
      if(partial&&!fs.existsSync(f))break;
      const r=load(f);
      if(partial&&(!r.done||typeof r.pass!=='boolean'))break;
      block.push(sanitize(r,provider,spec,design));
    }
    if(block.length===design.pair(id).length)runs.push(...block);
  }
  return runs;
}

function total(r) {
  const t={turns:r.rows.length,passed:Number(r.pass),checks:1,correct:Number(r.pass),
    ms:0,chars:0,readyMs:0,firstMs:0,firsts:0,usageEvents:0,tools:0,reads:0,hits:0,indexReuse:0,
    input:0,cached:0,output:0,tokens:0};
  if(Array.isArray(r.checks)){
    t.checks=r.checks.length;t.correct=r.checks.filter(Boolean).length;
  }
  if(r.f1)t.f1Sum=sum(r.f1);
  if(r.id[0]==='M'&&r.arm==='on'){
    t.sharedChars=sum(r.rows.map(x=>x.sharedChars));
    t.includedChars=sum(r.rows.map(x=>x.includedChars));
    t.withShared=sum(r.rows.map(x=>Number(x.sharedChars>0)));
    t.withDialogue=sum(r.rows.map(x=>Number(x.reason==='dialogue')));
  }
  if(r.id.startsWith('N')){
    const answers=r.rows.map((_,i)=>r.checks['answer'+i]);
    const sources=r.rows.map((_,i)=>r.checks['source'+i]);
    t.checks=answers.length;
    t.labels=answers.filter(Boolean).length;
    t.sources=sources.filter(Boolean).length;
    t.correct=answers.filter((v,i)=>v&&sources[i]).length;
  }
  if('UV'.includes(r.id[0])){
    t.tableCalls=sum(r.rows.map(x=>x.tableCalls));
    t.tableErrors=sum(r.rows.map(x=>x.tableErrors));
  }
  if(r.rows[0].navigation){
    for(const k of counters)t[navField(k)]=r.rows.at(-1).navigation[k];
    for(const k of calls)t[navField(k)]=sum(r.rows.map(x=>x.navigation[k]));
    if(r.rows[0].search){
      t.requested=sum(r.rows.map(x=>x.search.requested));
      t.excerpts=sum(r.rows.map(x=>x.search.delivered));
      t.neighborChars=sum(r.rows.map(x=>x.search.chars));
    }
  }
  const google=r.provider==='agy';
  if(google){t.responses=0;t.thinking=0;}
  else {t.fresh=0;t.credits=0;t.coldStartCredits=0;}
  for(const x of r.rows){
    for(const k of numeric)if(k!=='turn')t[k]+=x[k];
    if(x.firstTextMs!==null){t.firstMs+=x.firstTextMs;t.firsts++;}
    for(const k of keys)t[k]+=x.usage[k];
    if(!google)t.fresh+=x.usage.input-x.usage.cached;
    if(google){
      t.thinking+=x.usage.thinking;t.responses+=x.usage.responses;
      t.tokens+=x.usage.total;
    }else{
      t.tokens+=x.usage.input+x.usage.output;t.credits+=x.credits;
      // Sensitivity only. Reprice first input in each new client thread
      // as uncached. Restart/focus arms start a new thread on every question.
      const fresh=x.turn===1||r.arm==='restart'||r.arm==='focus';
      t.coldStartCredits+=x.credits+(fresh?x.usage.cached*190/1e6:0);
    }
  }
  return t;
}

function comparisons(runs,provider,history=false,before='off',after='on'){
  const sel=runs.filter(r=>r.provider===provider&&r.id.startsWith('L')===history);
  const output=[];
  for(const a of sel.filter(r=>r.arm===before)){
    const b=sel.find(r=>r.id===a.id&&r.rep===a.rep&&r.arm===after);
    assert(b&&a.position!==b.position);
    const left=total(a),right=total(b);
    assert.equal(left.checks,right.checks);
    const sameCount=a.rows.length===b.rows.length;
    output.push({id:a.id,rep:a.rep,first:a.position<b.position,sameCount,
      identical:sameCount&&a.rows.every((row,i)=>row.sha===b.rows[i].sha),
      left,right});
  }
  return output;
}

function combine(rows){
  return Object.fromEntries(Object.keys(rows[0]).map(k=>[k,round(sum(rows.map(r=>r[k])))]));
}
function saving(a,b){return a>0?round(100*(1-b/a)):null;}

// Cluster at source ID, stratified by suite. The two repetitions travel
// together. Intervals describe this small workload mix, not a population.
function intervals(rows,draws=10000){
  if(!draws||new Set(rows.map(p=>p.id)).size<2)return null;
  const groups=new Map();
  for(const row of rows){
    const suite=row.id[0];
    const cases=groups.get(suite)||new Map();
    const block=cases.get(row.id)||[];
    block.push(row);
    cases.set(row.id,block);
    groups.set(suite,cases);
  }
  const strata=[...groups.values()].map(g=>[...g.values()]);
  const dims=['ms','tokens',...('credits' in rows[0].left?['credits']:[]),'correct'];
  if('f1Sum' in rows[0].left)dims.push('f1Sum');
  const distributions=dims.map(()=>[]);
  let seed=0x7ae15b32;
  for(let draw=0;draw<draws;draw++){
    const a=dims.map(()=>0),b=dims.map(()=>0);
    let n=0;
    for(const stratum of strata)for(let j=0;j<stratum.length;j++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      for(const {left,right} of stratum[Math.floor((seed/4294967296)*stratum.length)]){
        n+=left.checks;
        for(let i=0;i<dims.length;i++){a[i]+=left[dims[i]];b[i]+=right[dims[i]];}
      }
    }
    for(let i=0;i<dims.length;i++)distributions[i].push((dims[i]==='correct'||dims[i]==='f1Sum')?round((b[i]-a[i])*100/n):saving(a[i],b[i]));
  }
  return Object.fromEntries(dims.map((k,i)=>{
    const d=distributions[i].sort((a,b)=>a-b);
    return [k==='correct'?'qualityPoints':k==='f1Sum'?'f1Points':k,[d[Math.floor(draws*.025)],d[Math.ceil(draws*.975)-1]]];
  }));
}

// Reprice both sides at the pair's mean observed cached-input share.
// No claim about the provider serving a different cache or entitlement.
function sharedMix(pairs){
  if(!pairs.length||!('credits' in pairs[0].left))return null;
  let a=0,b=0;
  for(const {left,right} of pairs){
    if(!left.input||!right.input)return null;
    const share=(left.cached/left.input+right.cached/right.input)/2;
    const at=t=>(t.input*(200-190*share)+t.output*1000)/1e6;
    a+=at(left);b+=at(right);
  }
  return {left:round(a),right:round(b),saving:saving(a,b)};
}

// Descriptive, within-pair outcomes. These do not change the adoption
// rules. Compare integral microcredits at the rate used by the collector
// so an exact 1.5 ratio is counted even with binary floating-point inputs.
function pairedOutcomes(pairs,field){
  const result={fasterLowerNoLoss:0,positiveBase:0,atLeast150:0};
  const units=value=>field==='credits'?Math.round(value*1e6):value;
  for(const {left,right} of pairs){
    const a=units(left[field]),b=units(right[field]);
    if(a>0){
      result.positiveBase++;
      if(2*b>=3*a)result.atLeast150++;
    }
    const quality=r=>r.f1Sum??r.correct;
    if(b<a&&right.ms<left.ms&&quality(right)*left.checks>=quality(left)*right.checks){
      result.fasterLowerNoLoss++;
    }
  }
  return result;
}

function stats(pairs,draws=0){
  if(!pairs.length)return null;
  const a=combine(pairs.map(p=>p.left)),b=combine(pairs.map(p=>p.right));
  const savings=Object.fromEntries(['ms','tokens','input','cached','output','tools','reads','chars',
    ...('credits'in a?['credits','fresh','coldStartCredits']:['responses'])].map(k=>[k,saving(a[k],b[k])]));
  const f1='f1Sum' in a?{f1:{
    left:round(100*sum(pairs.map(p=>p.left.f1Sum))/a.checks),
    right:round(100*sum(pairs.map(p=>p.right.f1Sum))/b.checks),
    points:round(100*sum(pairs.map(p=>p.right.f1Sum-p.left.f1Sum))/a.checks)
  }}:{};
  return {cases:new Set(pairs.map(p=>p.id)).size,pairs:pairs.length,...f1,
    outcomes:{tokens:pairedOutcomes(pairs,'tokens'),...('credits' in a?{credits:pairedOutcomes(pairs,'credits')}:{})},
    faster:pairs.filter(p=>p.left.ms>p.right.ms).length,
    fewerTokens:pairs.filter(p=>p.left.tokens>p.right.tokens).length,
    ...('credits' in a?{fewerCredits:pairs.filter(p=>round(p.left.credits)>round(p.right.credits)).length}:{}),
    improved:pairs.filter(p=>p.left.correct<p.right.correct).length,
    regressed:pairs.filter(p=>p.left.correct>p.right.correct).length,
    medianMsSaved:median(pairs.map(p=>p.left.ms-p.right.ms)),left:a,right:b,savings,sharedMix:sharedMix(pairs),
    qualityPoints:round(100*(b.correct-a.correct)/a.checks),interval:intervals(pairs,draws)};
}
function breakdown(pairs,draws){
  return {
    all:stats(pairs,draws),
    suites:Object.fromEntries([...new Set(pairs.map(p=>p.id[0]))].map(k=>[k,stats(pairs.filter(p=>p.id[0]===k),draws)])),
    bothPass:stats(pairs.filter(p=>p.left.passed&&p.right.passed),draws),
    sameTurns:stats(pairs.filter(p=>p.sameCount)),
    sameQuality:stats(pairs.filter(p=>p.left.correct===p.right.correct)),
    samePrompts:stats(pairs.filter(p=>p.identical)),
    changedPrompts:stats(pairs.filter(p=>p.sameCount&&!p.identical)),
    shorterOrLonger:stats(pairs.filter(p=>!p.sameCount)),
    leftFirst:stats(pairs.filter(p=>p.first)),rightFirst:stats(pairs.filter(p=>!p.first)),
    rep1:stats(pairs.filter(p=>p.rep===1)),rep2:stats(pairs.filter(p=>p.rep===2))
  };
}
function overview(runs,draws=10000){
  return Object.fromEntries(Object.keys(model).map(provider=>[provider,{
    main:breakdown(comparisons(runs,provider),draws),
    recentToFocus:breakdown(comparisons(runs,provider,true),draws),
    widerToFocus:breakdown(comparisons(runs,provider,true,'wide'),draws),
    recentToWider:breakdown(comparisons(runs,provider,true,'off','wide'),draws)
  }]));
}
function show(runs){
  const results=overview(runs,0);
  for(const [provider,{main,recentToFocus,widerToFocus}] of Object.entries(results)){
    for(const [k,r] of Object.entries({...main.suites,all:main.all,same:main.samePrompts,pass:main.bothPass,recentToFocus,widerToFocus})){
      const s=r?.all||r;
      if(s?.pairs)console.log(provider,k,s.pairs,'faster',s.faster,'correct',s.left.correct,s.right.correct,
        '/',s.left.checks,'saved % ms/tokens/credits',...[s.savings.ms,s.savings.tokens,s.savings.credits].map(n=>n?.toFixed(2)??'-'));
    }
  }
}



function articleResults(runs,draws,pinned){
  const hard=new Map([...articles,...additional].map(a=>[a.id,a.hard]));
  const select=test=>runs.map(r=>{
    const keep=i=>test(i,hard.get(r.id));
    const rows=r.rows.filter((_,i)=>keep(i)),checks=r.checks.filter((_,i)=>keep(i));
    assert(rows.length===checks.length&&rows.length>0);
    return {...r,checks,rows,pass:checks.every(Boolean)};
  });
  const follow=select(i=>i>0);
  const first=select(i=>i===0);
  const difficult=select((i,flags)=>flags[i]);
  return Object.fromEntries((pinned?retained.providers:Object.keys(model)).filter(p=>runs.some(r=>r.provider===p)).map(provider=>{
    const compare=(a,b)=>({
      ...breakdown(comparisons(runs,provider,false,a,b),draws),
      first:stats(comparisons(first,provider,false,a,b),draws),
      follow:stats(comparisons(follow,provider,false,a,b),draws),
      hard:stats(comparisons(difficult,provider,false,a,b),draws)
    });
    if(pinned==='additional')return [provider,compare('off','on')];
    if(pinned)return [provider,{
      ordinary:compare('off','on'),ranked:compare('rank','on'),oldPolicy:compare('off','rank')
    }];
    return [provider,{
      restart:compare('native','restart'),focus:compare('native','focus'),
      restartToFocus:compare('restart','focus')
    }];
  }));
}

function readingResults(runs,draws=10000){return articleResults(runs,draws,false);}
function pinnedResults(runs,draws=10000){return articleResults(runs,draws,true);}

function shorterResults(runs,draws=10000){return articleResults(runs,draws,'additional');}
function repairResults(runs,draws=10000,provider='codex'){
  const pairs=comparisons(runs,provider);
  const old=trials.lines.filter(id=>id.startsWith('W'));
  return {
    ...breakdown(pairs,draws),
    previous:stats(pairs.filter(p=>old.includes(p.id)),draws),
    additional:stats(pairs.filter(p=>!old.includes(p.id)),draws)
  };
}

function speechResults(runs,draws=10000){
  const versusRank=breakdown(comparisons(runs,'codex',false,'rank','on'),draws);
  const versusOff=breakdown(comparisons(runs,'codex'),draws);
  const {savings,f1}=versusRank.all;
  const reductions=[savings.ms,savings.tokens,savings.credits];
  const passed=f1.points>=0&&reductions.filter(n=>n>0).length>=2&&reductions.every(n=>n>=-5);
  return {versusRank,versusOff,passed};
}
function chineseResults(runs,draws=10000){
  return Object.fromEntries(chinese.providers.filter(p=>runs.some(r=>r.provider===p)).map(p=>{
    const paired=comparisons(runs,p);
    return [p,{all:stats(paired,draws),single:stats(paired.filter(t=>t.left.turns===1),draws),
      pinned:stats(paired.filter(t=>t.left.turns>1),draws)}];
  }));
}

const revisions=Object.freeze({
  meetingControl:'ce1b22f',meetingCandidate:'6dbef9b',
  primary:'ca5a578',afterGraderAmendment:'99b7d87',reading:'cd1a2ea',anchors:'c3f7f79',retained:'a6e2d88',shorter:'1ed6033',pinnedGoogleDesign:'0a330b4',pinnedGoogle:'baa6ea7',anchorsGoogle:'c2e022e',briefs:'c2ef05d',navigation:'f848398',adjacent:'ed51d4a',chinese:'ecce301',tableCheck:'9c10655',tables:'c33658f',tablesNoQuery:'4871a5a'
});
const idsOf=design=>(design.providers||Object.keys(model)).flatMap(provider=>
  design.lines.flatMap(id=>design.pair(id).map(spec=>[provider,spec])));

function validateRuns(list,design){
  const ids=idsOf(design);
  assert.equal(list.length,ids.length);
  const result=list.map((r,i)=>sanitize(r,...ids[i],design));
  assert.deepEqual(result,list);
  return result;
}

function controlsFor(dir,design){
  const ids=design.lines.filter(id=>id.startsWith('W'));
  return Object.fromEntries(ids.map(id=>[id,load(path.join(dir,'control-'+id+'.json'))]));
}

function validateControls(controls,runs,design){
  assert.deepEqual(Object.keys(controls),design.lines.filter(id=>id.startsWith('W')));
  for(const [id,c] of Object.entries(controls)){
    assert.deepEqual(Object.keys(c).sort(),['applied','containerMs','exit','expectedNew','expectedRegression','new','pass','regression']);
    assert(c.exit===1&&c.new===0&&c.regression===c.expectedRegression);
    assert.equal(c.pass,false);
    assert.equal(c.applied,false);
    for(const k of ['expectedNew','expectedRegression','containerMs'])assert(count(c[k])&&c[k]>0);
    for(const r of runs.filter(r=>r.id===id&&r.checks.applied)){
      assert.equal(r.checks.expectedNew,c.expectedNew);
      assert.equal(r.checks.expectedRegression,c.expectedRegression);
      assert(r.checks.new<=c.expectedNew&&r.checks.regression<=c.expectedRegression);
    }
  }
}

function pilotSummary(base){
  return Object.fromEntries(Object.keys(model).map(provider=>{
    const completed=pair('T14').map(spec=>load(path.join(base,'pilot-'+provider,spec+'.json')));
    for(const r of completed)assert(r.id==='T14'&&r.done&&r.model===model[provider]);
    const sums=combine(completed.map(r=>total({...r,provider})));
    return [provider,{runs:completed.length,turns:sums.turns,ms:sums.ms,tokens:sums.tokens}];
  }));
}

function neighborDesign(data){
  return data.length===8?shortProbe:adjacent;
}
// Publication boundary for 0.12. Do not infer missing arms or let a
// partially scored study contribute to any estimate or adoption decision.
const complete=['codex'];
const published=d=>({...d,providers:complete});
function gather(base){
  const main=path.join(base,'bench'),anchors=path.join(base,'anchors');
  const dir=path.join(base,'adjacent');
  const used=readRuns(dir,false,shortProbe).some(r=>total(r).requested);
  const probe=used?adjacent:shortProbe;
  return {revisions,
    excludedPilots:pilotSummary(base),
    controls:controlsFor(main,trials),
    anchorControls:controlsFor(anchors,repairs),
    adjacentControls:controlsFor(dir,probe),
    adjacent:readRuns(dir,false,probe),
    navigationControls:controlsFor(path.join(base,'navigation'),navigation),
    navigation:readRuns(path.join(base,'navigation'),false,navigation),
    primary:readRuns(main,false,trials),
    tableCheck:Object.fromEntries(complete.map(p=>[p,readRuns(path.join(base,'databench'),false,tableStudy(p,true))])),
    tables:Object.fromEntries(complete.map(p=>[p,readRuns(path.join(base,'databench'),false,tableStudy(p))])),
    briefs:readRuns(path.join(base,'briefs'),false,briefs),
    meetings:readRuns(path.join(base,'meetings'),false,speech),
    chinese:readRuns(path.join(base,'chinese'),false,published(chinese)),
    reading:readRuns(path.join(base,'reading'),false,published(threads)),
    retained:readRuns(path.join(base,'retained'),false,published(retained)),
    shorter:readRuns(path.join(base,'shorter'),false,published(retained.additional)),
    anchors:readRuns(anchors,false,repairs)};
}

function validateRouting(name,runs){
  if(name==='navigation'||name==='adjacent')assert(comparisons(runs,'codex').every(p=>p.identical));
  if(name==='briefs')for(const r of runs)assert(r.rows.every(q=>(q.policy===null)===(r.arm==='off')));
  if(name==='reading')for(const r of runs){
    assert(r.rows.every(q=>q.policy===null&&q.hits===0));
    if(r.arm==='native'){
      const restart=runs.find(b=>b.provider===r.provider&&b.id===r.id&&b.rep===r.rep&&b.arm==='restart');
      assert.equal(r.rows[0].sha,restart.rows[0].sha);
    }
  }
  if(name==='retained'||name==='shorter')for(const r of runs){
    assert(Object.hasOwn(model,r.provider));
    if(r.arm==='off')assert(r.rows.every(q=>q.policy===null));
    if(r.arm==='rank')assert(r.rows.every(q=>q.reason!=='pinned'));
    if(r.arm==='on')assert.equal(r.rows[0].reason,'pinned');
  }
  if(name==='anchors')for(const r of runs){
    assert(repairs.providers.includes(r.provider)&&r.id.startsWith('W'));
    if(r.arm==='off')assert(r.rows.every(q=>q.policy===null));
  }
  if(name==='primary'||name==='history')for(const r of runs)if(r.arm!=='on')assert(r.rows.every(q=>q.policy===null));
}

function validate(raw){
  assert.deepEqual(Object.keys(raw).sort(),['adjacent','adjacentControls','anchorControls','anchors','briefs','chinese','controls','excludedPilots','meetings','navigation','navigationControls','primary','reading','retained','revisions','shorter','tableCheck','tables']);
  assert.deepEqual(raw.revisions,revisions);
  assert.deepEqual(Object.keys(raw.excludedPilots),Object.keys(model));
  for(const pilot of Object.values(raw.excludedPilots)){
    assert.deepEqual(Object.keys(pilot).sort(),['ms','runs','tokens','turns']);
    assert.equal(pilot.runs,4);
    assert(Object.values(pilot).every(n=>count(n)&&n>0));
  }
  validateRuns(raw.primary,trials);
  assert.deepEqual(Object.keys(raw.tableCheck),complete);
  for(const p of complete)validateRuns(raw.tableCheck[p],tableStudy(p,true));
  assert.deepEqual(Object.keys(raw.tables),complete);
  for(const p of complete)validateRuns(raw.tables[p],tableStudy(p));
  validateRuns(raw.briefs,briefs);
  validateRuns(raw.meetings,speech);
  validateRuns(raw.chinese,published(chinese));
  validateRuns(raw.reading,published(threads));
  validateRuns(raw.retained,published(retained));
  validateRuns(raw.shorter,published(retained.additional));
  validateRuns(raw.anchors,repairs);
  validateRuns(raw.navigation,navigation);
  validateControls(raw.navigationControls,raw.navigation,navigation);
  const which=neighborDesign(raw.adjacent);
  validateRuns(raw.adjacent,which);
  validateControls(raw.adjacentControls,raw.adjacent,which);
  const used=raw.adjacent.some(r=>r.rep===1&&shortProbe.lines.includes(r.id)&&total(r).requested);
  assert.equal(used,which===adjacent);
  validateControls(raw.controls,raw.primary,trials);
  validateControls(raw.anchorControls,raw.anchors,repairs);
  for(const name of ['primary','anchors','briefs','navigation','adjacent','reading','retained','shorter'])validateRouting(name,raw[name]);
}

// Apply the written comparisons to the complete pairs, including failures.
// Report availability separately from effect size and clustered intervals.
// No client code reads this file or changes behavior between requests.
function decisions(results) {
  const gates={};
  for(const p of Object.keys(model)){
    const priced=p==='codex';
    const fields=results.tableCheck[p]?.all, pin=results.retained[p]?.ordinary.all;
    const news=results.briefs[p].all;
    const accurate=pair=>pair.right.correct>=pair.left.correct;
    const lower=(pair,key)=>pair.right[key]<pair.left[key];
    const fasterAndSmaller=pair=>accurate(pair)&&lower(pair,'ms')&&lower(pair,'tokens');
    const real=gates[p]={
      articles:accurate(news)&&news.right.tokens<=news.left.tokens,
      ...(pin&&{pin:accurate(pin)&&lower(pin,'ms')&&lower(pin,priced?'credits':'tokens')}),
      ...(fields&&{tableCheck:fasterAndSmaller(fields)&&(!priced||fields.right.credits<=fields.left.credits)})
    };
    if(priced){
      const query=results.queryTool.all, context=results.adjacent.all;
      real.tableTool=query.right.tableCalls>0&&accurate(query)&&(lower(query,'ms')||lower(query,'tokens'));
      real.adjacent=context.right.requested>0&&fasterAndSmaller(context)&&lower(context,'tools');
      real.meeting=results.meetings.passed;
    } else {
      real.repair=fasterAndSmaller(results.anchors[p].all);
      if(results.pinAll)real.pinAll=fasterAndSmaller(results.pinAll);
    }
  }
  return gates;
}

function summary(raw,draws=10000){
  validate(raw);
  const all=[...raw.primary,...raw.reading,...raw.anchors,...raw.retained,...raw.shorter,
    ...raw.briefs,...raw.chinese,...raw.meetings,...raw.navigation,...raw.adjacent,...Object.values(raw.tables).flat(),...Object.values(raw.tableCheck).flat()];
  const results={
    sha256:hash(JSON.stringify(raw)+'\n'),draws,
    runs:all.length,turns:sum(all.map(r=>r.rows.length)),
    tables:Object.fromEntries(complete.map(p=>[p,breakdown(comparisons(raw.tables[p],p),draws)])),
    tableCheck:Object.fromEntries(complete.map(p=>[p,breakdown(comparisons(raw.tableCheck[p],p),draws)])),
    queryTool:breakdown(comparisons(raw.tables.codex,'codex',false,'plain','off'),draws),
    chinese:chineseResults(raw.chinese,draws),
    meetings:speechResults(raw.meetings,draws),
    results:overview(raw.primary,draws),reading:readingResults(raw.reading,draws),
    briefs:Object.fromEntries(briefs.providers.map(p=>[p,breakdown(comparisons(raw.briefs,p),draws)])),
    navigation:breakdown(comparisons(raw.navigation,'codex'),draws),
    adjacent:breakdown(comparisons(raw.adjacent,'codex'),draws),
    anchors:Object.fromEntries(repairs.providers.map(p=>[p,repairResults(raw.anchors,draws,p)])),
    retained:pinnedResults(raw.retained,draws),shorter:shorterResults(raw.shorter,draws),
    // The Google replication requires the aggregate across all ten articles.
    // Reuse the 20 existing off/on pairs. The rank-only arm stays separate.
    pinAll:complete.includes('agy')?stats(comparisons([...raw.retained,...raw.shorter],'agy'),draws):null
  };
  return {...results,gates:decisions(results)};
}
function main(){
  const [arg]=process.argv.slice(2);
  const check=arg==='--check';
  assert(check||arg==='--export','Use --export inside a private completed study directory, or --check for the release data.');
  const top=check?folder:process.cwd();
  assert(check||!path.resolve(top).startsWith(path.resolve(root)+path.sep)&&path.resolve(top)!==path.resolve(root));
  const details=path.join(top,'expanded-turns.json'),statsFile=path.join(top,'expanded-summary.json');
  const data=check?load(details):gather(top);
  const results=summary(data);
  if(check){
    assert.equal(hash(fs.readFileSync(details,'utf8').replaceAll('\r\n','\n')),results.sha256);
    assert.deepEqual(load(statsFile),results);
  }else{
    assert(!fs.existsSync(details)&&!fs.existsSync(statsFile));
    fs.writeFileSync(details,JSON.stringify(data)+'\n',{flag:'wx'});
    fs.writeFileSync(statsFile,JSON.stringify(results)+'\n',{flag:'wx'});
  }
  console.log(results.runs,'conversations /',results.turns,'turns (excluding the amended pilots)');
  show(data.primary);
}
if(require.main===module)main();
module.exports={validateRouting,shortProbe,readRuns,sanitize,decisions,speechResults,chineseResults,overview,stats,comparisons,total,show,summary,sharedMix,readingResults,pinnedResults,shorterResults,repairResults,
  validateRuns,validateControls,controlsFor,pilotSummary,gather,validate,breakdown,intervals};
