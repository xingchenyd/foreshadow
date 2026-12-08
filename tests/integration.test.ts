import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import {
  ForeshadowMcpServer,
  ForeshadowMetrics,
  ForeshadowRuntime,
  ForeshadowSseProxy,
  JsonRpcResponse,
  ReadFileResult,
  ResolvedToolEnvelope,
} from '../src/index.js';

describe('Pillar 4: End-to-End Live SSE Proxy + JSON-RPC 2.0 MCP Server Integration', () => {
  it('streams live SSE reasoning through ephemeral proxy with 0ms buffering and serves SWAN hits over MCP', async () => {
    const ws = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'foreshadow-integ-')
    );

    // Mock upstream streaming LLM API (ephemeral OS port 0)
    const upstreamServer = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        const frames = [
          'data: {"choices":[{"delta":{"reasoning_content":"Let\'s inspect `verifyOrderSignature` "}}]}\n\n',
          'data: {"choices":[{"delta":{"reasoning_content":"in `orders.ts` around line 10."}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"Calling read_file..."}}]}\n\n',
          'data: [DONE]\n\n',
        ];

        let idx = 0;
        const timer = setInterval(() => {
          if (idx < frames.length) {
            res.write(frames[idx++]);
          } else {
            clearInterval(timer);
            res.end();
          }
        }, 15);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) =>
      upstreamServer.listen(0, '127.0.0.1', () => resolve())
    );
    const upstreamPort = (upstreamServer.address() as AddressInfo).port;

    await fs.promises.mkdir(path.join(ws, 'src', 'payments'), {
      recursive: true,
    });
    const orderLines = [
      'export interface OrderPayload { id: string; cents: number; }',
      ...Array.from({ length: 8 }, (_, i) => `// Header comment ${i + 1}`),
      'export function verifyOrderSignature(order: OrderPayload, sig: string): boolean {',
      '  return sig.startsWith("ord_") && order.cents > 0;',
      '}',
      ...Array.from({ length: 12 }, (_, i) => `// Footer line ${i + 1}`),
    ].join('\n');
    await fs.promises.writeFile(
      path.join(ws, 'src', 'payments', 'orders.ts'),
      orderLines,
      'utf8'
    );

    const runtime = new ForeshadowRuntime({ workspaceRoot: ws });
    const proxy = new ForeshadowSseProxy({
      runtime,
      upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}`,
      port: 0,
    });
    const mcp = new ForeshadowMcpServer(runtime);

    try {
      const boundProxy = await proxy.start();
      assert.ok(boundProxy.port > 0);

      // 1. Verify proxy health endpoint
      const healthRes = await fetch(`${boundProxy.url}/_foreshadow/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as { ok: boolean };
      assert.equal(healthJson.ok, true);

      // 2. Stream live SSE request through Foreshadow proxy
      const llmRes = await fetch(`${boundProxy.url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'deepseek-reasoner', stream: true }),
      });
      assert.equal(llmRes.status, 200);
      const rawSseBody = await llmRes.text();
      assert.match(rawSseBody, /\[DONE\]/);

      // Allow background speculative prefetch microtask to settle
      await new Promise((r) => setTimeout(r, 40));

      // 3. Connect to MCP server over NDJSON stdio streams and verify initialize + tools/list + tools/call
      const clientToServer = new PassThrough();
      const serverToClient = new PassThrough();
      const stdioHandle = mcp.startStdio(clientToServer, serverToClient);

      const responses: JsonRpcResponse[] = [];
      let outBuf = '';
      serverToClient.on('data', (chunk: Buffer) => {
        outBuf += chunk.toString('utf8');
        let nl = outBuf.indexOf('\n');
        while (nl !== -1) {
          const line = outBuf.slice(0, nl).trim();
          outBuf = outBuf.slice(nl + 1);
          if (line.startsWith('{')) {
            responses.push(JSON.parse(line) as JsonRpcResponse);
          }
          nl = outBuf.indexOf('\n');
        }
      });

      clientToServer.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2024-11-05' },
        }) + '\n'
      );
      clientToServer.write(
        JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n'
      );
      clientToServer.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'read_file',
            arguments: {
              path: 'src/payments/orders.ts',
              startLine: 10,
              endLine: 12,
            },
          },
        }) + '\n'
      );

      await new Promise((r) => setTimeout(r, 50));
      stdioHandle.close();

      assert.equal(responses.length, 3);
      const toolsList = (
        responses[1].result as { tools: Array<{ name: string }> }
      ).tools;
      assert.equal(toolsList.length, 9);

      const readCallResult = responses[2].result as {
        structuredContent: ResolvedToolEnvelope<ReadFileResult>;
      };
      assert.equal(
        readCallResult.structuredContent.source,
        'swan_completed_hit'
      );
      assert.match(
        readCallResult.structuredContent.result.content,
        /verifyOrderSignature/
      );

      // 4. Exercise shadow_exec + commit_shadow + foreshadow_metrics via MCP
      const shdRpc = await mcp.handleJsonRpc({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'shadow_exec',
          arguments: {
            command:
              'node -e "require(\'fs\').writeFileSync(\'src/payments/receipt.json\', \'{\\"ok\\":true}\')"',
            keepAlive: true,
          },
        },
      });
      const shdPayload = (
        shdRpc?.result as {
          structuredContent: { result: { shadowId: string } };
        }
      ).structuredContent.result;

      await mcp.handleJsonRpc({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'commit_shadow',
          arguments: { shadowId: shdPayload.shadowId },
        },
      });
      assert.equal(
        fs.existsSync(path.join(ws, 'src', 'payments', 'receipt.json')),
        true
      );

      const metricsRpc = await mcp.handleJsonRpc({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'foreshadow_metrics', arguments: {} },
      });
      const metrics = (
        metricsRpc?.result as { structuredContent: ForeshadowMetrics }
      ).structuredContent;
      assert.ok(metrics.swanCompletedHits >= 1);
      assert.equal(metrics.shadowCommitsSucceeded, 1);
    } finally {
      await proxy.stop();
      await runtime.close();
      await new Promise<void>((resolve) =>
        upstreamServer.close(() => resolve())
      );
      await fs.promises.rm(ws, { recursive: true, force: true });
    }
  });
});
