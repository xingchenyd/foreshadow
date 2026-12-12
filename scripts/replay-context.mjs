// Local, deterministic inputs. This program never opens an external endpoint.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import http from 'node:http';
import * as os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  ForeshadowRuntime, ForeshadowMcpServer, ForeshadowSseProxy, decodeCompactToolText,
} from '../dist/index.js';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-context-'));
const files = [];
const tasks = [];
const hash = data => createHash('sha256').update(data).digest('hex');

async function prepare() {
  for (const section of ['orders', 'inventory', 'shipping', 'billing']) {
    await fs.mkdir(path.join(root, section));
    for (let n = 1; n <= 5; n++) {
      const file = section + '/item-' + section + '-' + n + '.ts';
      const text = ['// ' + section + ' · 示例 ' + n,
        ...Array.from({length: 12}, (_, i) =>
          'export const item' + n + 'Rate' + i + ' = ' + (n * i) + ';'),
        'export const region = "上海";', ''].join(n % 2 ? '\n' : '\r\n');
      await fs.writeFile(path.join(root, file), text);
      files.push(file);
    }
  }
  for (const i of [0, 5, 10, 15, 1, 6]) {
    const file = files[i];
    const guess = i === 6 ? files[19] : file;
    tasks.push(['read_file', {path: file, startLine: 1, endLine: i % 2 ? 14 : 4},
      'Check ' + String.fromCharCode(96) + guess + String.fromCharCode(96) + ' now.']);
  }
  for (const dir of ['', 'billing']) {
    tasks.push(['list_dir', {path: dir, maxDepth: 2}, 'Inspect the directory layout.']);
  }
  for (const term of ['region', 'item3Rate']) {
    tasks.push(['grep_search', {pattern: term, path: 'orders', maxResults: 30},
      'Search for "' + term + '" in the source.']);
  }
}

async function replay(prefetch, output) {
  const upstream = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    upstream.push(hash(body));
    const turn = JSON.parse(body).turn;
    res.writeHead(200, {'Content-Type': 'text/event-stream'});
    res.end('data: ' + JSON.stringify({choices: [{delta: {reasoning_content: tasks[turn][2]}}]})
      + '\n\ndata: [DONE]\n\n');
  });
  const runtime = new ForeshadowRuntime({workspaceRoot: root, prefetch});
  const mcp = new ForeshadowMcpServer(runtime, {output, tools: 'read-only'});
  const rpc = (method, params) => mcp.handleJsonRpc({jsonrpc: '2.0', id: 1, method, params});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const proxy = new ForeshadowSseProxy({runtime, port: 0,
    upstreamBaseUrl: 'http://127.0.0.1:' + server.address().port});
  try {
    const {url} = await proxy.start();
    const turns = [];
    for (const [turn, [name, args]] of tasks.entries()) {
      const body = JSON.stringify({turn, stream: true, prompt: 'Inspect the example project.'});
      const response = await fetch(url + '/v1/chat/completions', {method: 'POST', body});
      assert.match(await response.text(), /\[DONE\]/);
      assert.equal(upstream[turn], hash(body));
      // Wait for idle to test completed reuse, not as a latency benchmark.
      for (let attempt = 0; ; attempt++) {
        const m = runtime.getMetrics();
        if (!(m.activeSpeculations + m.queuedSpeculations)) break;
        assert.ok(attempt < 500, 'prefetch failed to drain');
        await sleep(10);
      }
      const {result} = await rpc('tools/call', {name, arguments: args});
      assert.equal(result.isError, false);
      const {source, result: value} = result.structuredContent;
      const text = result.content[0].text;
      const decoded = output === 'compact' ? decodeCompactToolText(name, text) : JSON.parse(text).result;
      assert.deepEqual(decoded, JSON.parse(JSON.stringify(value)));
      turns.push({name, source, text, raw: JSON.stringify(value)});
    }
    assert.equal(upstream.length, tasks.length);
    const metrics = runtime.getMetrics();
    return {prefetch, output, turns, forwarded: upstream.length, dispatched: metrics.speculationsDispatched,
      completedHits: metrics.swanCompletedHits, requestsSha256: hash(upstream.join(''))};
  } finally {
    await proxy.stop();
    server.close();
    await once(server, 'close');
    await runtime.close();
  }
}

try {
  await prepare();
  const schemas = {};
  for (const tools of ['all', 'read-only']) {
    const runtime = new ForeshadowRuntime({workspaceRoot: root, prefetch: 'off'});
    const mcp = new ForeshadowMcpServer(runtime, {tools});
    const {result} = await mcp.handleJsonRpc({jsonrpc: '2.0', id: 1, method: 'tools/list'});
    schemas[tools] = JSON.stringify(result.tools);
    await runtime.close();
  }
  const runs = [];
  for (const [mode, output] of [['off','compact'], ['balanced','compact'], ['full','compact'], ['balanced','full']]) {
    const run = await replay(mode, output);
    if (runs.length) {
      assert.equal(run.requestsSha256, runs[0].requestsSha256);
      for (const [i, t] of run.turns.entries()) {
        assert.deepEqual(JSON.parse(t.raw), JSON.parse(runs[0].turns[i].raw));
        if (output === 'compact') assert.equal(t.text, runs[0].turns[i].text);
      }
    }
    runs.push(run);
  }
  process.stdout.write(JSON.stringify({node: process.version, files: files.length, schemas, runs}));
} finally {
  await fs.rm(root, {force: true, recursive: true});
}
