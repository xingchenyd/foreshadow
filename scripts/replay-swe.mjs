// Offline, read-only file replay. See docs/PREDICTION_REAL.md for the sampling protocol.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createDirectMcp } from '../dist/index.js';

const records = JSON.parse(fs.readFileSync(new URL('./swe-views.json', import.meta.url), 'utf8'));
const args = process.argv.slice(2);
const previous = args[0] === '--previous-dist'
  ? (await import(pathToFileURL(path.resolve(args.splice(0, 2)[1], 'index.js')))).createDirectMcp : undefined;
const roots = args.map(root => fs.realpathSync(root));
assert(roots.length, 'Usage: node scripts/replay-swe.mjs <snapshot directory> [...]');
delete process.env.FORESHADOW_HABITS;

async function replay(root, sample, prefetch, taskType = 'auto', create = createDirectMcp) {
  const digest = createHash('sha256');
  const warmed = new Map();
  const distances = [];
  let shortlist, stats, index = 0;
  const peer = create({
    workspaceRoot: root, prefetch, gitHistory: false, taskType,
    onPrediction: rows => { shortlist = rows; },
    onStats: event => {
      if (event.event === 'summary') stats = event;
      if (event.event === 'prefetch' && event.prediction) {
        const file = shortlist[event.prediction.rank - 1].path;
        warmed.set(file, { index, bytes: fs.statSync(path.join(root, file)).size });
      }
    },
  });
  try {
    for (const [, file, startLine, endLine] of sample.reads) {
      assert(/^[\w./-]+\.py$/.test(file) && !file.includes('..') && !file.startsWith('/'));
      const args = { path: file, startLine, ...(endLine > 0 ? { endLine } : {}) };
      const reply = await peer.server.handleJsonRpc({
        jsonrpc: '2.0', id: ++index, method: 'tools/call',
        params: { name: 'read_file', arguments: args },
      });
      assert(!reply.error && !reply.result.isError, sample.id + ' read ' + index);
      const { result, prediction } = reply.result.structuredContent;
      digest.update(JSON.stringify([reply.result.content, result]));
      if (prediction) {
        const trial = warmed.get(file);
        assert(trial && index > trial.index);
        distances.push(index - trial.index);
        warmed.delete(file);
      }
      // Equal opportunity for a prediction to finish. No timing claims.
      await peer.waitForPrefetch();
    }
  } finally {
    await peer.close();
  }
  assert.equal(digest.digest('hex'), sample.contentSHA256, sample.id + ': changed user-visible content');
  assert.equal(stats.failed, 0);
  assert.equal(stats.inFlightHits, 0);
  assert.equal(stats.directExecutions + stats.completedHits, index);
  const result = {
    foreground: stats.directExecutions, warmed: stats.completed,
    hits: distances.length, nextReads: distances.filter(d => d === 1).length,
    secondReads: distances.filter(d => d === 2).length, laterReads: distances.filter(d => d > 2).length,
    bytes: stats.admittedBytes, unused: [...warmed.values()].reduce((total, x) => total + x.bytes, 0),
  };
  assert.equal(stats.predictionHits ?? 0, result.hits);
  assert.equal(result.warmed, result.hits + warmed.size);
  if (stats.adaptive) {
    assert.equal(stats.adaptive.unusedBytes, result.unused);
    assert.equal(stats.adaptive.lateHits, result.laterReads);
    if ('immediateHits' in stats.adaptive) {
      assert.equal(stats.adaptive.immediateHits, result.nextReads);
      assert.equal(stats.adaptive.secondHits, result.secondReads);
    }
  }
  return result;
}

const splits = {};
const cases = [];
for (const row of records.cases) {
  const { id, split, reads } = row;
  assert(/^[\w.-]+-\d+$/.test(id));
  const folder = roots.find(r => fs.existsSync(path.join(r, id + '.json')));
  assert(folder, 'Missing source snapshot for ' + id);
  const root = fs.realpathSync(path.join(folder, id));
  assert.equal(path.dirname(root), folder);
  const archive = JSON.parse(fs.readFileSync(path.join(folder, id + '.json'), 'utf8'));
  assert.equal(archive.sha256, row.archiveSHA256);
  assert.equal(archive.url, 'https://codeload.github.com/' + row.repo + '/tar.gz/' + row.commit);
  const modes = { baseline: { ...row.baseline } };
  if (previous) {
    const old = await replay(root, row, 'adaptive', 'auto', previous);
    assert.deepEqual(old, row.baseline, 'Baseline differs for ' + id);
  }
  for (const strategy of ['off', 'smart', 'adaptive']) modes[strategy] = await replay(root, row, strategy);
  modes.test = await replay(root, row, 'adaptive', 'test');
  const same = reads.slice(1).filter((r, i) => reads[i][1] === r[1]).length;
  const changes = Math.max(0, reads.length - 1) - same;
  const group = splits[split] ??= { cases: 0, reads: 0, uniqueFiles: 0, same: 0, changes: 0, modes: {} };
  group.cases++;
  group.reads += reads.length;
  group.uniqueFiles += new Set(reads.map(r => r[1])).size;
  group.same += same;
  group.changes += changes;
  for (const [mode, result] of Object.entries(modes)) {
    const aggregate = group.modes[mode] ??= {};
    result.ordinaryHits = reads.length - result.foreground - result.hits;
    for (const [key, value] of Object.entries(result)) aggregate[key] = (aggregate[key] || 0) + value;
  }
  cases.push({ id, split, reads: reads.length, same, changes, modes });
}
console.log(JSON.stringify({ baseline: records.baseline, splits, cases }, null, 2));
