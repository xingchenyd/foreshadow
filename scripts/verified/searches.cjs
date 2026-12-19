'use strict';
// A ranking test on public grep outputs. No executable input or tool invocations.
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const previous = '351a3c4d218aa9c9a00d47edef2e5ce34e7a1ec9';
const dev = id => createHash('sha256').update('foreshadow-multi-dev/' + id).digest()[0] < 64;
const columns = ['searches','nextView','possible','novel',
  'beforeTop','beforeRight','afterTop','afterRight','beforeFresh','beforeFreshRight','afterFresh','afterFreshRight'];
const file = path.resolve(__dirname, '../../docs/search-ranks.json');
const read = p => JSON.parse(fs.readFileSync(p,'utf8'));

function score(trace, engines) {
  const seen = new Set(), tried = [new Set(),new Set()];
  const scorers = engines.map(cls => new cls('', 'auto', false, true));
  const counts = columns.map(() => 0);
  let n = -1;
  for (const e of trace.events) {
    assert(e.n > n);
    n = e.n;
    if (e.opened) { seen.add(e.opened); continue; }
    // Pass only the recorded search result. Outcome and all later commands
    // are inaccessible to ranking. Prior selections never train the scorer.
    const proposals = scorers.map((s,i) => {
      const ranked = s.search(e.grep);
      const top = ranked[0]?.path;
      const fresh = ranked.find(r => !seen.has(r.path) && !tried[i].has(r.path))?.path;
      if (fresh) tried[i].add(fresh);
      return {top,fresh};
    });
    const possible = !!e.target && e.grep.matches.some(m => m.file === e.target);
    counts[0]++;
    counts[1] += Number(!!e.target);
    counts[2] += Number(possible);
    counts[3] += Number(possible && !seen.has(e.target));
    for (const [i,{top,fresh}] of proposals.entries()) {
      if (top) {
        counts[4+2*i]++;
        counts[5+2*i] += Number(top === e.target);
      }
      if (fresh) {
        counts[8+2*i]++;
        counts[9+2*i] += Number(fresh === e.target);
      }
    }
  }
  return [trace.traceSHA256,...counts];
}

function summarize(rows, isDev) {
  const totals = columns.map(() => 0);
  const ids = Object.keys(rows);
  assert.equal(ids.length,isDev ? 64 : 236);
  for (const id of ids) {
    assert.match(id,/^[\w.-]+__[\w.-]+-[0-9]+$/);
    assert.equal(dev(id),isDev);
    const [hash,...counts] = rows[id];
    assert.match(hash,/^[0-9a-f]{64}$/);
    assert.equal(counts.length,columns.length);
    assert(counts.every(v => Number.isSafeInteger(v) && v >= 0));
    const [n,next,possible,novel] = counts;
    assert(n >= next && next >= possible && possible >= novel);
    for (const i of [4,6,8,10]) {
      assert(counts[i] <= n && counts[i+1] <= counts[i]);
      assert(counts[i+1] <= (i < 8 ? possible : novel));
    }
    counts.forEach((v,i) => { totals[i] += v; });
  }
  const summary = Object.fromEntries(columns.map((v,i) => [v,totals[i]]));
  const {beforeTop, beforeRight, afterTop, afterRight,
    beforeFresh, beforeFreshRight, afterFresh, afterFreshRight} = summary;
  const accepted = afterFreshRight > beforeFreshRight && afterRight > beforeRight &&
    afterFreshRight / afterFresh >= beforeFreshRight / beforeFresh - .02 &&
    afterRight / afterTop >= beforeRight / beforeTop - .03;
  return {issues: ids.length,...summary,accepted};
}

function main([mode,base,out]) {
  if (mode === '--check') {
    const report=read(file);
    assert.equal(report.previous,previous);
    assert.deepEqual(report.columns,['traceSHA256',...columns]);
    assert.deepEqual(report.summary,summarize(report.rows,false));
    console.log(report.summary);
    return;
  }
  assert(['--held','--dev'].includes(mode) && base,'Pass --check or --dev|--held <previous-dist> [output.json]');
  const folder = mode === '--dev' ? 'search-dev' : 'search-held';
  const engines = [require(path.resolve(base,'mcp/prediction.js')).SmartPredictor,
    require('../../dist/mcp/prediction.js').SmartPredictor];
  const rows = {};
  for (const name of fs.readdirSync(folder).sort()) {
    if (!name.endsWith('.json')) continue;
    const trace = read(path.join(folder,name));
    assert.equal(name,trace.id+'.json');
    rows[trace.id] = score(trace,engines);
  }
  const summary = summarize(rows, mode==='--dev');
  console.log(summary);
  if (out) {
    assert.equal(mode,'--held');
    const data = {previous,columns:['traceSHA256',...columns],summary,rows};
    fs.writeFileSync(out,JSON.stringify(data)+'\n',{flag:'wx'});
  }
}
if(require.main === module)main(process.argv.slice(2));
module.exports={score,summarize};
