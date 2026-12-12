// npm run build && node scripts/eval-prediction.mjs [--details]
// Same foreground calls in fresh direct MCP sessions. Wait for the predictor between
// calls to isolate ranking and useful I/O. No model, network or timing claims.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createDirectMcp } from '../dist/index.js';

const repo = fileURLToPath(new URL('../', import.meta.url));
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-prediction-'));
const fixture = {
  'src/order.ts': 'import { log } from "./logger.js";\nimport { price as cost } from "./money.js";\nexport const total = cost(7);\n',
  'src/logger.ts': 'export function log() { return true; }\n',
  'src/money.ts': 'export function price(qty: number) { return qty * 4; }\n',
  'tests/order.test.ts': 'test("empty order", () => {});\n',
  'src/sync.ts': 'export function syncState() {}\n',
  'src/run.ts': 'syncState();\n',
  'tests/run.test.ts': '// syncState\n',
  'src/api.py': 'from .other import helper\nfrom .parse import parse as decode\ndecode()\n',
  'src/other.py': 'def helper(): return 0\n',
  'src/parse.py': 'def parse(): return 1\n',
  'src/plain.ts': 'import "./logger.ts";\n',
  'src/one.ts': 'export const singletonName = true;\n',
  'src/account.ts': 'export const account = 0;\n',
  'src/balance.ts': 'export const balance = 0;\n',
  'src/unused.ts': 'export const other = 1;\n',
  'src/entry.c': '#include "feature.h"\nint main(void) { return 0; }\n',
  'src/feature.h': 'int sum(int x, int y);\n',
};
const read = file => ['read_file', { path: file }];
const search = pattern => ['grep_search', { pattern }];
const workload = [
  // Include alternate choices after the same first request and a deliberate unrelated miss.
  ['simple', 'explore', 'src/plain.ts', 'src/logger.ts'],
  ['single search', 'explore', search('singletonName'), 'src/one.ts'],
  ['called alias', 'debug', 'src/order.ts', 'src/money.ts'],
  ['first import instead', 'explore', 'src/order.ts', 'src/logger.ts'],
  ['sibling dependency', 'explore', 'src/order.ts', 'src/money.ts', 'src/logger.ts'],
  ['source to test', 'test', 'src/order.ts', 'tests/order.test.ts'],
  ['test to source', 'auto', 'tests/order.test.ts', 'src/order.ts'],
  ['Python alias', 'edit', 'src/api.py', 'src/parse.py'],
  ['definition', 'explore', search('syncState'), 'src/sync.ts'],
  ['caller', 'debug', search('syncState'), 'src/run.ts'],
  ['test search', 'test', search('syncState'), 'tests/run.test.ts'],
  ['local header', 'explore', 'src/entry.c', 'src/feature.h'],
  ['co-change', 'edit', 'src/account.ts', 'src/balance.ts'],
  ['unrelated', 'edit', 'src/order.ts', 'src/unused.ts'],
];

// Fixed, hand-authored navigation on actual Foreshadow source. No access logs or model traces.
const project = [
  ['transport usage', 'explore', 'src/proxy/sse-proxy.ts', 'src/proxy/provider-usage.ts'],
  ['runtime', 'debug', 'src/runtime.ts', 'src/utils/path-guard.ts', 'src/types.ts'],
  ['tool formatting', 'explore', 'src/mcp/mcp-server.ts', 'src/mcp/compact.ts', 'src/types.ts'],
  ['containment', 'explore', 'src/containment/lattice-cache.ts', 'src/containment/projections.ts', 'src/utils/path-guard.ts'],
  ['stream prediction', 'debug', 'src/speculator/speculator.ts', 'src/speculator/stream-parser.ts'],
  ['shadow changes', 'edit', 'src/shadow/shadow-engine.ts', 'src/shadow/merkle-manifest.ts', 'src/shadow/risk-classifier.ts'],
  ['dependency graph', 'explore', 'src/mcp/direct.ts', 'src/mcp/prediction.ts', 'src/mcp/history.ts'],
  ['usage tests', 'test', 'src/proxy/provider-usage.ts', 'tests/provider-usage.test.ts'],
  ['CLI', 'explore', 'src/cli.ts', 'src/mcp/direct.ts', 'src/mcp/mcp-server.ts'],
];

// A second project baseline with no chosen navigation order. For every ordered,
// unique static source-to-source edge, replay the importer and then that target.
// The TypeScript compiler finds the edges independently of Foreshadow's parser.
async function sourceFiles() {
  const directory = path.join(repo, 'src');
  return (await fs.readdir(directory, { recursive: true })).filter(file => file.endsWith('.ts'))
    .map(file => 'src/' + file.split(path.sep).join('/')).sort();
}

