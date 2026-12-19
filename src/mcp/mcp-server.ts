import * as readline from 'node:readline';
import { Readable, Writable } from 'node:stream';
import { compactToolText } from './compact.js';
import { VERSION } from '../version.js';
import { ForeshadowRuntime } from '../runtime.js';
import { PathContainmentError } from '../utils/path-guard.js';

export interface ForeshadowMcpOptions {
  /** Full text preserves the original envelope and indentation for legacy clients. */
  output?: 'compact' | 'full';
  /** Restrict discovery and invocation. Also disables command prefetch on this runtime. */
  tools?: 'read-only' | 'all';
  searchContext?: boolean;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

const MCP_TOOLS_MANIFEST = [
  {
    name: 'read_file',
    description:
      'Read a workspace file (or narrow line range [startLine, endLine]) accelerated by SWAN wide-prefetch containment and in-flight coalescing.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path' },
        startLine: {
          type: 'number',
          description: '1-based inclusive start line',
        },
        endLine: {
          type: 'number',
          description: '1-based inclusive end line',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'list_dir',
    description:
      'List files and directories inside a workspace path up to maxDepth, accelerated by SWAN directory subtree projection.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Workspace-relative directory path (default "")',
        },
        maxDepth: {
          type: 'number',
          description: 'Maximum traversal depth (default 2)',
        },
      },
    },
  },
  {
    name: 'grep_search',
    description:
      'Search workspace text files for literal strings or regular expressions, accelerated by SWAN untruncated superset filtering and Markov follow-up file prefetch.',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Search query or regex' },
        path: {
          type: 'string',
          description: 'Optional workspace subdirectory filter',
        },
        isRegex: { type: 'boolean' },
        caseSensitive: { type: 'boolean' },
        includeGlob: {
          type: 'string',
          description: 'Optional filename/path glob filter (e.g. "*.ts")',
        },
        maxResults: { type: 'number' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'write_file',
    description:
      'Write UTF-8 content to a workspace file, atomically incrementing workspaceGeneration, invalidating stale SWAN cache entries, and updating the Workspace Symbol Trie.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'shadow_exec',
    description:
      'Execute a shell command inside an isolated Hybrid Copy-on-Write (CoW) Shadow Workspace with secret env scrubbing, returning a 5-Dimension Blast-Radius Receipt.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        cwd: { type: 'string' },
        timeoutMs: { type: 'number' },
        keepAlive: { type: 'boolean' },
      },
      required: ['command'],
    },
  },
  {
    name: 'preview_blast_radius',
    description:
      'Inspect the full 5-Dimension Blast-Radius Receipt and unified file diffs for an active shadow execution before committing or rolling back.',
    inputSchema: {
      type: 'object',
      properties: {
        shadowId: { type: 'string' },
      },
      required: ['shadowId'],
    },
  },
  {
    name: 'commit_shadow',
    description:
      'Atomically promote a shadow workspace delta (created, modified, deleted files) to the live host workspace after optimistic SHA-256 concurrency verification.',
    inputSchema: {
      type: 'object',
      properties: {
        shadowId: { type: 'string' },
        allowHighRisk: { type: 'boolean' },
        strictWorkspaceCheck: { type: 'boolean' },
      },
      required: ['shadowId'],
    },
  },
  {
    name: 'rollback_shadow',
    description:
      'Discard an isolated shadow workspace immediately with zero trace on the host filesystem.',
    inputSchema: {
      type: 'object',
      properties: {
        shadowId: { type: 'string' },
      },
      required: ['shadowId'],
    },
  },
  {
    name: 'foreshadow_metrics',
    description:
      'Retrieve live Foreshadow telemetry: SWAN containment hit rate, in-flight coalescing count, latency saved, generation counter, Markov matrix, and shadow safety stats.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
] as const;

const READ_ONLY_TOOLS = MCP_TOOLS_MANIFEST.filter(tool =>
  tool.name === 'read_file' || tool.name === 'list_dir' || tool.name === 'grep_search'
).map(tool => ({
  ...tool,
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}));

/** JSON-RPC 2.0 MCP server with a shared manifest for discovery and dispatch. */
export class ForeshadowMcpServer {
  private readonly runtime: ForeshadowRuntime;
  private readonly compact: boolean;
  private readonly searchContext: boolean;
  private readonly tools: ReadonlyArray<(typeof MCP_TOOLS_MANIFEST)[number]>;

