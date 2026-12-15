'use strict';

// Offline only. Example: node scripts/report-harness.cjs "docs/harness-*.jsonl"
// Each file is a separate run. Round numbers can restart at 1 in a new file.
// No desktop dependencies, model, telemetry, history files or account required.
const fs = require('node:fs');
const path = require('node:path');
const {strict:assert} = require('node:assert');

const taskIds = ['traffic','brief','limits','source'];
const metrics = ['ms','requests','tools','toolErrors','input','output','cached','uncached','total','included','hits'];
const count = n => Number.isSafeInteger(n) && n>=0;
const round2 = n => Math.round(n*100)/100;
const ratio = (a,b) => b ? round2(100*a/b) : null;

// Let Unix shells expand patterns, but also support PowerShell and cmd.exe.
// Only expand the final filename and never consume local answer sidecars.
function expand(args) {
  assert(args.length,'Usage: node scripts/report-harness.cjs "docs/harness-*.jsonl"');
  const files=new Set();
  for (const arg of args) {
    const name=path.basename(arg), dir=path.dirname(arg);
    assert(/\.jsonl$/i.test(name),'Expected a .jsonl result file or pattern.');
    const glob=name.split('').map(c=>c==='*'?'.*':c==='?'?'.':c.replace(/[\\^$.*+?()[\]{}|]/g,'\\$&')).join('');
    const match=new RegExp('^'+glob+'$',process.platform==='win32'?'i':'');
    const found=/[*?]/.test(name) ? fs.readdirSync(dir).filter(n=>match.test(n)).sort() : [name];
    assert(found.length,'No trials matched '+name);
    for (const entry of found) {
      const file=fs.realpathSync.native(path.join(dir,entry));
      assert(fs.statSync(file).isFile() && /\.jsonl$/i.test(file),'Expected a JSONL file.');
      files.add(file);
    }
  }
  return [...files];
}

function parse(text,file) {
  const rows=[];
  for (const [i,line] of text.replace(/^\uFEFF/,'').split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let row;
    try { row=JSON.parse(line); }
    catch { throw Error(file+':'+(i+1)+' invalid JSON'); }
    const where=file+':'+(i+1);
    assert(row && taskIds.includes(row.id) && count(row.round) && row.round>=1 && row.round<=5,where+' invalid task or round');
    assert(['api','codex'].includes(row.provider) && typeof row.model==='string' && row.model.trim(),where+' missing provider or model');
    assert(typeof row.on==='boolean' && typeof row.pass==='boolean',where+' missing on or pass flag');
    assert(['completed','error','interrupted'].includes(row.status) && (!row.pass || row.status==='completed'),where+' invalid completion state');
    assert(typeof row.hash==='string' && /^[a-f0-9]{64}$/.test(row.hash),where+' invalid input SHA-256');
    assert(Array.isArray(row.tools) && row.tools.every(n=>typeof n==='string' && n.length),where+' invalid tools');
    for (const key of ['ms','hits','included']) assert(count(row[key]),where+' invalid '+key);
    for (const key of ['input','output','cached']) assert(row[key]===null || count(row[key]),where+' missing or invalid '+key);
    assert(row.provider==='codex' ? row.requests===null : count(row.requests),where+' invalid model request count');
    assert(row.cached===null || (row.input!==null && row.cached<=row.input),where+' cached input exceeds input');
    assert(row.on || (row.hits===0 && row.included===0),where+' disabled arm has predictive evidence');
    rows.push({...row,
      ...(row.status!=='completed'?{input:null,output:null,cached:null}:{}),
      tools:row.tools.length,toolErrors:row.tools.filter(n=>n.endsWith('!')).length,
      total:row.status!=='completed'||row.input===null || row.output===null ? null : row.input+row.output,
      uncached:row.status!=='completed'||row.cached===null ? null : row.input-row.cached
    });
  }
  assert(rows.length,file+' is empty');
  return rows;
}

