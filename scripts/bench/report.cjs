'use strict';
// Include every scheduled pair. Never read prompts, answers, filenames or
// client logs when regenerating the public tables.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const providers=['codex','agy'];
const models={codex:'gpt-6.3-astra',agy:'gemini-4-neon-xhigh'};
const tasks=['011','015','016','018','024','028'];
const pin='b8d89634c6f445fcc68ceb6744a59bef6cdf4863';
const publicPath=path.join(root,'docs/agent-v2-trials.json');
const json=data=>JSON.stringify(data,null,2)+'\n';
const read=file=>fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const sum=(rows,key)=>rows.reduce((a,b)=>a+b[key],0);
const round=x=>+x.toFixed(5);
function capture(dir){
  const data=JSON.parse(read(path.join(dir,'scores.json')));
  const collect=key=>providers.flatMap(provider=>read(path.join(dir,provider+'-'+key+'.ndjson')).trim().split('\n').map(r=>JSON.parse(r)));
  function scrub(r){
    const fields=['id','provider','arm','ms','tokens','input','output','cached','credits','reads','tools','passed','valid',
      'reason','seen','learned','level','score','success','complete','control','split'];
    if(r.sent.length)assert.equal(r.model,models[r.provider]);
    return {...Object.fromEntries(fields.filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]])),sends:r.sent.length};
  }
  const post=JSON.parse(read(path.join(dir,'lite','scores.json')));
  assert.equal(post.commit,pin);
  return {commit:data.commit,models,bench:data.rows.map(scrub),lite:post.rows.map(scrub),tools:collect('tools').map(scrub),
    series:collect('series').map(scrub),forks:collect('forks').map(scrub)};
}
function check(d){
  assert.equal(d.commit,pin);assert.deepEqual(d.models,models);
  for(const rows of [d.bench,d.lite,d.tools,d.series,d.forks]){
    for(const r of rows){
      assert(providers.includes(r.provider)&&['legacy','v2','lite','repair','learned','none'].includes(r.arm));
      assert(/^[a-z0-9-]+$/.test(r.id));
      assert(Number.isSafeInteger(r.sends)&&r.sends>=0&&r.sends<=2);
      if(r.sends){
        for(const k of ['ms','tokens','input','output','tools'])assert(Number.isSafeInteger(r[k])&&r[k]>=0);
        assert(r.tokens>0&&r.ms>0);
        if(r.provider==='codex')assert(Number.isFinite(r.credits));
        else assert.equal(r.credits,null);
      }else assert(rows===d.forks&&r.ms===0&&r.tokens===0);
      if(rows===d.bench||rows===d.lite){
        assert(Number.isFinite(r.score)&&r.score>=0&&r.score<=1);
        assert.equal(typeof r.success,'boolean');
        assert.equal(typeof r.complete,'boolean');
      }else assert.equal(typeof r.passed,'boolean');
    }
  }
  const pairs=(rows,expected,key)=>assert.deepEqual(rows.map(key).sort(),expected.sort());
  for(const p of providers){
    const select=key=>d[key].filter(r=>r.provider===p);
    const both=ids=>ids.flatMap(id=>[id+'legacy',id+'v2']);
    pairs(select('bench'),both(tasks),r=>r.id.slice(0,3)+r.arm);
    pairs(select('lite'),['015','018'],r=>r.id.slice(0,3));
    for(const r of select('lite'))assert(r.level==='lite'&&r.arm==='lite'&&r.sends===1);
    pairs(select('tools'),both(['audit','release']),r=>r.id+r.arm);
    for(const r of select('tools'))if(r.passed)assert(r.reads>0);
    pairs(select('series'),['0','1','2','3','4','5','4c','5c'],r=>r.id.replace('dispatch-','')+(r.control?'c':''));
    const forks=['0repair','1repair',...[2,3,4,5].flatMap(i=>['none','repair','learned'].map(a=>i+a))];
    pairs(select('forks'),forks,r=>r.id.replace('prefix-','')+r.arm);
    for(const r of select('forks'))assert.equal(r.split,+r.id.slice(-1)<2?'train':'test');
  }
  return d;
}
function group(rows){
  const n=rows.length,passed=rows.filter(r=>r.success??r.passed).length;
  const tokens=sum(rows,'tokens'),ms=sum(rows,'ms');
  return {n,passed,mean:rows.every(r=>Number.isFinite(r.score))?round(sum(rows,'score')/n):null,
    tokens,ms,sends:sum(rows,'sends'),tools:rows.reduce((s,r)=>s+(r.tools||0),0),
    credits:rows.every(r=>!r.sends||Number.isFinite(r.credits))?round(rows.reduce((s,r)=>s+(r.credits||0),0)):null,
    tokensPerSuccess:passed?Math.round(tokens/passed):null,msPerSuccess:passed?Math.round(ms/passed):null};
}
function compare(left,right){
  const a=group(left),b=group(right);
  const delta=k=>a[k]?round(100*(b[k]/a[k]-1)):null;
  return {a,b,ms:delta('ms'),tokens:delta('tokens')};
}
function summarize(data){
  check(data);
  return Object.fromEntries(providers.map(p=>{
    const rows=k=>data[k].filter(r=>r.provider===p);
    const arms=k=>['legacy','v2'].map(arm=>rows(k).filter(r=>r.arm===arm));
    const control=rows('series').filter(r=>r.control);
    const held=rows('series').filter(r=>!r.control&&control.some(c=>c.id===r.id));
    const forks=arm=>rows('forks').filter(r=>r.split==='test'&&r.arm===arm);
    const [a,b]=arms('bench');
    const pairs=a.map(r=>{
      const s=b.find(item=>item.id===r.id);
      assert(s);
      return {id:r.id.slice(0,3),old:r.score,next:s.score,passed:[r.success,s.success],time:[r.ms,s.ms],tokens:[r.tokens,s.tokens]};
    });
    const lite=rows('lite').map(r=>{
      const pair=pairs.find(t=>t.id===r.id.slice(0,3));
      const legacy=a.find(x=>x.id===r.id);
      assert(legacy);
      return {id:pair.id,score:r.score,passed:r.success,ms:r.ms,tokens:r.tokens};
    });
    return [p,{bench:compare(a,b),pairs,lite,tools:compare(...arms('tools')),series:compare(control,held),
      selected:held.map(r=>r.level),fixed:compare(forks('none'),forks('repair')),
      extra:compare(forks('repair'),forks('learned')),
      metered:group(['bench','lite','tools','series','forks'].flatMap(rows).filter(r=>r.sends))}];
  }));
}
function main(){
  const [action,dir]=process.argv.slice(2);
  assert(['--import','--check'].includes(action));
  const data=action==='--import'?capture(dir):JSON.parse(read(publicPath));
  const summary=summarize(data);
  const site=path.join(root,'site/execution-data.js');
  const js='window.foreshadowTrials = '+JSON.stringify(summary)+';\n';
  if(action==='--import'){
    fs.writeFileSync(publicPath,json(data));
    fs.writeFileSync(site,js);
  }else assert.equal(read(site),js,'Regenerate static totals from the reviewed trials');
  for(const [p,s] of Object.entries(summary))console.log(p,JSON.stringify(s));
}
if(require.main===module)main();
module.exports={check,summarize,capture};
