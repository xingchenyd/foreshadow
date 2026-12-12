import * as crypto from 'node:crypto';
import * as http from 'node:http';
import * as https from 'node:https';
import { AddressInfo } from 'node:net';
import { URL } from 'node:url';
import { ProviderUsageMeter } from './provider-usage.js';
import { ForeshadowRuntime } from '../runtime.js';

export interface ForeshadowProxyOptions {
  runtime: ForeshadowRuntime;
  upstreamBaseUrl: string;
  host?: string;
  port?: number;
}

/**
 * Zero-Buffering Transparent HTTP/SSE Wire-Tap Proxy for OpenAI, DeepSeek, Anthropic,
 * and OpenAI Responses API streaming endpoints.
 * Forwards every TCP chunk to the downstream client immediately with 0ms buffering delay
 * while feeding an asynchronous microtask tap into `ForeshadowRuntime`.
 */
export class ForeshadowSseProxy {
  private readonly runtime: ForeshadowRuntime;
  private readonly upstreamBase: URL;
  private readonly host: string;
  private readonly requestedPort: number;
  private server: http.Server | null = null;
  private readonly usage = new ProviderUsageMeter();

  constructor(options: ForeshadowProxyOptions) {
    this.runtime = options.runtime;
    this.upstreamBase = new URL(options.upstreamBaseUrl);
    this.host = options.host ?? '127.0.0.1';
    this.requestedPort = options.port ?? 0;
  }

  public async start(): Promise<{ host: string; port: number; url: string }> {
    if (this.server) {
      const addr = this.server.address() as AddressInfo;
      return {
        host: this.host,
        port: addr.port,
        url: `http://${this.host}:${addr.port}`,
      };
    }

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.requestedPort, this.host, () => {
        this.server!.removeListener('error', reject);
        resolve();
      });
    });

    const address = this.server.address() as AddressInfo;
    return {
      host: this.host,
      port: address.port,
      url: `http://${this.host}:${address.port}`,
    };
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
      // A streaming upstream can otherwise keep the stdio CLI alive after EOF.
      srv.closeAllConnections();
    });
  }

  private async handleRequest(
    clientReq: http.IncomingMessage,
    clientRes: http.ServerResponse
  ): Promise<void> {
    const reqUrl = clientReq.url ?? '/';

    // Built-in local management & telemetry endpoints
    if (clientReq.method === 'GET' && reqUrl === '/_foreshadow/health') {
      const body = JSON.stringify({
        ok: true,
        workspaceGeneration: this.runtime.lattice.getGeneration(),
      });
      clientRes.writeHead(200, { 'Content-Type': 'application/json' });
      clientRes.end(body);
      return;
    }

    if (clientReq.method === 'GET' && reqUrl === '/_foreshadow/metrics') {
      const body = JSON.stringify({
        ...this.runtime.getMetrics(),
        providerUsage: this.usage.snapshot(),
      }, null, 2);
      clientRes.writeHead(200, { 'Content-Type': 'application/json' });
      clientRes.end(body);
      return;
    }

    if (clientReq.method === 'POST' && reqUrl === '/_foreshadow/ingest') {
      const chunks: Buffer[] = [];
      for await (const c of clientReq) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      try {
        const parsed = JSON.parse(
          Buffer.concat(chunks).toString('utf8')
        ) as {
          streamId?: string;
          chunk?: string;
          mode?: 'auto' | 'sse' | 'inline';
          flush?: boolean;
        };
        const streamId = parsed.streamId ?? 'sidecar';
        const events = parsed.chunk
          ? this.runtime.ingestReasoningChunk(
              streamId,
              parsed.chunk,
              parsed.mode ?? 'auto'
            )
          : [];
        if (parsed.flush) {
          events.push(...this.runtime.flushReasoningStream(streamId));
        }
        clientRes.writeHead(200, { 'Content-Type': 'application/json' });
        clientRes.end(
          JSON.stringify({ ok: true, eventsExtracted: events.length })
        );
      } catch (err) {
        clientRes.writeHead(400, { 'Content-Type': 'application/json' });
        clientRes.end(
          JSON.stringify({ ok: false, error: (err as Error).message })
        );
      }
      return;
    }

    // Transparent zero-buffering wire-tap forwarding to upstream LLM endpoint
    const basePathname = this.upstreamBase.pathname.replace(/\/$/, '');
    const targetUrl = new URL(
      `${basePathname}${reqUrl.startsWith('/') ? reqUrl : `/${reqUrl}`}`,
      this.upstreamBase
    );

    const isTls = targetUrl.protocol === 'https:';
    const transport = isTls ? https : http;

    const outgoingHeaders: http.OutgoingHttpHeaders = {
      ...clientReq.headers,
      host: targetUrl.host,
      'accept-encoding': 'identity', // Keep SSE uncompressed for zero-overhead wire inspection
    };

    const streamId = `sse_${crypto.randomBytes(6).toString('hex')}`;

    const upstreamReq = transport.request(
      targetUrl,
      {
        method: clientReq.method,
        headers: outgoingHeaders,
      },
      (upstreamRes) => {
        const contentType = String(
          upstreamRes.headers['content-type'] ?? ''
        ).toLowerCase();
        const isEventStream = contentType.includes('text/event-stream');
        const status = upstreamRes.statusCode ?? 502;
        const usage = isEventStream && status >= 200 && status < 300 ? this.usage.begin() : undefined;
        if (usage) this.runtime.speculator.beginSseStream(streamId, usage.observe);
        let settled = false;
        const finishStream = (complete: boolean): void => {
          if (!isEventStream || settled) return;
          settled = true;
          // Run after every queued chunk, including a final frame without a newline.
          queueMicrotask(() => {
            try {
              if (complete) this.runtime.flushReasoningStream(streamId);
              else this.runtime.speculator.discardStream(streamId);
            } finally {
              usage?.finish(complete);
            }
          });
        };
        upstreamRes.once('close', () => finishStream(false));
        clientRes.once('close', () => {
          if (!clientRes.writableFinished) finishStream(false);
        });

        clientRes.writeHead(
          upstreamRes.statusCode ?? 502,
          upstreamRes.headers
        );
        if (typeof clientRes.flushHeaders === 'function') {
          clientRes.flushHeaders();
        }

        upstreamRes.on('data', (chunk: Buffer) => {
          // 1. Immediate zero-buffering pass-through to downstream agent
          clientRes.write(chunk);

          // 2. Non-blocking microtask tap into Foreshadow speculative engine
          if (isEventStream && !settled) {
            const copy = Buffer.from(chunk);
            queueMicrotask(() => {
              this.runtime.ingestReasoningChunk(streamId, copy, 'sse');
            });
          }
        });

        upstreamRes.on('end', () => {
          finishStream(upstreamRes.complete);
          clientRes.end();
        });

        upstreamRes.on('error', (err) => {
          finishStream(false);
          if (!clientRes.headersSent) {
            clientRes.writeHead(502, { 'Content-Type': 'application/json' });
          }
          clientRes.end(
            clientRes.headersSent
              ? undefined
              : JSON.stringify({ error: err.message })
          );
        });
      }
    );

    upstreamReq.on('error', (err) => {
      if (!clientRes.headersSent) {
        clientRes.writeHead(502, { 'Content-Type': 'application/json' });
        clientRes.end(
          JSON.stringify({
            error: `Upstream connection failed: ${err.message}`,
          })
        );
      } else {
        clientRes.destroy();
      }
    });

    clientRes.once('close', () => {
      if (!clientRes.writableFinished) upstreamReq.destroy();
    });
    clientReq.pipe(upstreamReq);
  }
}