  constructor(runtime: ForeshadowRuntime, options: ForeshadowMcpOptions = {}) {
    this.runtime = runtime;
    this.compact = options.output === 'compact';
    this.searchContext = options.searchContext === true;
    if (options.tools !== undefined && options.tools !== 'all' && options.tools !== 'read-only') {
      throw new Error('Invalid MCP tool selection');
    }
    const readOnly = options.tools === 'read-only';
    this.tools = readOnly ? READ_ONLY_TOOLS : MCP_TOOLS_MANIFEST;
    if (readOnly) this.runtime.speculator.disableCommandPrefetch();
  }

  public async handleJsonRpc(
    req: JsonRpcRequest
  ): Promise<JsonRpcResponse | null> {
    const isNotification = req.id === undefined;

    try {
      switch (req.method) {
        case 'notifications/initialized':
        case 'notifications/cancelled':
          return null;

        case 'ping':
          return isNotification
            ? null
            : { jsonrpc: '2.0', id: req.id ?? null, result: {} };

        case 'initialize': {
          const clientProto =
            typeof req.params?.protocolVersion === 'string'
              ? req.params.protocolVersion
              : '2024-11-05';
          return {
            jsonrpc: '2.0',
            id: req.id ?? null,
            result: {
              protocolVersion: clientProto,
              capabilities: {
                tools: {},
              },
              serverInfo: {
                name: 'foreshadow',
                version: VERSION,
              },
            },
          };
        }

        case 'tools/list':
          return {
            jsonrpc: '2.0',
            id: req.id ?? null,
            result: {
              tools: this.searchContext ? this.tools.map(t => t.name === 'grep_search' ? {
                ...t, inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties,
                  contextLines: { type: 'integer', minimum: 0, maximum: 12,
                    description: 'Include up to this many adjacent lines on each side of selected matches (4 windows, 3200 characters total). Useful to inspect definitions without another read.' },
                } },
              } : t) : this.tools,
            },
          };

        case 'tools/call': {
          const toolName = String(req.params?.name ?? '');
          if (!this.tools.some(tool => tool.name === toolName)) {
            return isNotification ? null : {
              jsonrpc: '2.0',
              id: req.id ?? null,
              error: { code: -32602, message: 'Unavailable MCP tool: ' + toolName },
            };
          }
          const args =
            (req.params?.arguments as Record<string, unknown> | undefined) ??
            {};
          const payload = await this.invokeTool(toolName, args);
          return {
            jsonrpc: '2.0',
            id: req.id ?? null,
            result: {
              content: [
                {
                  type: 'text',
                  text: this.compact
                    ? compactToolText(toolName, payload)
                    : JSON.stringify(payload, null, 2),
                },
              ],
              structuredContent: payload,
              isError: false,
            },
          };
        }

        default:
          if (isNotification) return null;
          return {
            jsonrpc: '2.0',
            id: req.id ?? null,
            error: {
              code: -32601,
              message: `Method not found: ${req.method}`,
            },
          };
      }
    } catch (err) {
      if (isNotification) return null;
      const code = err instanceof PathContainmentError ? -32602 : -32000;
      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        error: {
          code,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }

  public startStdio(
    input: Readable = process.stdin,
    output: Writable = process.stdout
  ): { close: () => void; closed: Promise<void> } {
    const pending = new Set<Promise<void>>();
    const rl = readline.createInterface({
      input,
      crlfDelay: Infinity,
    });

    // At EOF allow outstanding requests to write their final responses before
    // disposing the runtime. Closing manually uses the same drain path.
    const closed = new Promise<void>((resolve) => {
      rl.once('close', () => {
        void Promise.allSettled(pending).then(() => resolve());
      });
    });

    let expectedContentLength: number | null = null;

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (trimmed === '') return;

      const headerMatch = /^Content-Length:\s*(\d+)$/i.exec(trimmed);
      if (headerMatch) {
        expectedContentLength = Number.parseInt(headerMatch[1], 10);
        return;
      }

      if (!trimmed.startsWith('{')) {
        return;
      }

      const usedContentLengthFraming = expectedContentLength !== null;
      expectedContentLength = null;

      let parsed: JsonRpcRequest;
      try {
        parsed = JSON.parse(trimmed) as JsonRpcRequest;
      } catch {
        const errResp: JsonRpcResponse = {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        };
        this.writeResponse(output, errResp, usedContentLengthFraming);
        return;
      }

      const task = this.handleJsonRpc(parsed).then((resp) => {
        if (resp) {
          this.writeResponse(output, resp, usedContentLengthFraming);
        }
      });
      pending.add(task);
      void task.then(() => pending.delete(task), () => pending.delete(task));
    });

    return {
      closed,
      close: () => rl.close(),
    };
  }

  private writeResponse(
    output: Writable,
    resp: JsonRpcResponse,
    contentLengthFraming: boolean
  ): void {
    const json = JSON.stringify(resp);
    if (contentLengthFraming) {
      const byteLen = Buffer.byteLength(json, 'utf8');
      output.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      output.write(`${json}\n`);
    }
  }

  private async invokeTool(
    name: string,
    args: Record<string, unknown>
  ): Promise<unknown> {
    switch (name) {
      case 'read_file': {
        if (typeof args.path !== 'string') {
          throw new Error('read_file requires string parameter "path"');
        }
        return this.runtime.readFile(
          args.path,
          typeof args.startLine === 'number' ? args.startLine : undefined,
          typeof args.endLine === 'number' ? args.endLine : undefined
        );
      }

      case 'list_dir': {
        return this.runtime.listDir(
          typeof args.path === 'string' ? args.path : '',
          typeof args.maxDepth === 'number' ? args.maxDepth : 2
        );
      }

      case 'grep_search': {
        if (typeof args.pattern !== 'string') {
          throw new Error('grep_search requires string parameter "pattern"');
        }
        const near = args.contextLines;
        if (near !== undefined && (!this.searchContext || typeof near !== 'number' || !Number.isSafeInteger(near) || near < 0 || near > 12)) {
          throw new Error('Invalid or unsupported contextLines');
        }
        return this.runtime.grepSearch({
          ...(typeof near === 'number' && near ? { contextLines: near } : {}),
          pattern: args.pattern,
          path: typeof args.path === 'string' ? args.path : '',
          isRegex: typeof args.isRegex === 'boolean' ? args.isRegex : false,
          caseSensitive:
            typeof args.caseSensitive === 'boolean'
              ? args.caseSensitive
              : false,
          includeGlob:
            typeof args.includeGlob === 'string' ? args.includeGlob : undefined,
          maxResults:
            typeof args.maxResults === 'number' ? args.maxResults : 100,
        });
      }

      case 'write_file': {
        if (typeof args.path !== 'string' || typeof args.content !== 'string') {
          throw new Error(
            'write_file requires string parameters "path" and "content"'
          );
        }
        return this.runtime.writeFile(args.path, args.content);
      }

      case 'shadow_exec': {
        if (typeof args.command !== 'string') {
          throw new Error('shadow_exec requires string parameter "command"');
        }
        return this.runtime.shadowExec({
          command: args.command,
          cwd: typeof args.cwd === 'string' ? args.cwd : '',
          timeoutMs:
            typeof args.timeoutMs === 'number' ? args.timeoutMs : 30_000,
          keepAlive:
            typeof args.keepAlive === 'boolean' ? args.keepAlive : undefined,
        });
      }

      case 'preview_blast_radius': {
        if (typeof args.shadowId !== 'string') {
          throw new Error(
            'preview_blast_radius requires string parameter "shadowId"'
          );
        }
        return this.runtime.previewBlastRadius(args.shadowId);
      }

      case 'commit_shadow': {
        if (typeof args.shadowId !== 'string') {
          throw new Error('commit_shadow requires string parameter "shadowId"');
        }
        return this.runtime.commitShadow(args.shadowId, {
          allowHighRisk: args.allowHighRisk === true,
          strictWorkspaceCheck: args.strictWorkspaceCheck === true,
        });
      }

      case 'rollback_shadow': {
        if (typeof args.shadowId !== 'string') {
          throw new Error(
            'rollback_shadow requires string parameter "shadowId"'
          );
        }
        return this.runtime.rollbackShadow(args.shadowId);
      }

      case 'foreshadow_metrics': {
        return this.runtime.getMetrics();
      }

      default:
        throw new Error(`Unknown MCP tool: "${name}"`);
    }
  }
}
