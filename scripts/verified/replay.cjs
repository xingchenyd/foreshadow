'use strict';
// Compare a prior checkout, cache only, dependency forecasts, and the same
// predictor with the original issue available before the first editor call.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs'), path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const remaining = process.argv.slice(2).includes('--remaining');
const lite = process.argv.slice(2).includes('--lite');
assert(!(remaining && lite));
const prefix = lite ? 'lite' : remaining ? 'remaining' : 'verified';
const cases = lite ? require('./lite.json') : remaining ? require('./remaining.json') : require('./selection.json');
if(remaining || lite) {
  const ids=[...require('../swe-views.json').cases,...require('./selection.json'),...require('./remaining.json')].map(r=>r.id);
  assert.equal(new Set(ids).size,500);
  assert.equal(ids.length,500);
  if(lite) {
    assert.equal(cases.length,207);
    assert.equal(new Set([...ids,...cases.map(x=>x.id)]).size,707);
  }
}
const modes = [lite?'priorRequest':'previous', 'cache', 'adaptive', 'request'];
const load = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = data => createHash('sha256').update(data).digest('hex');

function verify(data, timed) {
  assert.deepEqual(data.modes, modes);
  assert.equal(data.rows.length, cases.length);
  assert.equal(data.interval, timed ? 5 : null);
  assert.equal(data.passes, timed ? 8 : 1);
  const summaries = modes.map(mode => {
    const time = new Array(data.passes).fill(0);
    const counts = {direct:0, attempted:0, hits:0, next:0, second:0, later:0, seeded:0, seedHits:0, bytes:0, unused:0};
    for (const [i, row] of data.rows.entries()) {
      assert.equal(row.id, cases[i].id);
      assert.match(row.digest,/^[0-9a-f]{64}$/);
      assert.equal(row[mode].length, data.passes);
      for (const [p, r] of row[mode].entries()) {
        if (timed) {
          assert(Number.isSafeInteger(r.us) && r.us >= 0);
          time[p] += r.us;
        }
        for (const k of Object.keys(counts)) {
          assert(Number.isSafeInteger(r[k]) && r[k] >= 0);
          counts[k] += r[k];
        }
        assert.equal(r.hits, r.next + r.second + r.later);
        assert(r.attempted >= r.hits && r.bytes >= r.unused);
        assert(r.direct + r.hits <= cases[i].reads.length);
        assert(r.seedHits <= r.hits && r.seedHits <= r.seeded && r.seeded <= 1);
        if (mode !== 'request' && mode !== 'priorRequest') assert.equal(r.seeded, 0);
        if (mode === 'cache') assert.equal(r.attempted,0);
      }
    }
    const sorted = [...time].sort((a,b)=>a-b);
    return {mode,...counts, ...(timed?{medianMs:(sorted[3]+sorted[4])/2000, ms:time.map(t=>t/1000)}:{})};
  });
  console.table(summaries.map(({ms,...r})=>r));
}
async function run(peerFactory, mode, row, folder, question, timed) {
  const active = mode === 'request' || mode === 'priorRequest';
  let summary, seeds = 0, hits = 0, seedHits = 0, us = 0;
  const named = x => x?.reasons?.some(t=>t==='task-path'||t==='task-module');
  const start = performance.now();
  const peer = peerFactory.createDirectMcp({
    workspaceRoot: folder,
    prefetch: mode === 'cache' ? 'off' : 'adaptive', gitHistory:false, taskType:'auto',
    ...(active?{taskPaths:peerFactory.initialPaths(question)}:{}),
    onStats(e) {
      if(e.event==='summary')summary=e;
      if(e.event==='prefetch' && named(e.prediction))seeds++;
    }
  });
  us += (performance.now()-start)*1000;
  const digest = createHash('sha256');
  try {
    for(const [i, [,file,startLine,endLine]] of row.reads.entries()){
      assert(/^[\w./-]+\.py$/.test(file) && !file.startsWith('/') && !file.includes('..'));
      // Delay represents an opportunity, never included in foreground time.
      // The separate untimed upper bound waits for the one outstanding task.
      if (timed) await delay(5);
      else await peer.waitForPrefetch();
      const args={path:file,startLine,...(endLine>0?{endLine}:{})};
      const request={jsonrpc:'2.0',id:i+1,method:'tools/call',params:{name:'read_file',arguments:args}};
      const t=performance.now();
      const reply=await peer.server.handleJsonRpc(request);
      us+=(performance.now()-t)*1000;
      assert(!reply?.error && !reply?.result?.isError, row.id+' '+file);
      const {result,prediction}=reply.result.structuredContent;
      digest.update(JSON.stringify([reply.result.content,result]));
      if (prediction)hits++;
      if (named(prediction))seedHits++;
    }
    if(!timed)await peer.waitForPrefetch();
  } finally {await peer.close();}
  assert.equal(summary.failed,0);
  assert.equal(summary.completedHits+summary.inFlightHits+summary.directExecutions,row.reads.length);
  assert.equal(summary.predictionHits||0,hits);
  const a=summary.adaptive;
  const output={direct:summary.directExecutions,attempted:summary.attempted,hits,next:a?.immediateHits||0,
    second:a?.secondHits||0,later:a?.lateHits||0,seeded:seeds,seedHits,bytes:summary.admittedBytes,
    unused:a?.unusedBytes||0,...(timed?{us:Math.round(us)}:{})};
  return {digest:digest.digest('hex'),output};
}

