import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { it, type TestContext } from 'node:test';
import {
  createDirectMcp, PathGuard, SwanContainmentLattice,
  type DirectStats, type ResolvedToolEnvelope,
} from '../src/index.js';

async function workspace(t: TestContext) {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-direct-'));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  await fs.mkdir(path.join(ws, 'src'));
  const files = {
    'main.ts': 'import { rate } from "./rate.js";\nexport const charge = rate;\n',
    'rate.ts': '// example\r\nexport const rate = "上海";\r\n',
    'change.py': 'from .unused import helper\n',
    'unused.py': 'from .nested import helper\n',
    'nested.py': 'def helper(): return 1\n',
    'query.ts': 'export const needleLookup = 7;\n',
  };
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(ws, 'src', name), text);
  return ws;
}

async function replay(ws: string, off: boolean, t: TestContext) {
  const child = spawn(process.execPath, [
    path.resolve(__dirname, '../src/cli.js'), 'direct', '--workspace', ws,
    '--stats', ...(off ? ['--prefetch', 'off'] : []),
  ], { windowsHide: true, env: {}, signal: t.signal });
  const exit = once(child, 'close');
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const out = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const stats = readline.createInterface({ input: child.stderr })[Symbol.asyncIterator]();
  const nextStat = async (): Promise<DirectStats> => JSON.parse((await stats.next()).value);
  let id = 0;
  const rpc = async (method: string, params: object = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const reply = JSON.parse((await out.next()).value);
    assert.equal(reply.id, id);
    return reply;
  };
  const traces: { source: string; text: string; result: unknown }[] = [];
  const call = async (name: string, args: object) => {
    const { result } = await rpc('tools/call', { name, arguments: args });
    traces.push({ source: result.structuredContent.source, text: result.content[0].text,
      result: result.structuredContent.result });
  };
  const warmed = async (count: number) => {
    if (off) return;
    const stats = await nextStat();
    assert.equal(stats.event, 'prefetch');
    assert.equal(stats.completed, count);
  };
  await rpc('initialize', { protocolVersion: '2024-11-05' });
  const tools = (await rpc('tools/list')).result.tools;
  for (const tool of tools) {
    assert.deepEqual(tool.annotations, { readOnlyHint: true, destructiveHint: false, openWorldHint: false });
  }
  assert.deepEqual(tools.map((tool: { name: string }) => tool.name), ['read_file', 'list_dir', 'grep_search']);
  assert.equal((await rpc('tools/call', { name: 'write_file', arguments: {} })).error.code, -32602);
  await call('read_file', { path: 'src/main.ts' });
  await warmed(1);
  await call('read_file', { path: 'src/rate.ts', startLine: 2, endLine: 2 });
  await call('read_file', { path: 'src/change.py' });
  await warmed(2);
  // A change of plan. The unrequested dependency does not recursively warm nested.py.
  await call('read_file', { path: 'src/nested.py' });
  await call('grep_search', { path: 'src', pattern: 'needleLookup' });
  await warmed(3);
  await call('read_file', { path: 'src/query.ts' });
  child.stdin.end();
  const summary = await nextStat();
  assert.equal(summary.event, 'summary');
  assert.deepEqual(await exit, [0, null]);
  return { traces, summary };
}

it('pure stdio CLI predicts from tool results, misses safely and returns identical text and data with prefetch off',
  { timeout: 15_000 }, async t => {
    const ws = await workspace(t);
    const control = await replay(ws, true, t);
    const direct = await replay(ws, false, t);
    assert.deepEqual(control.traces.map(r => r.source), Array(6).fill('direct_execution'));
    assert.deepEqual(direct.traces.map(r => r.source), [
      'direct_execution', 'swan_completed_hit', 'direct_execution',
      'direct_execution', 'direct_execution', 'swan_completed_hit',
    ]);
    assert.deepEqual(direct.traces.map(r => r.text), control.traces.map(r => r.text));
    assert.deepEqual(direct.traces.map(r => r.result), control.traces.map(r => r.result));
    assert.equal(control.summary.attempted, 0);
    assert.equal(direct.summary.attempted, 3);
    assert.equal(direct.summary.completedHits, 2);
    assert.equal(direct.summary.failed, 0);
    assert.equal(direct.summary.admittedBytes,
      (await Promise.all(['rate.ts', 'unused.py', 'query.ts'].map(name => fs.stat(path.join(ws, 'src', name)))))
        .reduce((n, file) => n + file.size, 0));
  });

it('skips large imports, unresolved hints and ambiguous grep without changing the response', async t => {
  const ws = await workspace(t);
  const stats: DirectStats[] = [];
  const session = createDirectMcp({ workspaceRoot: ws, onStats: value => stats.push(value) });
  await fs.writeFile(path.join(ws, 'src/large.ts'), 'x'.repeat(128 * 1024 + 1));
  await fs.writeFile(path.join(ws, 'src/start.ts'), 'import "./large.ts";\nimport "./missing.ts";\n');
  for (const [name, args] of [
    ['read_file', { path: 'src/start.ts' }],
    ['grep_search', { pattern: 'helper' }],
    ['grep_search', { pattern: 'helper', maxResults: 1 }],
  ]) {
    const response = await session.server.handleJsonRpc({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
    });
    assert(!response?.error);
  }
  await session.close();
  assert.equal(stats.length, 1);
  assert.equal(stats[0].attempted, 0);
});

it('a foreground read retries if the matching in-flight prediction exceeds its byte budget', async t => {
  const ws = await workspace(t);
  let calls = 0;
  const cache = new SwanContainmentLattice(new PathGuard(ws), {
    onUnderlyingExecution: kind => { if (kind === 'read_file') calls++; },
  });
  const prediction = cache.prefetchWideRead('src/main.ts', 1);
  const direct = cache.resolveReadFile({ kind: 'read_file', path: 'src/main.ts', startLine: 1, endLine: 1 });
  await assert.rejects(prediction, /byte limit/);
  const result: ResolvedToolEnvelope<{ content: string }> = await direct;
  assert.equal(result.source, 'direct_execution');
  assert.equal(result.result.content, 'import { rate } from "./rate.js";\n');
  assert.equal(calls, 2);
});

it('refreshes completed directory and search results across external editor changes', async t => {
  const ws = await workspace(t);
  const session = createDirectMcp({ workspaceRoot: ws });
  t.after(session.close);
  const invoke = async (name: string, args: object) => {
    const response = await session.server.handleJsonRpc({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
    });
    return (response?.result as { structuredContent: { result: unknown } }).structuredContent.result;
  };
  const list = () => invoke('list_dir', { path: 'src' });
  const grep = () => invoke('grep_search', { path: 'src', pattern: 'newlyAdded' });
  const beforeList = await list();
  const beforeGrep = await grep();
  await fs.writeFile(path.join(ws, 'src/new.ts'), 'export const newlyAdded = true;\n');
  assert.notDeepEqual(await list(), beforeList);
  assert.notDeepEqual(await grep(), beforeGrep);
});
