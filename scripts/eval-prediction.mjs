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
async function allRelativeEdges() {
  const directory = path.join(repo, 'src');
  const files = (await fs.readdir(directory, { recursive: true })).filter(file => file.endsWith('.ts'))
    .map(file => 'src/' + file.split(path.sep).join('/')).sort();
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
  const isSmart = mode.startsWith('smart');
  const stats = [];
  const peer = createDirectMcp({
    workspaceRoot: root, prefetch: isSmart ? 'smart' : mode,
    taskType: mode === 'smart-auto' ? 'auto' : task,
    gitHistory: mode === 'smart-task-git',
    onStats: ev => stats.push(ev),
  });
  const hash = createHash('sha256');
  const seen = new Set();
  let hits = 0, reused = 0, reads = 0, transitions = 0;
  const signals = [];
  try {
    for (const [id, step] of steps.entries()) {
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
          if (isSmart) {
            assert(prediction);
            signals.push(prediction.reasons);
          }
        } else assert.equal(source, 'direct_execution');
      }
      await peer.waitForPrefetch();
    }
  } finally {
    await peer.close();
  }
  const { attempted, failed, admittedBytes, directExecutions, gitHistory, predictionHits } = stats.at(-1);
  if (isSmart) assert.equal(predictionHits, hits);
  assert.ok(attempted <= Math.min(steps.length, 64) && admittedBytes <= attempted * 128 * 1024);
  assert.equal(failed, 0);
  if (mode === 'smart-task-git') assert.equal(gitHistory, 'ready');
  assert.equal(directExecutions + hits, steps.length);
  assert.ok(reused <= admittedBytes);
  return {
    name, task, mode, calls: steps.length, reads, transitions, hits, attempted,
    directExecutions, admittedBytes, unusedBytes: admittedBytes - reused, signals,
    sha256: hash.digest('hex'),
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
      unusedBytes: sum('unusedBytes'), matchingOutputs: sum('calls') };
  });
  return { summary, ...(process.argv.includes('--details') ? { runs } : {}) };
}

try {
  await prepare();
  const modes = ['balanced', 'smart-auto', 'smart-task'];
  const fixtureRuns = await evaluate(scratch, workload, [...modes, 'smart-task-git']);
  const sourceRuns = await evaluate(repo, project, modes);
  const allEdges = await evaluate(repo, await allRelativeEdges(), ['balanced', 'smart-auto']);
  console.log(JSON.stringify({ fixture: fixtureRuns, foreshadow: sourceRuns, allEdges }, null, 2));
} finally {
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
