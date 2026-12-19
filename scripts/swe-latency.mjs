// Paired foreground timing over the same held-out reads as replay-swe.mjs.
// Run only against trusted local builds. Treat all upstream snapshots as data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createDirectMcp } from '../dist/index.js';

const [previous, ...dirs] = process.argv.slice(2);
assert(previous && dirs.length, 'Usage: node scripts/swe-latency.mjs <0.10 dist> <snapshot directory> [...]');
const roots = dirs.map(dir => fs.realpathSync(dir));
const old = (await import(pathToFileURL(path.resolve(previous, 'index.js')))).createDirectMcp;
const records = JSON.parse(fs.readFileSync(new URL('./swe-views.json', import.meta.url), 'utf8'));
const holdout = records.cases.filter(row => row.split === 'heldOut');
delete process.env.FORESHADOW_HABITS;

// Across six passes each condition runs twice in each time slot. The interval
// gives the event loop an opportunity to run, never an explicit prefetch barrier.
const intervalMs = 5;
const orders = ['BCA','CAB','ABC','ACB','BAC','CBA'];
const modes = { B: 'baseline', C: 'cacheOnly', A: 'adaptive' };
const trials = [];
for (let pass = 0; pass < orders.length; pass++) {
  for (const [i, row] of holdout.entries()) {
    assert(/^[\w.-]+-\d+$/.test(row.id));
    const folder = roots.find(r => fs.existsSync(path.join(r, row.id + '.json')));
    assert(folder, 'Missing snapshot for ' + row.id);
    const root = fs.realpathSync(path.join(folder, row.id));
    assert.equal(path.dirname(root), folder);
    const archive = JSON.parse(fs.readFileSync(path.join(folder, row.id + '.json'), 'utf8'));
    assert.equal(archive.sha256, row.archiveSHA256);
    assert.equal(archive.url, 'https://codeload.github.com/' + row.repo + '/tar.gz/' + row.commit);
    for (const condition of orders[(pass + i) % orders.length]) {
      const create = condition === 'B' ? old : createDirectMcp;
      let summary;
      const peer = create({
        workspaceRoot: root, prefetch: condition === 'C' ? 'off' : 'adaptive',
        gitHistory: false, taskType: 'auto',
        onStats(event) { if (event.event === 'summary') summary = event; },
      });
      const digest = createHash('sha256');
      let ms = 0;
      try {
        for (const [index, [, file, startLine, endLine]] of row.reads.entries()) {
          assert(/^[\w./-]+\.py$/.test(file) && !file.includes('..') && !file.startsWith('/'));
          if (index > 0) await delay(intervalMs);
          const args = { path: file, startLine, ...(endLine > 0 ? { endLine } : {}) };
          const request = {
            jsonrpc: '2.0', id: index + 1, method: 'tools/call',
            params: { name: 'read_file', arguments: args },
          };
          const start = performance.now();
          const reply = await peer.server.handleJsonRpc(request);
          ms += performance.now() - start;
          assert(!reply.error && !reply.result.isError, row.id + ' read ' + (index + 1));
          digest.update(JSON.stringify([reply.result.content, reply.result.structuredContent.result]));
        }
      } finally {
        await peer.close();
      }
      assert.equal(digest.digest('hex'), row.contentSHA256, row.id + ': changed user-visible result');
      assert.equal(summary.failed, 0);
      assert.equal(summary.completedHits + summary.inFlightHits + summary.directExecutions, row.reads.length);
      trials.push({ id: row.id, pass, mode: modes[condition], us: Math.round(ms * 1000),
        direct: summary.directExecutions, hits: summary.predictionHits ?? 0, inFlight: summary.inFlightHits });
    }
  }
}
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return (sorted[half] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
}
const totals = {};
for (const mode of Object.values(modes)) {
  const rows = trials.filter(r => r.mode === mode);
  const ms = orders.map((_, p) => rows.filter(r => r.pass === p).reduce((s, r) => s + r.us, 0) / 1000);
  totals[mode] = { ms, medianMs: Number(median(ms).toFixed(4)) };
}
console.log(JSON.stringify({
  baseline: records.baseline, node: process.version, platform: process.platform, arch: process.arch,
  intervalMs, orders, modes, cases: holdout.length,
  readsPerPass: holdout.reduce((sum, row) => sum + row.reads.length, 0), totals, trials,
}, null, 2));
