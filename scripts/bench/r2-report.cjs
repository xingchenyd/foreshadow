'use strict';
// Only controlled fixture ids and numeric counters may cross the public boundary.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {cases}=require('./transfer-fixtures.cjs');
const {sequence}=require('./transfer.cjs');
const {packing}=require('./probes.cjs');
const repairs=require('./repair-cases.cjs').cases();
const {parseRules,verify}=require('../../desktop/verification.cjs');
const {pack}=require('../../desktop/source-pack.cjs');
const {inspect}=require('../../desktop/delivery.cjs');
const providers=['codex','agy'];
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const root=path.resolve(__dirname,'../..');
const out=path.join(root,'docs/agent-v2/r2-trials.json'),site=path.join(root,'site/r2-data.js');
const publicIds=['011','015','016','018','024','028'];
const digest='835b8d1192df7d6b9b11498101d8ea46935547b36cb4c79ea8798c3813c6c2b2';
const sourceHash=createHash('sha256').update(fs.readFileSync(path.join(__dirname,'transfer-fixtures.cjs'),'utf8').replace(/\r\n/g,'\n').trimEnd()+'\n\r\n').digest('hex');
const schedules={
  public:['public','r1','r2'],transfer:['test','r1','r2'],learn:['test','cold','r2'],
  series:['test','cold','sequence'],repair:['repair','review','gated'],packing:['packing','raw','packed']
};
function receipt(row,provider,arm,id,kind,pass){
  assert.equal(row.provider,provider);
  assert.equal(row.arm,arm);
  assert.equal(row.id,id);
  if(row.sent.length)assert.equal(row.model,provider==='codex'?'gpt-6.3-astra':'gemini-4-neon-xhigh');
  return {provider,kind,id,arm:arm==='v2'?'r1':arm,pass,ms:row.ms,tokens:row.tokens,
    cached:row.cached??null,credits:row.credits??null,sends:row.sent.length,
    chars:row.sent.reduce((s,x)=>s+x.chars,0),reads:row.reads||0};
}
function durationAmbiguity(row,t){
  if(!['bakery','pressroom'].includes(t.project)||row.passed)return false;
  try{
    const v=JSON.parse(row.artifacts['result.json']);
    if(typeof v.finish!=='string'||!/^\d+$/.test(v.finish))return false;
    v.finish=Number(v.finish);
    return t.accept({valid:row.valid,artifacts:{'result.json':JSON.stringify(v)}},row.reads);
  }catch{return false;}
}
function load(base){
  assert.equal(sourceHash,digest);
  const results=[],bench=read(path.join(base,'scores.json'));
  assert.equal(bench.commit,'b8d89634c6f445fcc68ceb6744a59bef6cdf4863');
  assert.equal(bench.rows.length,24);
  for(const provider of providers){
    for(const row of bench.rows.filter(r=>r.provider===provider)){
      const item=receipt(row,provider,row.arm,row.id,'public',row.success);
      results.push({...item,id:item.id.split('-')[0],score:row.score});
    }
    const frozen={};
    for(const lane of ['transfer','sequence']){
      const order=lane==='transfer'?sequence(provider):cases().filter(t=>t.split==='test').map(t=>({t,arm:'sequence'}));
      let previous=frozen.r2;
      for(const [i,{t,arm}] of order.entries()){
        const name=String(i).padStart(2,'0')+(lane==='transfer'?'-'+arm:'')+'.json';
        const r=read(path.join(base,lane,provider,name));
        assert.equal(r.order,i);assert.equal(r.digest,digest);assert.equal(r.family,t.family);
        assert.equal(r.evidence.category,t.family);
        assert.equal(r.passed,t.accept(r,r.reads));
        if(t.split==='train')frozen[arm]=r.frozen;
        else if(arm==='sequence'){assert.equal(r.prior,previous);previous=r.frozen;}
        else if(arm!=='cold')assert.equal(r.frozen,frozen[arm]);
        const item=receipt(r,provider,arm,t.fixture.id,t.split,r.passed);
        results.push({...item,order:i,family:t.family,ambiguous:durationAmbiguity(r,t),
          reason:r.reason,level:r.level,seen:r.seen,compact:r.evidence.compact});
      }
    }
    for(const {fixture,accept,rules,control,damaged} of repairs){
      const criteria=parseRules(rules,fixture.files);
      for(const arm of schedules.repair.slice(1)){
        const r=read(path.join(base,'repair',provider,fixture.id+'.'+arm+'.json'));
        assert.equal(r.control,control);
        const before=inspect(damaged,fixture.files);
        const valid=verify(criteria,before.artifacts,fixture.text).valid;
        assert(before.valid&&valid===control);
        if(arm==='gated'&&control)assert.equal(r.sent.length,0);
        const candidate=r.sent.length?{valid:true,artifacts:r.artifacts}:before;
        const ok=verify(criteria,candidate.artifacts,fixture.text).valid;
        if(arm==='gated'&&r.sent.length)assert.equal(r.valid,ok);
        const passed=accept(arm==='gated'&&!ok?before:candidate);
        assert.equal(passed,r.passed);
        results.push(receipt(r,provider,arm,fixture.id,'repair',passed));
      }
    }
    for(const {fixture,accept} of packing()){
      const expected=pack(fixture.text);
      assert.equal(expected.blocks,1);
      for(const arm of schedules.packing.slice(1)){
        const r=read(path.join(base,'packing',provider,fixture.id+'.'+arm+'.json'));
        assert.equal(accept(r),r.passed);
        if(arm==='packed')assert.deepEqual(r.evidence.packing,{blocks:1,before:expected.before,after:expected.after});
        else assert(!r.evidence.packing);
        results.push(receipt(r,provider,arm,fixture.id,'packing',r.passed));
      }
    }
  }
  return results;
}
function sum(rows,key){return rows.reduce((s,r)=>s+r[key],0);}
function totals(rows){
  return {n:rows.length,pass:sum(rows,'pass'),ms:sum(rows,'ms'),tokens:sum(rows,'tokens'),
    sends:sum(rows,'sends'),...(rows.length&&rows.every(r=>r.kind==='public')?{mean:+(sum(rows,'score')/rows.length).toFixed(6)}:{})};
}
const pct=(a,b)=>+((b/a-1)*100).toFixed(2);
function compare(a,b){
  const A=totals(a),B=totals(b);
  const v={a:A,b:B,ms:pct(A.ms,B.ms),tokens:pct(A.tokens,B.tokens)};
  // Resample entire paired tasks, never separate calls or provisional tokens.
  let seed=323139;
  const scores={ms:[],tokens:[]};
  for(let t=0;t<10000;t++){
    let am=0,bm=0,at=0,bt=0;
    for(let i=0;i<a.length;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const j=Math.floor(seed/4294967296*a.length);
      am+=a[j].ms;bm+=b[j].ms;at+=a[j].tokens;bt+=b[j].tokens;
    }
    scores.ms.push(pct(am,bm));scores.tokens.push(pct(at,bt));
  }
  for(const k of Object.keys(scores)){
    const arr=scores[k].sort((a,b)=>a-b);
    v[k+'95']=[arr[249],arr[9749]];
  }
  return v;
}
function validate(rows){
  assert.equal(sourceHash,digest);
  assert.equal(rows.length,240);
  const expected=new Map();
  const key=(r)=>[r.provider,r.kind,r.id,r.arm].join('/');
  for(const p of providers){
    const schedule=sequence(p);
    function add(kind,id,arm,meta={}){expected.set([p,kind,id,arm].join('/'),meta);}
    for(const id of publicIds)for(const arm of ['r1','r2'])add('public',id,arm);
    for(const [order,{t,arm}] of schedule.entries())add(t.split,t.fixture.id,arm,{order,t});
    for(const [order,t] of cases().filter(c=>c.split==='test').entries())add('test',t.fixture.id,'sequence',{order,t});
    for(const t of repairs)for(const arm of ['review','gated'])add('repair',t.fixture.id,arm,{skip:arm==='gated'&&t.control});
    for(const {fixture} of packing())for(const arm of ['raw','packed'])add('packing',fixture.id,arm);
  }
  const fields=['provider','kind','id','arm','pass','ms','tokens','cached','credits','sends','chars','reads'];
  for(const r of rows){
    const meta=expected.get(key(r));
    assert(meta,'Unexpected or duplicate receipt '+key(r));expected.delete(key(r));
    const allowed=fields.concat(meta.t?['order','family','ambiguous','reason','level','seen','compact']:r.kind==='public'?['score']:[]);
    assert.deepEqual(Object.keys(r).sort(),allowed.sort());
    for(const k of ['ms','tokens','sends','chars','reads'])assert(Number.isSafeInteger(r[k])&&r[k]>=0);
    assert(r.cached===null||Number.isSafeInteger(r.cached)&&r.cached>=0);
    assert(typeof r.pass==='boolean');
    for(const k of ['ms','tokens','sends','chars'])assert(meta.skip?r[k]===0:r[k]>0);
    assert(r.sends<=2);
    if(r.provider==='codex'&&!meta.skip)assert(Number.isFinite(r.credits)&&r.credits>0);else assert.equal(r.credits,null);
    if(r.kind==='public')assert(Number.isFinite(r.score)&&r.score>=0&&r.score<=1);
    if(meta.t){
      assert.equal(r.order,meta.order);assert.equal(r.family,meta.t.family);
      assert(['cold','trial','baseline','rollback','verified'].includes(r.reason));
      assert(['lite','balanced','heavy'].includes(r.level));
      assert(typeof r.compact==='boolean'&&typeof r.ambiguous==='boolean');
      if(r.pass)assert(r.reads>=meta.t.minReads&&!r.ambiguous);
      if(r.ambiguous)assert(['pressroom','bakery'].includes(meta.t.project));
      assert.equal(r.seen,r.arm==='cold'?0:r.arm==='sequence'?2+r.order%4:r.kind==='train'?Math.floor(r.order%4/2):2);
    }
  }
  assert.equal(expected.size,0);
}
function summarize(rows){
  validate(rows);
  const output={};
  for(const provider of providers){
    const data=rows.filter(r=>r.provider===provider),by={};
    for(const [key,[kind,a,b]] of Object.entries(schedules)){
      const arm=x=>data.filter(r=>r.kind===kind&&r.arm===x).sort((x,y)=>x.id.localeCompare(y.id,'en'));
      const left=arm(a),right=arm(b);
      assert.deepEqual(left.map(r=>r.id),right.map(r=>r.id));
      by[key]=compare(left,right);
    }
    output[provider]=by;
  }
  return output;
}
if(require.main===module){
  const [action,dir]=process.argv.slice(2);
  assert(['--import','--check'].includes(action));
  const rows=action==='--import'?load(path.resolve(dir)):read(out);
  const summary=summarize(rows);
  const browser='window.foreshadowR2='+JSON.stringify(summary)+';\n';
  if(action==='--import'){
    fs.writeFileSync(out,'[\n'+rows.map(r=>'  '+JSON.stringify(r)).join(',\n')+'\n]\n');
    fs.writeFileSync(site,browser);
  }else assert.equal(fs.readFileSync(site,'utf8').replace(/\r\n/g,'\n'),browser);
  for(const p of providers){
    const data=rows.filter(r=>r.provider===p);
    console.log(p,JSON.stringify(totals(data)),sum(data,'credits'));
    for(const [key,c] of Object.entries(summary[p]))console.log(key,JSON.stringify(c));
  }
}
module.exports={validate,load,summarize,compare,totals};
