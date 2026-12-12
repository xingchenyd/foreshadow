import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { it, type TestContext } from 'node:test';
import { setImmediate as next } from 'node:timers/promises';
import {
  compactToolText,
  decodeCompactToolText,
  ForeshadowMcpServer,
  ForeshadowRuntime,
  MarkovPredictor,
  ThinkingSpeculator,
  WorkspaceTrie,
} from '../src/index.js';

async function fixture(t: TestContext): Promise<string> {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-policy-'));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  await fs.mkdir(path.join(ws, 'src'));
  for (const name of ['alpha', 'beta', 'gamma', 'delta', 'epsilon']) {
    await fs.writeFile(path.join(ws, 'src', name + '.ts'),
      'export const ' + name + ' = "示例";\r\n// second\\line\r\n');
  }
  return ws;
}

it('compact text round-trips exact readable results including truncation, CRLF, UTF-8 and empty rows', async t => {
  const runtime = new ForeshadowRuntime({ workspaceRoot: await fixture(t), prefetch: 'off' });
  t.after(() => runtime.close());
  const compact = new ForeshadowMcpServer(runtime, { output: 'compact' });
  const legacy = new ForeshadowMcpServer(runtime);
  for (const [name, args] of [
    ['read_file', { path: 'src/alpha.ts' }],
    ['list_dir', { path: '', maxDepth: 2 }],
    ['grep_search', { pattern: '示例', includeGlob: '*.ts', maxResults: 2 }],
    ['grep_search', { pattern: 'no_matches' }],
  ] as const) {
    const req = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } as const;
    const response = await compact.handleJsonRpc(req);
    assert(!response?.error);
    type ToolResult = { content: { text: string }[]; structuredContent: { result: unknown } };
    const result = response?.result as ToolResult;
    const original = (await legacy.handleJsonRpc(req))?.result as ToolResult;
    const wireResult = JSON.parse(JSON.stringify(result.structuredContent.result));
    assert.deepEqual(result.structuredContent.result, original.structuredContent.result);
    assert.equal(original.content[0].text, JSON.stringify(original.structuredContent, null, 2));
    assert.deepEqual(decodeCompactToolText(name, result.content[0].text), wireResult);
    assert(result.content[0].text.length < original.content[0].text.length);
  }
  assert.equal(runtime.getMetrics().totalToolRequests, 8);
  assert.equal(runtime.getMetrics().speculationsDispatched, 0);
  assert.throws(() => decodeCompactToolText('grep_search', '{"columns":[],"matches":[]}'));
});

it('compact mode preserves command output, diffs and metrics without invoking a command', () => {
  const receipt = {
    shadowId: 'sample', executionTelemetry: { stdout: 'ok\n', stderr: 'trace\n', exitCode: 2 },
    filesystemDelta: { fileDiffs: [{ unifiedDiff: 'old\nnew\n' }] },
    commitSafety: { canAutoCommit: false },
  };
  for (const [name, data] of [
    ['shadow_exec', { result: receipt, source: 'direct_execution' }],
    ['preview_blast_radius', receipt],
    ['foreshadow_metrics', { swanCompletedHits: 1 }],
    ['write_file', { path: 'example', bytesWritten: 0, newGeneration: 3 }],
  ] as const) {
    const text = compactToolText(name, data);
    assert.deepEqual(decodeCompactToolText(name, text), name === 'shadow_exec' ? receipt : data);
  }
});