async function allRelativeEdges() {
  const files = await sourceFiles();
  const routes = [];
  for (const file of files) {
    const source = ts.createSourceFile(file, await fs.readFile(path.join(repo, file), 'utf8'), ts.ScriptTarget.Latest);
    const edges = new Set();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier?.text;
      if (!specifier?.startsWith('.')) continue;
      const resolved = path.posix.join(path.posix.dirname(file), specifier).replace(/\.js$/, '.ts');
      for (const candidate of [resolved, resolved + '.ts', resolved + '/index.ts']) {
        if (files.includes(candidate) && candidate !== file) { edges.add(candidate); break; }
      }
    }
    for (const target of [...edges].sort()) routes.push([file + ' -> ' + target, 'explore', file, target]);
  }
  assert(routes.length);
  return routes;
}

// Eight deterministic permutations of every source file. Each file appears
// exactly once per trace. No next-file information is passed to the predictor.
async function shuffledSources() {
  const files = await sourceFiles();
  const traces = [];
  for (let seed = 1; seed <= 8; seed++) {
    let state = seed;
    const permutation = [...files];
    for (let i = permutation.length - 1; i > 0; i--) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const j = Math.floor((state / 2 ** 32) * (i + 1));
      [permutation[i], permutation[j]] = [permutation[j], permutation[i]];
    }
    traces.push(['shuffle-' + seed, 'auto', ...permutation]);
  }
  return traces;
}

// No feedback labels are injected. The client ignores consecutive explicit
// dependencies, then starts following the same kind of hint in the same session.
const lowReuse = ['ignored dependencies', 'auto'];
const recovery = ['ignored then followed', 'auto'];
const phaseLength = 12;
for (let i = 0; i < phaseLength * 2; i++) {
  const root = 'sequences/source-' + i + '.ts';
  const target = 'sequences/target-' + i + '.ts';
  fixture[root] = 'import "./target-' + i + '.ts";\n';
  fixture[target] = 'export const value = ' + i + ';\n';
  lowReuse.push(root);
  recovery.push(root);
  if (i >= phaseLength) recovery.push(target);
}

async function prepare() {
  for (const [file, text] of Object.entries(fixture)) {
    const target = path.join(scratch, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, text);
  }
  // All Git writes are in the disposable fixture. Use an empty global config and no user hooks.
  const git = (...args) => execFileSync('git', [
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=empty-hooks',
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd: scratch, windowsHide: true, stdio: 'pipe', env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  } });
  git('init', '-q');
  for (let i = 0; i < 2; i++) {
    if (i) for (const f of ['account', 'balance']) await fs.appendFile(path.join(scratch, 'src', f + '.ts'), '// update\n');
    git('add', '--', 'src/account.ts', 'src/balance.ts');
    git('commit', '-qm', 'Fixture change ' + i);
  }
}

