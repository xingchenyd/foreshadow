import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { it } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { ForeshadowMetrics } from '../src/index.js';

const reasoning = 'Inspect `orders.ts` and `computeCount` in the directory layout.';
const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: reasoning } }] }) +
  '\n\ndata: [DONE]\n\n';

for (const disabled of [false, true]) {
  const policy = disabled ? 'off' : 'balanced';
  it('serve connects an actual CLI SSE response to the first stdio read (' + policy + ')',
    { timeout: 15_000 }, async t => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-serve-'));
    t.after(() => fs.rm(workspace, { recursive: true, force: true }));
    await fs.mkdir(path.join(workspace, 'src'));
    const file = 'src/orders.ts';
    const line = 'export function computeCount() { return 42; }';
    await fs.writeFile(path.join(workspace, file), '// header\n' + line + '\n');
    let requests = 0;
    const upstream = http.createServer((_req, res) => {
      requests++;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(sse.slice(0, 12));
      res.end(sse.slice(12));
    });
    t.after(() => { upstream.close(); upstream.closeAllConnections(); });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const addr = upstream.address();
    assert(addr && typeof addr !== 'string');
    const child = spawn(process.execPath, [
      path.resolve(__dirname, '../src/cli.js'), 'serve', '--workspace', workspace,
      '--upstream', 'http://127.0.0.1:' + addr.port, '--port', '0',
      ...(disabled ? ['--prefetch', 'off'] : ['--output', 'compact', '--tools', 'read-only']),
    ], { windowsHide: true, signal: t.signal });
    const done = once(child, 'close');
    t.after(() => { if (child.exitCode === null) child.kill(); });
    const stderr = readline.createInterface({ input: child.stderr });
    const stdout = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const [firstLine] = await once(stderr, 'line');
    const listen = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(firstLine);
    assert(listen, firstLine);
    const base = listen[1];
    const response = await fetch(base + '/v1/chat/completions', { method: 'POST', body: '{}' });
    assert.equal(await response.text(), sse);
    let metrics: ForeshadowMetrics;
    const deadline = Date.now() + 5_000;
    do {
      metrics = await fetch(base + '/_foreshadow/metrics').then(res => res.json()) as ForeshadowMetrics;
      if (metrics.reasoningCharsParsed > 0 && !metrics.activeSpeculations && !metrics.queuedSpeculations) break;
      await wait(10);
    } while (Date.now() < deadline);
    assert.equal(metrics.prefetch, policy);
    assert.equal(metrics.reasoningCharsParsed, reasoning.length);
    assert.equal(metrics.speculationsDispatched, disabled ? 0 : 1);
    assert.equal(metrics.totalToolRequests, 0);
    assert.equal(requests, 1);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'tools/list' }) + '\n');
    const tools = JSON.parse((await stdout.next()).value).result.tools;
    assert.equal(tools.length, disabled ? 9 : 3);
    const read = {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'read_file', arguments: { path: file, startLine: 2, endLine: 2 } },
    };
    // EOF during an in-flight request must drain the response and stop the proxy.
    child.stdin.end(JSON.stringify(read) + '\n');
    const result = JSON.parse((await stdout.next()).value).result;
    const { structuredContent: envelope, content } = result;
    assert.equal(envelope.source, disabled ? 'direct_execution' : 'swan_completed_hit');
    assert.equal(envelope.result.content, line + '\n');
    assert.deepEqual(JSON.parse(content[0].text), disabled ? envelope : envelope.result);
    assert.deepEqual(await done, [0, null]);
    assert.equal(requests, 1);
  });
}
