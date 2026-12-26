import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {legacy,cases,requests} from './decisions.mjs';
import {fit,gate,metrics,policies} from './score.mjs';
import {reproduce} from './report-r2.mjs';
import {extra, stress} from './stress.mjs';
import original from '../../scripts/bench/observer.cjs';

const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
test('R1 states exactly replay the public synthetic event fixture',()=>{
  assert.deepEqual(legacy,original.cases.map(([,steps])=>original.replay(steps).state));
});
test('new scenarios are disjoint across folds and both languages occur',()=>{
  const cal=cases.filter(row=>row.split==='calibrate');
  const held=cases.filter(row=>row.split==='held');
  assert.equal(cal.length,48);
  assert.equal(held.length,80);
  for (const rows of [cal,held]) {
    assert.ok(rows.some(row=>/[\u4e00-\u9fff]/u.test(row.rich)));
    assert.ok(rows.some(row=>!/[\u4e00-\u9fff]/u.test(row.rich)));
    assert.equal(rows.filter(x=>x.label).length,rows.length/4);
  }
  for (const row of held) assert.ok(cal.every(x=>x.project!==row.project && x.thin!==row.thin && x.rich!==row.rich));
  assert.equal(new Set(cases.map(row=>row.rich)).size,128);
  assert.equal(requests().length,200);
});
test('same status and result need not imply the same desired intervention',()=>{
  const [error,changed,requested]=cases;
  assert.equal(error.thin,requested.thin);
  assert.equal(error.thin,changed.thin);
  assert.equal(error.repeated,true);
  assert.equal(requested.repeated,true);
  assert.equal(changed.repeated,false);
  assert.equal(error.label,true);
  assert.equal(requested.label,false);
  assert.equal(policies.samplingVeto({...requested,rich:{sampling:.5}}),false);
  assert.equal(policies.samplingVeto({...changed,rich:{sampling:.01}}),false);
  assert.equal(policies.samplingVeto({...error,rich:{sampling:.01}}),true);
});
test('a cost-aware fit can abstain and never reads held labels',()=>{
  const rows=cases.map(row=>({...row,rich:{sampling:.12}}));
  assert.equal(fit(rows).maxSampling,-1);
  assert.equal(metrics(rows,gate(-1)).fn,32);
  for (const row of rows) row.rich.sampling=row.sampling ? .98 : .12;
  const cutoff=fit(rows);
  assert.equal(cutoff.maxSampling,.2);
  for (const row of rows.filter(x=>x.split==='held')) {
    row.rich.sampling=0;
    row.label=!row.label;
  }
  assert.deepEqual(fit(rows),cutoff);
});
test('measurement transcript reproduces all held metrics and rejects missing rows',()=>{
  const report=JSON.parse(readFileSync(new URL('../../docs/agent-v2/kev-r2.json',import.meta.url),'utf8'));
  assert.equal(report.dataset.inputSha256,sha(requests()));
  assert.equal(report.dataset.datasetSha256,sha(cases));
  assert.deepEqual(report.arms.map(a=>a.model),['kev-0.6b-q4','jev-1.13-free']);
  for (const arm of report.arms) {
    assert.deepEqual(reproduce(arm),arm);
    const broken=structuredClone(arm);
    broken.measurements.pop();
    assert.throws(()=>reproduce(broken),/Incomplete/);
    const corrupt=structuredClone(arm);
    corrupt.measurements[0][0].broad=null;
    assert.throws(()=>reproduce(corrupt),/probabilities/);
  }
});
test('unseen stress pairs share observations and reuse frozen thresholds',()=>{
  const {followup}=JSON.parse(readFileSync(new URL('../../docs/agent-v2/kev-r2.json',import.meta.url),'utf8'));
  assert.equal(followup.inputSha256,sha(extra()));
  assert.equal(stress.length,24);
  for (let i=0;i<stress.length;i+=2) {
    const first=stress[i], second=stress[i+1];
    assert.equal(first.pair,second.pair);
    assert.notEqual(first.label,second.label);
    assert.deepEqual(first.state.split('\n').slice(1),second.state.split('\n').slice(1));
    assert.ok(!requests().some(x=>[first.state,second.state].includes(x.state)));
  }
  assert.deepEqual(followup.arms.map(x=>x.cutoff),[-1,.3]);
  for (const arm of followup.arms) assert.deepEqual(reproduce(arm,true),arm);
});