async function replay(root, [name, task, ...steps], mode) {
  const ranked = mode.startsWith('smart') || mode.startsWith('adaptive');
  const stats = [];
  const warmedAt = new Map();
  let shortlist = [], currentStep = -1, immediate = 0, withinTwo = 0;
  const peer = createDirectMcp({
    workspaceRoot: root, prefetch: mode.split('-')[0],
    taskType: mode.endsWith('-auto') ? 'auto' : task,
    gitHistory: mode.endsWith('-git'),
    onPrediction: items => { shortlist = items; },
    onStats: ev => {
      stats.push(ev);
      if (ev.event === 'prefetch' && ev.prediction) {
        warmedAt.set(shortlist[ev.prediction.rank - 1].path, currentStep);
      }
    },
  });
  const hash = createHash('sha256');
  const seen = new Set();
  let hits = 0, reused = 0, reads = 0, transitions = 0;
  const signals = [];
  let midpoint;
  try {
    for (const [id, step] of steps.entries()) {
      currentStep = id;
      const [tool, args] = typeof step === 'string' ? read(step) : step;
      const reply = await peer.server.handleJsonRpc({
        jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: args },
      });
      assert(!reply.error && !reply.result.isError, name + ': tool failed');
      const { source, result, prediction } = reply.result.structuredContent;
      hash.update(JSON.stringify([reply.result.content, result]));
      if (tool === 'read_file') {
        assert(!seen.has(args.path), 'Repeated foreground reads confound cache attribution');
        seen.add(args.path);
        reads++;
        if (id > 0) transitions++;
        if (source === 'swan_completed_hit') {
          hits++;
          reused += (await fs.stat(path.join(root, args.path))).size;
          if (ranked) {
            assert(prediction);
            const gap = id - warmedAt.get(args.path);
            assert(gap >= 1);
            if (gap === 1) immediate++;
            if (gap <= 2) withinTwo++;
            signals.push(prediction.reasons);
          }
        } else assert.equal(source, 'direct_execution');
      }
      await peer.waitForPrefetch();
      if (name === recovery[0] && id + 1 === phaseLength) {
        midpoint = { attempts: stats.at(-1)?.attempted ?? 0, hits };
      }
    }
  } finally {
    await peer.close();
  }
  const { attempted, failed, admittedBytes, directExecutions, gitHistory, predictionHits, adaptive } = stats.at(-1);
  if (adaptive) assert.equal(adaptive.unusedBytes, admittedBytes - reused);
  if (ranked) assert.equal(predictionHits, hits);
  assert.ok(attempted <= Math.min(steps.length, 64) && admittedBytes <= attempted * 128 * 1024);
  assert.equal(failed, 0);
  if (mode.endsWith('-git')) assert.equal(gitHistory, 'ready');
  assert.equal(directExecutions + hits, steps.length);
  assert.ok(reused <= admittedBytes);
  return {
    name, task, mode, calls: steps.length, reads, transitions, hits, attempted,
    directExecutions, admittedBytes, unusedBytes: admittedBytes - reused, signals,
    ...(ranked ? { immediate, withinTwo } : {}),
    sha256: hash.digest('hex'), ...(adaptive ? { adaptive } : {}),
    ...(midpoint ? { firstPhase: midpoint, recoveryPhase: {
      attempts: attempted - midpoint.attempts, hits: hits - midpoint.hits, opportunities: phaseLength,
    } } : {}),
  };
}

async function evaluate(root, tasks, modes) {
  const runs = [];
  for (const task of tasks) {
    const control = await replay(root, task, 'off');
    runs.push(control);
    for (const mode of modes) {
      const run = await replay(root, task, mode);
      assert.equal(run.sha256, control.sha256, 'Tool output differs from off for ' + task[0]);
      runs.push(run);
    }
  }
  const summary = ['off', ...modes].map(mode => {
    const rows = runs.filter(r => r.mode === mode);
    const sum = key => rows.reduce((n, row) => n + row[key], 0);
    return { mode, traces: tasks.length, calls: sum('calls'), reads: sum('reads'), transitions: sum('transitions'),
      hits: sum('hits'), attempts: sum('attempted'), direct: sum('directExecutions'), bytes: sum('admittedBytes'),
      unusedBytes: sum('unusedBytes'), matchingOutputs: sum('calls'),
      ...(rows[0].immediate !== undefined ? { immediate: sum('immediate'), withinTwo: sum('withinTwo') } : {}),
      ...(rows[0].adaptive ? { feedbackSkips: rows.reduce((n, row) => n + row.adaptive.feedback, 0),
        lateHits: rows.reduce((n, row) => n + row.adaptive.lateHits, 0) } : {}),
      ...(rows[0].recoveryPhase ? { firstPhase: rows[0].firstPhase, recoveryPhase: rows[0].recoveryPhase } : {}) };
  });
  return { summary, ...(process.argv.includes('--details') ? { runs } : {}) };
}

try {
  await prepare();
  const modes = ['balanced', 'smart-auto', 'adaptive-auto', 'smart-task', 'adaptive-task'];
  const fixtureRuns = await evaluate(scratch, workload, [...modes, 'smart-task-git', 'adaptive-task-git']);
  const sourceRuns = await evaluate(repo, project, modes);
  const controls = ['balanced', 'smart-auto', 'adaptive-auto'];
  const allEdges = await evaluate(repo, await allRelativeEdges(), controls);
  const permutations = await shuffledSources();
  const shuffled = await evaluate(repo, permutations, controls);
  const partial = permutations.map(([name, task, ...files]) =>
    [name, task, ...files.slice(0, Math.ceil(files.length / 2))]);
  const partialShuffle = await evaluate(repo, partial, controls);
  const lowHit = await evaluate(scratch, [lowReuse], controls);
  const recovered = await evaluate(scratch, [recovery], controls);
  console.log(JSON.stringify({ fixture: fixtureRuns, foreshadow: sourceRuns, allEdges, shuffled, partialShuffle, lowHit, recovered }, null, 2));
} finally {
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