function side(rows) {
  const passed=rows.filter(r=>r.pass).length;
  const data={passed,passRatePct:ratio(passed,rows.length),completed:rows.filter(r=>r.status==='completed').length};
  // A missing measurement poisons only its own aggregate. Never replace it
  // with zero or treat cached input as an additional category of tokens.
  for (const key of metrics) {
    data[key]=rows.length && rows.every(r=>r[key]!==null) ? rows.reduce((n,r)=>n+r[key],0) : null;
  }
  data.meanMs=rows.length ? round2(data.ms/rows.length) : null;
  return data;
}

function summarize(pairs) {
  const off=side(pairs.map(p=>p.off)),on=side(pairs.map(p=>p.on));
  const reductionPct={};
  for (const key of metrics) {
    reductionPct[key]=on[key]===null ? null : ratio(off[key]-on[key],off[key]);
  }
  return {
    pairs:pairs.length,offFirst:pairs.filter(p=>p.offFirst).length,
    faster:pairs.filter(p=>p.on.ms<p.off.ms).length,
    tied:pairs.filter(p=>p.on.ms===p.off.ms).length,
    passRateChangePp:pairs.length ? ratio(on.passed-off.passed,pairs.length) : null,
    off,on,reductionPct
  };
}

function report(files) {
  const groups=new Map(),hashes=new Map();
  for (const {file,text} of files) {
    const batches=new Map();
    for (const row of parse(text,file)) {
      const {provider,model,id,round,hash}=row;
      const key=JSON.stringify([provider,model]);
      if (!groups.has(key)) groups.set(key,{provider,model,rounds:[],pairs:[]});
      if (!batches.has(key)) batches.set(key,new Map());
      const rounds=batches.get(key);
      if (!rounds.has(round)) rounds.set(round,new Map());
      const cases=rounds.get(round);
      if (!cases.has(id)) cases.set(id,{id,offFirst:!row.on});
      const pair=cases.get(id), arm=row.on?'on':'off';
      const where=file+' '+provider+' '+model+' round '+round+' '+id;
      assert(!pair[arm],where+' duplicate '+arm);
      assert(!hashes.has(id) || hashes.get(id)===hash,where+' input SHA-256 differs from the other rows');
      hashes.set(id,hash);
      pair[arm]=row;
    }
    for (const [key,rounds] of batches) {
      const group=groups.get(key);
      for (let r=1;r<=Math.max(...rounds.keys());r++) {
        const where=file+' '+group.provider+' '+group.model+' round '+r;
        assert(rounds.has(r),where+' missing');
        const pairs=taskIds.map(id=>{
          const pair=rounds.get(r).get(id);
          assert(pair?.off && pair?.on,where+' '+id+' needs both arms with matching provider and model');
          return pair;
        });
        group.rounds.push({file,round:r,...summarize(pairs)});
        group.pairs.push(...pairs);
      }
    }
  }
  return {
    notes:{
      reductionPct:'100 * (off - on) / off on sums. Positive means lower with prediction. Null means missing or a zero baseline.',
      total:'input + output. cached is part of input. uncached = input - cached. Token counts are not billing or quota.',
      requests:'API request attempts only. Codex request counts are unknown. Tool calls include failed calls.',
      pass:'Recorded key-value check and completed status. No independent grading of prose or units.',
      bothPassed:'Descriptive subset. Both arms passed on the same task, model and round. Always compare against all.',
      timing:'Milliseconds measured around workspace.run, including local preparation and session start. Connection excluded.'
    },
    hashes:Object.fromEntries(hashes),
    groups:[...groups.values()].map(({provider,model,pairs,rounds})=>({
      provider,model,all:summarize(pairs),
      bothCompleted:summarize(pairs.filter(p=>p.off.status==='completed'&&p.on.status==='completed')),
      bothPassed:summarize(pairs.filter(p=>p.off.pass && p.on.pass)),
      tasks:Object.fromEntries(taskIds.map(id=>[id,summarize(pairs.filter(p=>p.id===id))])),
      rounds
    }))
  };
}

if (require.main===module) {
  try {
    const files=expand(process.argv.slice(2));
    const results=report(files.map(f=>({file:path.basename(f),text:fs.readFileSync(f,'utf8')})));
    console.log(JSON.stringify(results,null,2));
  } catch (err) {
    console.error(err.message);
    process.exitCode=1;
  }
}
module.exports={expand,report};
