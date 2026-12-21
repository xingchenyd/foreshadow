'use strict';
// Replay normalized read_file and grep_search against the same unmodified
// Python snapshot. No command, patch or answer is executed.
const {createHash}=require('node:crypto');
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const read=file=>JSON.parse(fs.readFileSync(file));
const hash=s=>createHash('sha256').update(s).digest('hex');
const agents={gpt:'20260219_mini-v2.0.0_gpt-5-2-codex',gemini:'20260226_mini-v2.0.0_gemini-3-pro-high'};
const modes=['priorCache','priorAdaptive','cache','adaptive'];
const orders=['0132','1203','2310','3021'];
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const median=a=>[...a].sort((a,b)=>a-b).slice(Math.floor((a.length-1)/2),Math.floor(a.length/2)+1).reduce((s,n,_,v)=>s+n/v.length,0);
const total=(a,k)=>a.reduce((s,n)=>s+n[k],0);
const tasks=dev=>dev?[...require('../swe-views.json').cases,...require('./selection.json')]:require('./remaining.json');

async function run(build,folder,question,steps,adaptive,interval){
  const digest=createHash('sha256');
  let report,hits=0,us=0,scan=0,first=0,view=0,search=0;
  const t0=performance.now();
  const peer=build.createDirectMcp({workspaceRoot:folder,prefetch:adaptive?'adaptive':'off',
    ...(adaptive?{taskPaths:build.initialPaths(question)}:{}),
    onStats:e=>{if(e.event==='summary')report=e;}});
  us+=1000*(performance.now()-t0);
  try{
    const opened=new Set();
    for(const [index,name,args] of steps){
      assert(['read_file','grep_search'].includes(name));
      assert(/^[\w./-]+\.py$/.test(args.path)&&!args.path.startsWith('/')&&!args.path.includes('..'));
      if(name==='grep_search')assert(!args.isRegex&&/^[ -~]{1,96}$/.test(args.pattern));
      const req={jsonrpc:'2.0',id:index,method:'tools/call',params:{name,arguments:args}};
      const fresh=!opened.has(args.path);
      opened.add(args.path);
      if(interval)await delay(interval);
      else await peer.waitForPrefetch();
      const begin=performance.now();
      const reply=await peer.server.handleJsonRpc(req);
      const duration=1000*(performance.now()-begin);
      us+=duration;
      if(fresh)first+=duration;
      if(name==='grep_search')search+=duration;else view+=duration;
      assert(!reply.error&&!reply.result.isError,folder+' '+index);
      const {result,prediction}=reply.result.structuredContent;
      if(prediction)hits++;
      if(name==='grep_search')scan++;
      digest.update(JSON.stringify([reply.result.content,result]));
    }
  }finally{await peer.close();}
  assert.equal(report.failed,0);
  assert.equal(hits,report.predictionHits||0);
  const n=report.completedHits+report.inFlightHits+report.directExecutions;
  assert.equal(n,steps.length);
  return {digest:digest.digest('hex'),summary:{us:Math.round(us),first:Math.round(first),view:Math.round(view),
    search:Math.round(search),scans:scan,attempts:report.attempted,hits,bytes:report.admittedBytes,
    reused:report.reusedSearchInputs||0,shared:report.reusedFileViews||0,
    offered:report.retainedSearchSources||0,heldBytes:report.retainedSearchBytes||0}};
}

function report(data){
  const rows=data.rows;
  const results=modes.map((name,i)=>{
    const base=modes[i%2], totals=rows.flatMap(r=>r[name]);
    const before=rows.flatMap(r=>r[base]);
    const times=Array.from({length:data.passes},(_,n)=>total(rows.map(r=>r[name][n]),'us'));
    const cmp=Array.from({length:data.passes},(_,n)=>total(rows.map(r=>r[base][n]),'us'));
    const saving=k=>+(100*(1-total(totals,k)/total(before,k))).toFixed(2);
    const withBoth=rows.filter(r=>r.scans>0&&r.scans<r.steps);
    const saved=withBoth.filter(r=>median(r[name].map(x=>x.us))<median(r[base].map(x=>x.us))).length;
    return {name,seconds:+(total(totals,'us')/1e6).toFixed(4),median:median(times)/1e6,
      pct:saving('us'),first:saving('first'),view:saving('view'),search:saving('search'),
      faster:times.filter((v,n)=>v<cmp[n]).length,projects:saved+'/'+withBoth.length,
      reused:total(totals,'reused'),shared:total(totals,'shared'),offered:total(totals,'offered'),hits:total(totals,'hits'),
      attempts:total(totals,'attempts'),bytes:total(totals,'bytes')};
  });
  console.log(data.agent,rows.length,total(rows,'steps'),total(rows,'scans'),data.passes);
  console.table(results);
  return results;
}