async function main(){
  const [first,directory,flag]=process.argv.slice(2).filter(x=>x!=='--remaining'&&x!=='--lite');
  if(first==='--check'){
    const data=load(path.join(__dirname,'../../docs/'+prefix+'-counts.json'));
    const timing=load(path.join(__dirname,'../../docs/'+prefix+'-times.json'));
    verify(data,false);
    verify(timing,true);
    assert.deepEqual(timing.rows.map(r=>r.digest),data.rows.map(r=>r.digest));
    return;
  }
  assert(first && directory,'Usage: node replay.cjs <baseline dist directory> <snapshots> [--timed] [--remaining | --lite]');
  delete process.env.FORESHADOW_HABITS;
  const previous=require(path.resolve(first,'index.js')), current=require('../../dist/index.js');
  const base=fs.realpathSync(directory);
  const questions=load(path.join(base,lite?'lite-questions.json':remaining?'remaining-questions.json':'questions.json'));
  const timed=flag==='--timed';
  const rows=cases.map(r=>({id:r.id,...Object.fromEntries(modes.map(m=>[m,[]]))}));
  const data={modes,interval:timed?5:null,passes:timed?8:1,rows};
  // Twice-balanced Latin square, one full rotation and its mirror per task.
  const orders=['0132','1203','2310','3021','2310','3021','0132','1203'];
  for(let p=0;p<data.passes;p++){
    for(const [i,row] of cases.entries()){
      const item=rows[i];
      assert(/^[\w.-]+-\d+$/.test(row.id));
      const folder=fs.realpathSync(path.join(base,row.id));
      assert.equal(path.dirname(folder),base);
      const archive=load(path.join(base,row.id+'.json'));
      assert.equal(archive.sha256,row.archiveSHA256);
      assert.equal(archive.url,'https://codeload.github.com/'+row.repo+'/tar.gz/'+row.commit);
      assert.equal(hash(questions[row.id]),row.questionSHA256);
      for(const c of orders[(p+i)%8]){
        const mode=modes[Number(c)];
        const {digest,output}=await run(c==='0'?previous:current,mode,row,folder,questions[row.id],timed);
        item.digest??=digest;
        assert.equal(item.digest,digest,row.id+' changed foreground result');
        item[mode].push(output);
      }
    }
    console.log('pass',p+1,'/',data.passes);
  }
  verify(data,timed);
  const file=prefix+(timed?'-times.json':'-counts.json');
  fs.writeFileSync(file,JSON.stringify(data)+'\n',{flag:'wx'});
}
main().catch(e=>{console.error(e); process.exitCode=1;});
