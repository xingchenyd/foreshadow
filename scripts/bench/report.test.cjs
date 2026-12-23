'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {summarize}=require('./report.cjs');
const source=require('../../docs/agent-v2-trials.json');
const {render}=require('./standalone.cjs');
test('each provider has six paired tasks, two separate post-hoc checks and complete counters',()=>{
  const totals=summarize(source);
  for(const provider of ['codex','agy']){
    const d=totals[provider];
    assert.equal(d.bench.a.n,6);assert.equal(d.bench.b.n,6);
    assert.equal(d.lite.length,2);
    assert.equal(d.series.a.n,2);assert.equal(d.series.b.n,2);
    assert.equal(d.fixed.a.sends,0);
    const rows=['bench','lite','tools','series','forks'].flatMap(k=>source[k].filter(r=>r.provider===provider));
    assert.equal(rows.reduce((s,r)=>s+r.sends,0),d.metered.sends);
    assert.equal(rows.reduce((s,r)=>s+r.tokens,0),d.metered.tokens);
    assert.equal(d.bench.b.ms,source.bench.filter(r=>r.provider===provider&&r.arm==='v2').reduce((s,r)=>s+r.ms,0));
    assert.equal(d.bench.b.tokensPerSuccess,Math.round(d.bench.b.tokens/d.bench.b.passed));
  }
});
test('missing or duplicate observations, unmetered sends and false tool passes stop export',()=>{
  for(const edit of [
    d=>d.bench.pop(),
    d=>d.bench.push(d.bench[1]),
    d=>{d.tools[0].reads=0;},
    d=>{d.series[0].tokens=null;},
    d=>{d.lite[0].level='balanced';},
    d=>{d.forks[0].split='test';}
  ]){
    const d=structuredClone(source);edit(d);
    assert.throws(()=>summarize(d));
  }
});
test('published traces contain a fixed set of measurement fields and no answer or source data',()=>{
  const allowed=new Set('id provider arm ms tokens input output cached credits reads tools passed valid reason seen learned level score success complete control split sends'.split(' '));
  for(const key of ['bench','lite','tools','series','forks']){
    for(const row of source[key]){
      assert(Object.keys(row).every(k=>allowed.has(k)));
      assert(!Object.values(row).some(v=>v&&typeof v==='object'));
    }
  }
  const data=fs.readFileSync(path.resolve(__dirname,'../../site/execution-data.js'),'utf8');
  assert.deepEqual(JSON.parse(data.trim().replace(/^window.foreshadowTrials = /,'').slice(0,-1)),summarize(source));
});
test('standalone comparison embeds assets, both earlier architectures and the retest caveat',()=>{
  const html=render();
  assert.match(html,/data:font\/woff2;base64/);
  assert.match(html,/0\.12\.0/);assert.match(html,/0\.12\.2/);
  assert.match(html,/post-hoc/);
  assert.doesNotMatch(html,/<script[^>]+src=|<link[^>]+stylesheet/);
});