it('balanced caps distinct reads across stream fragments and avoids whole-workspace scans', async t => {
  const calls: string[] = [];
  const runtime = new ForeshadowRuntime({
    workspaceRoot: await fixture(t), prefetch: 'balanced',
    latticeHooks: { onUnderlyingExecution: (kind, detail) => { calls.push(kind + ':' + detail); } },
  });
  t.after(() => runtime.close());
  runtime.ingestReasoningChunk('A', '<think>Check the layout of `alphx.ts`. Search for "test". ', 'inline');
  assert.equal(runtime.getMetrics().speculationsDispatched, 0); // fuzzy basename
  runtime.ingestReasoningChunk('A', 'Inspect `alpha.ts`, `beta.ts` and `gamma.ts`. ', 'inline');
  runtime.ingestReasoningChunk('A', 'Check `alpha.ts`, `delta.ts` and `epsilon.ts`.</think>', 'inline');
  runtime.flushReasoningStream('A');
  const stats = runtime.getMetrics();
  assert.equal(stats.speculationsDispatched, 4);
  assert.equal(stats.activeSpeculations, 2);
  assert.equal(stats.queuedSpeculations, 2);
  const deadline = Date.now() + 5_000;
  while (runtime.getMetrics().activeSpeculations && Date.now() < deadline) await next();
  assert.equal(runtime.getMetrics().activeSpeculations, 0);
  for (const name of ['alpha', 'beta', 'gamma', 'delta']) {
    await runtime.readFile('src/' + name + '.ts');
  }
  assert.deepEqual(calls.sort(), ['alpha', 'beta', 'delta', 'gamma'].map(n => 'read_file:src/' + n + '.ts'));
});

it('both policies schedule only the exact configured verification, off schedules nothing', async t => {
  const trie = new WorkspaceTrie(await fixture(t));
  for (const prefetch of ['balanced', 'full', 'off'] as const) {
    const calls: string[] = [];
    const spec = new ThinkingSpeculator(trie, new MarkovPredictor(), {
      onPrefetchReadFile: async p => { calls.push(p); },
      onPrefetchListDir: async () => { calls.push('list'); },
      onPrefetchGrep: async () => { calls.push('grep'); },
      onPrefetchVerifyCmd: async cmd => { calls.push(cmd); },
    }, { prefetch, defaultVerifyCommand: 'npm test' });
    if (prefetch !== 'full') spec.onGrepCompleted(['src/alpha.ts']);
    spec.ingestChunk('s', '<think>Run tests `npm test --extra`, `pytest`, `npm test', 'inline');
    assert.deepEqual(calls, []);
    spec.ingestChunk('s', '`.</think>', 'inline');
    spec.flushStream('s');
    await spec.close();
    assert.deepEqual(calls, prefetch === 'off' ? [] : ['npm test']);
  }
});


it('read-only MCP has three tools, checks direct calls and prevents even configured full-mode verification', async t => {
  const runtime = new ForeshadowRuntime({
    workspaceRoot: await fixture(t), prefetch: 'full', defaultVerifyCommand: 'npm test',
  });
  t.after(() => runtime.close());
  let attempts = 0;
  runtime.shadow.computeHostManifest = async () => {
    attempts++;
    throw new Error('A command must never be dispatched');
  };
  const server = new ForeshadowMcpServer(runtime, { tools: 'read-only', output: 'compact' });
  const manifest = await server.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const { tools } = manifest?.result as { tools: { name: string }[] };
  assert.deepEqual(tools.map(tool => tool.name), ['read_file', 'list_dir', 'grep_search']);
  for (const name of ['write_file', 'shadow_exec', 'preview_blast_radius', 'commit_shadow',
    'rollback_shadow', 'foreshadow_metrics']) {
    const res = await server.handleJsonRpc({
      jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: {} },
    });
    assert.equal(res?.error?.code, -32602);
    assert.match(res?.error?.message ?? '', /Unavailable MCP tool/);
  }
  runtime.ingestReasoningChunk('A', '<think>Run `npm test`.</think>', 'inline');
  runtime.flushReasoningStream('A');
  assert.equal(runtime.getMetrics().speculationsDispatched, 0);
  assert.equal(attempts, 0);
});

it('full without an operator command does not infer one, while directory and grep prefetch still work', async t => {
  const calls: string[] = [];
  const spec = new ThinkingSpeculator(new WorkspaceTrie(await fixture(t)), new MarkovPredictor(), {
    onPrefetchReadFile: async p => { calls.push(p); },
    onPrefetchListDir: async () => { calls.push('list'); },
    onPrefetchGrep: async () => { calls.push('grep'); },
    onPrefetchVerifyCmd: async () => { calls.push('verify'); },
  });
  spec.ingestChunk('A', '<think>Check layout, search for "rareWord", run `npm test`.</think>', 'inline');
  spec.flushStream('A');
  await spec.close();
  assert.deepEqual(calls.sort(), ['grep', 'list']);
});