function decisions(data){
  const totals=m=>data.rows.flatMap(r=>r[m]);
  const both=data.rows.filter(r=>r.scans&&r.scans<r.steps);
  const ms=(r,m)=>median(r[m].map(a=>a.us));
  function improves(base,candidate){
    return total(totals(candidate),'us')<total(totals(base),'us') &&
      both.filter(r=>ms(r,candidate)<ms(r,base)).length>both.length/2;
  }
  const a=totals('adaptive'),b=totals('priorAdaptive');
  return {
    cache:improves('priorCache','cache'),
    adaptive:improves('priorAdaptive','adaptive')&&total(a,'offered')>0&&total(a,'shared')>=.6*total(a,'offered')&&
      (total(a,'view')<total(b,'view')||total(a,'bytes')<total(b,'bytes')),
    vsCachePercent:+(100*(1-total(a,'us')/total(totals('cache'),'us'))).toFixed(3),
    retainedInputBytes:total(a,'heldBytes')
  };
}

function check(data,dev=false){
  const fixed=tasks(dev);
  assert(Object.hasOwn(agents,data.agent)&&agents[data.agent]===data.run);
  assert.equal(data.rows.length,fixed.length);
  assert(data.rows.some(r=>r.scans>0&&r.scans<r.steps),'No mixed actions. Check the trajectory format.');
  if(!dev){assert.equal(data.passes,8);assert.equal(data.interval,5);}
  for(const [i,r]of data.rows.entries()){
    assert.equal(r.id,fixed[i].id);
    assert(hex(r.source)&&hex(r.stepsHash)&&hex(r.digest));
    assert(Number.isSafeInteger(r.steps)&&r.steps>=0);
    for(const m of modes){
      assert.equal(r[m].length,data.passes);
      for(const x of r[m]){
        for(const f of ['first','us','view','search','scans','attempts','hits','bytes','reused','shared','offered','heldBytes']){
          assert(Number.isSafeInteger(x[f])&&x[f]>=0);
        }
        assert.equal(x.scans,r.scans);
        assert(x.scans<=r.steps&&x.hits<=x.attempts&&x.attempts<=64&&x.first<=x.us);
        assert(x.us+1>=x.view+x.search&&x.reused<=x.scans&&x.shared+x.hits<=r.steps-x.scans);
        assert(x.shared<=x.offered&&x.offered<=x.scans&&x.heldBytes<=x.offered*524288);
        if(/cache/i.test(m))assert.equal(x.attempts+x.hits+x.bytes+x.offered,0);
        if(m.startsWith('prior'))assert.equal(x.shared+x.reused+x.offered,0);
      }
    }
  }
  console.log(decisions(data));
  return report(data);
}

async function main([base,root,agent,out,devFlag]){
  if(base==='--check'){
    for(const id of Object.keys(agents)){
      const published=require('../../docs/mini-'+id+'.json');
      assert.equal(published.agent,id);
      check(published);
      if(root){
        const fresh=read(path.join(root,'mini-'+id+'.json'));
        assert.equal(fresh.agent,id);
        check(fresh);
        const identity=d=>d.rows.map(({id,source,steps,stepsHash,scans,digest})=>({id,source,steps,stepsHash,scans,digest}));
        assert.deepEqual(identity(fresh),identity(published));
      }
    }
    return;
  }
  assert(base&&root&&out&&Object.hasOwn(agents,agent),'mini.cjs BEFORE_DIST SNAPSHOTS gpt|gemini OUTPUT [--dev]');
  const dev=devFlag==='--dev', folder='mini-'+agent+'-'+(dev?'dev':'held');
  const snapshots=fs.realpathSync(root);
  const issues=read(path.join(snapshots,dev?'questions.json':'remaining-questions.json'));
  if(dev)Object.assign(issues,read('extra-questions.json'));
  const builds=[require(path.resolve(base,'index.js')),require('../../dist/index.js')];
  const rows=tasks(dev).map(spec=>{
    const id=spec.id;
    assert(/^[\w.-]+-\d+$/.test(id));
    const disk=read(path.join(snapshots,id+'.json'));
    assert.equal(disk.sha256,spec.archiveSHA256);
    if(spec.questionSHA256)assert.equal(hash(issues[id]),spec.questionSHA256);
    const t=read(path.join(folder,id+'.json'));
    assert.equal(t.id,id);
    assert.equal(t.run,agents[agent]);
    return {id,source:t.sha,steps:t.steps.length,scans:t.steps.filter(a=>a[1]==='grep_search').length,
      stepsHash:hash(JSON.stringify(t.steps)),...Object.fromEntries(modes.map(m=>[m,[]]))};
  });
  const data={agent,run:agents[agent],interval:5,passes:dev?2:8,rows};
  for(let pass=0;pass<data.passes;pass++){
    for(const [i,item]of rows.entries()){
      const dir=fs.realpathSync(path.join(snapshots,item.id));
      assert.equal(path.dirname(dir),snapshots);
      const {steps}=read(path.join(folder,item.id+'.json'));
      assert.equal(item.stepsHash,hash(JSON.stringify(steps)));
      const question=issues[item.id];
      assert(typeof question==='string');
      for(const digit of orders[(i+pass)%4]){
        const {digest,summary}=await run(builds[digit>>1],dir,question,steps,!!(digit%2),data.interval);
        item.digest??=digest;
        assert.equal(digest,item.digest,item.id+' visible result changed');
        item[modes[digit]].push(summary);
      }
    }
    console.log(agent,pass+1,'/',data.passes);
  }
  check(data,dev);
  fs.writeFileSync(out,JSON.stringify(data)+'\n',{flag:'wx'});
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={check,run,report,decisions};
