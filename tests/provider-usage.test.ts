import assert from 'node:assert/strict';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { it, type TestContext } from 'node:test';
import { setImmediate as next, setTimeout as wait } from 'node:timers/promises';
import { ForeshadowRuntime, ForeshadowSseProxy, type ProviderUsage } from '../src/index.js';

const frame = (payload: object) => 'data: ' + JSON.stringify(payload) + '\r\n\r\n';
const chat = (input: unknown, output: unknown, cached?: number) => frame({
  choices: [], usage: {
    prompt_tokens: input, completion_tokens: output, prompt_tokens_details: { cached_tokens: cached },
  },
});
const responses = frame({
  type: 'response.completed', response: {
    status: 'completed', usage: { input_tokens: 41, output_tokens: 10, input_tokens_details: { cached_tokens: 12 } },
  },
});
const done = 'data: [DONE]';
const requestText = JSON.stringify({ stream: true, prompt: 'No retained text 示例' });

async function fixture(t: TestContext) {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-usage-'));
  const runtime = new ForeshadowRuntime({ workspaceRoot: workspace, prefetch: 'off' });
  const seen: string[] = [];
  const replies: string[] = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const data of req) chunks.push(data);
    seen.push(Buffer.concat(chunks).toString('utf8'));
    // The concurrent pair can arrive in either order.
    const body = (req.url === '/responses' ? replies.pop() : replies.shift())!;
    if (req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(body);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    if (req.url === '/cancel') {
      res.write(body);
      return;
    }
    const bytes = Buffer.from(body);
    // Split across data prefixes, UTF-8, numeric fields and terminal markers.
    for (let i = 0; i < bytes.length; i += 7) {
      res.write(bytes.subarray(i, i + 7));
      await next();
    }
    res.end();
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const addr = upstream.address();
  assert(addr && typeof addr !== 'string');
  const proxy = new ForeshadowSseProxy({ runtime, port: 0, upstreamBaseUrl: 'http://127.0.0.1:' + addr.port });
  t.after(async () => {
    await proxy.stop();
    upstream.close();
    upstream.closeAllConnections();
    await runtime.close();
    await fs.rm(workspace, { recursive: true, force: true });
  });
  const { url } = await proxy.start();
  const usage = async (): Promise<ProviderUsage> => {
    const res = await fetch(url + '/_foreshadow/metrics');
    const text = await res.text();
    assert(!text.includes('No retained text'));
    return JSON.parse(text).providerUsage;
  };
  const send = async (body: string, route = '/chat') => {
    replies.push(body);
    const response = await fetch(url + route, { method: 'POST', body: requestText });
    assert.equal(await response.text(), body);
  };
  return { usage, send, replies, seen, url };
}

it('proxy counts one final Chat or Responses report per concurrent SSE stream without rewriting either body', async t => {
  const { usage, send, seen } = await fixture(t);
  const text = frame({ choices: [{ delta: { reasoning_content: 'No retained text 示例' } }], usage: null });
  const final = chat(100, 15, 40);
  await Promise.all([
    send(text + chat(90, 10) + final + final + done),
    send(frame({ type: 'response.created', response: { usage: { input_tokens: 1, output_tokens: 2 } } }) +
      responses + responses, '/responses'),
  ]);
  assert.deepEqual(seen, [requestText, requestText]);
  assert.deepEqual(await usage(), {
    activeStreams: 0, completedStreams: 2, reportedStreams: 2, missingUsageStreams: 0,
    interruptedStreams: 0, inputTokens: 141, outputTokens: 25, cachedInputTokens: 52,
    cachedInputReportedStreams: 2,
  });
});

it('unknown counts stay null, zero is valid, and unsupported, injected or incomplete reports add no tokens', async t => {
  const { usage, send, url } = await fixture(t);
  assert.equal((await usage()).inputTokens, null);
  await send(done);
  await send(chat('12', 5) + done);
  await send(chat(-1, 0) + done);
  await send(chat(3, undefined) + done);
  await send(chat(12, 5));
  await send(frame({ type: 'response.incomplete', response: { usage: { input_tokens: 12, output_tokens: 5 } } }));
  await send('{"usage":{"prompt_tokens":25,"completion_tokens":20}}', '/json');
  const ingest = await fetch(url + '/_foreshadow/ingest', { method: 'POST',
    body: JSON.stringify({ chunk: chat(500, 500) + done, mode: 'sse', flush: true }) });
  assert.equal(ingest.status, 200);
  assert.deepEqual(await usage(), {
    activeStreams: 0, completedStreams: 4, reportedStreams: 0, missingUsageStreams: 4,
    interruptedStreams: 2, inputTokens: null, outputTokens: null, cachedInputTokens: null,
    cachedInputReportedStreams: 0,
  });
  await send(chat(0, 0, 15) + done);
  const after = await usage();
  assert.equal(after.reportedStreams, 1);
  assert.equal(after.inputTokens, 0);
  assert.equal(after.outputTokens, 0);
  assert.equal(after.cachedInputTokens, null);
});

it('downstream cancellation closes the usage observer and discards provisional counts once', { timeout: 10_000 }, async t => {
  const { usage, replies, url } = await fixture(t);
  replies.push(chat(20, 3) + done + '\n\n');
  const response = await fetch(url + '/cancel', { method: 'POST', body: requestText });
  assert.equal((await usage()).activeStreams, 1);
  await response.body!.cancel();
  let final = await usage();
  for (let i = 0; i < 100 && final.activeStreams; i++) {
    await wait(10);
    final = await usage();
  }
  assert.equal(final.activeStreams, 0);
  assert.equal(final.interruptedStreams, 1);
  assert.equal(final.reportedStreams, 0);
  assert.equal(final.inputTokens, null);
});
