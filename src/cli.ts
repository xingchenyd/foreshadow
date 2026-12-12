#!/usr/bin/env node
import * as path from 'node:path';
import { createDirectMcp, type TaskType } from './mcp/direct.js';
import { taskTypes } from './mcp/prediction.js';
import { VERSION } from './version.js';
import {
  formatBenchmarkReport,
  runForeshadowBenchmark,
} from './bench/benchmark.js';
import { ForeshadowMcpServer } from './mcp/mcp-server.js';
import { ForeshadowSseProxy } from './proxy/sse-proxy.js';
import { ForeshadowRuntime } from './runtime.js';

function parseFlag(args: string[], flag: string, fallback?: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1) {
    if (!args[idx + 1] || args[idx + 1].startsWith('--')) {
      throw new Error('Missing value for ' + flag);
    }
    return args[idx + 1];
  }
  const prefix = `${flag}=`;
  const eqArg = args.find((a) => a.startsWith(prefix));
  if (eqArg) {
    return eqArg.slice(prefix.length);
  }
  return fallback;
}

function printHelp(): void {
  console.log(`foreshadow v${VERSION} — Local MCP read-ahead and shadow workspaces

Usage:
  foreshadow direct --workspace . [--prefetch balanced|smart|adaptive|off] [--stats]
                    [--task-type auto|debug|test|explore|edit] [--git-history]
  foreshadow serve [--port 8787] [--upstream URL] [--workspace .] [--output compact]
  foreshadow proxy [--port 8787] [--upstream https://api.deepseek.com] [--workspace .]
  foreshadow mcp   [--workspace .] [--verify-cmd "npm test"]
  foreshadow exec  "<command>" [--workspace .] [--commit] [--json]
  foreshadow bench [--io-ms 0] [--json]   Scripted I/O delay in ms (default 18)
  foreshadow --help | --version

direct uses stdio only. It always exposes three read-only tools with compact
text and requires no proxy, model endpoint or credentials. --stats uses stderr.
  --prefetch smart              Rank local call, import, search and test hints
  --prefetch adaptive           Gate smart predictions on evidence, cost and recent reuse
  --task-type <type>            Smart/adaptive task (default auto)
  --git-history                 Opt into one local, name-only Git log in smart/adaptive mode
serve shares one cache between the SSE proxy and the stdio MCP server.
  --prefetch balanced|off|full   serve defaults to balanced, proxy and mcp to full
  --output compact|full         MCP text only, defaults to full
  --tools read-only|all         serve/mcp, defaults to all. Read-only exposes
                                read_file, list_dir, grep_search. No command prefetch.
  --verify-cmd <command>        Optional configured verification command
  --host 127.0.0.1              Proxy bind address
  --upstream <url>              Proxy upstream, defaults to FORESHADOW_UPSTREAM_URL
                                or https://api.openai.com
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const subcommand = args[0];

  if (!subcommand || subcommand === '--help' || subcommand === '-h' || subcommand === 'help') {
    printHelp();
    return;
  }

  if (subcommand === '--version' || subcommand === '-v') {
    console.log(VERSION);
    return;
  }

  if (subcommand === 'bench') {
    const asJson = args.includes('--json');
    const report = await runForeshadowBenchmark(Number(parseFlag(args, '--io-ms', '18')));
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatBenchmarkReport(report));
    }
    return;
  }

  const workspaceRoot = path.resolve(
    parseFlag(args, '--workspace', process.cwd())!
  );
  if (subcommand === 'direct') {
    for (let i = 1; i < args.length; i++) {
      const flag = args[i].split('=', 1)[0];
      if (args[i] === '--stats' || args[i] === '--git-history') continue;
      if (!['--workspace', '--prefetch', '--output', '--tools', '--task-type'].includes(flag)) {
        throw new Error('direct accepts only --workspace, --prefetch, --task-type, --git-history, --stats, --tools read-only and --output compact');
      }
      if (!args[i].includes('=')) i++;
    }
    if (parseFlag(args, '--tools', 'read-only') !== 'read-only' ||
        parseFlag(args, '--output', 'compact') !== 'compact') {
      throw new Error('direct requires read-only tools and compact output');
    }
    const prefetch = parseFlag(args, '--prefetch', 'balanced');
    if (prefetch !== 'balanced' && prefetch !== 'off' && prefetch !== 'smart' && prefetch !== 'adaptive') {
      throw new Error('direct requires --prefetch balanced, smart, adaptive or off');
    }
    const taskType = parseFlag(args, '--task-type', 'auto') as TaskType;
    if (!taskTypes.includes(taskType)) throw new Error('--task-type must be auto, debug, test, explore or edit');
    const session = createDirectMcp({
      workspaceRoot,
      prefetch,
      taskType,
      gitHistory: args.includes('--git-history'),
      onStats: args.includes('--stats') ? stats => console.error(JSON.stringify(stats)) : undefined,
    });
    const stdio = session.server.startStdio();
    process.once('SIGINT', stdio.close);
    process.once('SIGTERM', stdio.close);
    try {
      await stdio.closed;
    } finally {
      await session.close();
    }
    return;
  }

  const verifyCmd = parseFlag(args, '--verify-cmd');

  if (subcommand === 'serve' || subcommand === 'mcp' || subcommand === 'proxy') {
    const prefetch = parseFlag(args, '--prefetch', subcommand === 'serve' ? 'balanced' : 'full');
    if (prefetch !== 'balanced' && prefetch !== 'off' && prefetch !== 'full') {
      throw new Error('--prefetch must be balanced, off or full');
    }
    const output = parseFlag(args, '--output', 'full');
    if (output !== 'full' && output !== 'compact') {
      throw new Error('--output must be compact or full');
    }
    const tools = parseFlag(args, '--tools', 'all');
    if (tools !== 'read-only' && tools !== 'all') {
      throw new Error('--tools must be read-only or all');
    }
    if (subcommand === 'proxy' && tools === 'read-only') {
      throw new Error('--tools read-only requires serve or mcp');
    }
    const runtime = new ForeshadowRuntime({
      workspaceRoot,
      defaultVerifyCommand: verifyCmd,
      prefetch,
    });
    let proxy: ForeshadowSseProxy | undefined;
    let stdio: ReturnType<ForeshadowMcpServer['startStdio']> | undefined;
    try {
      // Apply the MCP tool policy before accepting any upstream stream.
      const mcp = subcommand === 'proxy' ? undefined : new ForeshadowMcpServer(runtime, { output, tools });
      if (subcommand !== 'mcp') {
        const port = Number(parseFlag(args, '--port', '8787'));
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          throw new Error('--port must be an integer from 0 to 65535');
        }
        proxy = new ForeshadowSseProxy({
          runtime,
          upstreamBaseUrl: parseFlag(
            args, '--upstream', process.env.FORESHADOW_UPSTREAM_URL ?? 'https://api.openai.com'
          )!,
          host: parseFlag(args, '--host', '127.0.0.1'),
          port,
        });
        const bound = await proxy.start();
        // stdout is reserved for the MCP transport, including during startup.
        console.error('[foreshadow] SSE proxy listening on ' + bound.url);
        console.error('[foreshadow] Indexed ' + runtime.trie.getIndexedFileCount() +
          ' files, prefetch=' + prefetch + (mcp ? ', MCP output=' + output + ', tools=' + tools : ''));
      }
      stdio = mcp?.startStdio();
      await new Promise<void>(resolve => {
        const done = () => resolve();
        process.once('SIGINT', done);
        process.once('SIGTERM', done);
        void stdio?.closed.then(done);
      });
    } finally {
      stdio?.close();
      await Promise.all([proxy?.stop(), stdio?.closed]);
      await runtime.close();
    }
    return;
  }

  if (subcommand === 'exec') {
    const cmdArg = args[1];
    if (!cmdArg || cmdArg.startsWith('--')) {
      console.error('Error: `foreshadow exec "<command>"` requires a command string.');
      process.exit(1);
    }
    const autoCommit = args.includes('--commit');
    const asJson = args.includes('--json');

    const runtime = new ForeshadowRuntime({ workspaceRoot });
    try {
      const envelope = await runtime.shadowExec({
        command: cmdArg,
        keepAlive: true,
      });
      const receipt = envelope.result;

      if (autoCommit) {
        if (!receipt.commitSafety.canAutoCommit) {
          await runtime.rollbackShadow(receipt.shadowId);
          console.error(
            `[foreshadow] Blocked auto-commit for ${receipt.shadowId} (tier=${receipt.commandRisk.tier}, exit=${receipt.executionTelemetry.exitCode}). Rolled back cleanly.`
          );
          if (asJson) console.log(JSON.stringify(receipt, null, 2));
          process.exit(1);
        }
        await runtime.commitShadow(receipt.shadowId);
      } else {
        await runtime.rollbackShadow(receipt.shadowId);
      }

      if (asJson) {
        console.log(JSON.stringify(receipt, null, 2));
      } else {
        console.log(
          `[foreshadow] Shadow ID   : ${receipt.shadowId} (${receipt.commitSafety.status})`
        );
        console.log(
          `[foreshadow] Risk Tier   : ${receipt.commandRisk.tier} (${receipt.commandRisk.reasons.join('; ')})`
        );
        console.log(
          `[foreshadow] Exit / Time : exit=${receipt.executionTelemetry.exitCode}, duration=${receipt.executionTelemetry.durationMs}ms (CoW snapshot=${receipt.executionTelemetry.snapshotOverheadMs}ms)`
        );
        console.log(
          `[foreshadow] FS Delta    : +${receipt.filesystemDelta.created.length} created, ~${receipt.filesystemDelta.modified.length} modified, -${receipt.filesystemDelta.deleted.length} deleted (+${receipt.filesystemDelta.totalLinesAdded}/-${receipt.filesystemDelta.totalLinesRemoved} lines)`
        );
        if (receipt.executionTelemetry.stdout.trim()) {
          console.log('--- stdout ---\n' + receipt.executionTelemetry.stdout.trim());
        }
        if (receipt.executionTelemetry.stderr.trim()) {
          console.error('--- stderr ---\n' + receipt.executionTelemetry.stderr.trim());
        }
      }
    } finally {
      await runtime.close();
    }
    return;
  }

  console.error(`Unknown subcommand "${subcommand}". Run \`foreshadow --help\`.`);
  process.exit(1);
}

void main().catch((err) => {
  console.error('[foreshadow] Fatal error:', err);
  process.exit(1);
});
