'use strict';
// Site projection of the two public logs. No answer text or task history.
const fs=require('node:fs'),path=require('node:path');
const {report}=require('./report-harness.cjs');
const root=path.resolve(__dirname,'..');
// The runner used a single slot exclusively. Verify the order of each
// attempt, including the last in-flight request of interrupted turns.
function checkAttempts(text){
  const assert=require('node:assert/strict');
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
const groups=report(['codex','api'].map(provider=>{
  const file='harness-'+provider+'.jsonl';
  const text=fs.readFileSync(path.join(root,'docs',file),'utf8');
  if(provider==='api')checkAttempts(text);
  return {file,text};
})).groups.map(({provider,model,all,tasks,bothCompleted,bothPassed})=>({provider,model,all,tasks,bothCompleted,bothPassed}));
const data='window.trialData = '+JSON.stringify(groups,null,2)+';\n';
const target=path.join(root,'site/trials-data.js');
if(process.argv.includes('--check')){
  if(fs.readFileSync(target,'utf8').replace(/\r\n/g,'\n')!==data)throw new Error('Refresh site trial data with node scripts/publish-trials.cjs');
}else fs.writeFileSync(target,data);
