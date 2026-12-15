'use strict';
// Offline projection of the four public logs. No answer text or task history.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {report}=require('./report-harness.cjs');
const root=path.resolve(__dirname,'..');
const runs=[
  ['astra','codex','gpt-6.3-astra','xhigh'],
  ['neon','agy','gemini-4-neon-xhigh','xhigh'],
  ['codex','codex','gpt-6.3-astra',null],
  ['api','api','Qwen3-1.7B',null]
];
// SHA-256 of the original normalized materials, attachments and prompt.
// Pin all four so even a synchronized fixture change cannot silently relabel a run.
const expectedHashes={
  traffic:'353f16ac2b7d3895f08791c3360f40b888082ed7be91021458c5bdbe525cff2b',
  brief:'7c23670d12460b4011ecb3f58dd4acee7ea8d863b0ff2c8725d3cd838dd2324b',
  limits:'78d5fcc45f4bb618a8a489ec37a612981497e654a0f04c2dfa325fb347e3433f',
  source:'004b286eb94012b1611506e8aafc24744b936453fb5b0db13a3e24e9a66b3c08'
};
// The runner used a single slot exclusively. Verify the order of each
// attempt, including the last in-flight request of interrupted turns.
function checkAttempts(text){
  const log=fs.readFileSync(path.join(root,'docs/harness-server.txt'),'utf8');
  const starts=Array.from(log.matchAll(/launch_slot_:.*?\| task (\d+) \| processing task/g),m=>Number(m[1]));
  const stops=Array.from(log.matchAll(/cancel task, id_task = (\d+)/g),m=>Number(m[1]));
  const rows=text.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  assert.equal(new Set(starts).size,starts.length);
  for(const row of rows){
    assert.ok(row.requests>0 && row.requests===row.serverTaskIds.length);
    assert.ok(row.rawRequests===undefined || (row.rawRequests===0 && row.status==='interrupted'));
  }
  assert.deepEqual(rows.flatMap(r=>r.serverTaskIds),starts);
  assert.deepEqual(rows.filter(r=>r.status==='interrupted').map(r=>r.serverTaskIds.at(-1)),stops);
}
const result=report(runs.map(([run,provider])=>{
  const file='harness-'+run+'.jsonl';
  const text=fs.readFileSync(path.join(root,'docs',file),'utf8');
  if(provider==='api')checkAttempts(text);
  return {file,text};
}));
assert.deepEqual(result.hashes,expectedHashes,'Published inputs differ from the original four tasks');
assert.equal(result.groups.length,runs.length,'One separate group per published run is required');
const groups=result.groups.map(({provider,model,effort,all,tasks,bothCompleted,bothPassed,rounds},i)=>{
  const [run,...expected]=runs[i];
  assert.deepEqual([provider,model,effort],expected,run+' has unexpected provider, model or effort');
  assert.equal(rounds.length,2,run+' requires two rounds');
  assert.ok(rounds.every(({file})=>file==='harness-'+run+'.jsonl'),run+' has mixed data files');
  assert.equal(all.pairs,8,run+' requires eight complete pairs');
  for(const [id,task] of Object.entries(tasks)){
    assert.ok(task.pairs===2 && task.offFirst===1,run+' '+id+' must reverse the arm order');
  }
  return {run,provider,model,effort,all,tasks,bothCompleted,bothPassed};
});
const data='window.trialData = '+JSON.stringify(groups,null,2)+';\n';
const target=path.join(root,'site/trials-data.js');
if(process.argv.includes('--check')){
  if(fs.readFileSync(target,'utf8').replace(/\r\n/g,'\n')!==data)throw new Error('Refresh site trial data with node scripts/publish-trials.cjs');
}else fs.writeFileSync(target,data);
