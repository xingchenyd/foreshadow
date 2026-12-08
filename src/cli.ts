#!/usr/bin/env node
import * as path from 'node:path';
import {
  formatBenchmarkReport,
  runForeshadowBenchmark,
} from './bench/benchmark.js';
import { ForeshadowMcpServer } from './mcp/mcp-server.js';
import { ForeshadowSseProxy } from './proxy/sse-proxy.js';
import { ForeshadowRuntime } from './runtime.js';

function parseFlag(args: string[], flag: string, fallback?: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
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
  console.log(`foreshadow v1.0.0 — Thinking-Stream Speculative Execution (SWAN) & CoW Shadow Runtime

Usage:
  foreshadow proxy [--port 8787] [--upstream https://api.deepseek.com] [--workspace .]
  foreshadow mcp   [--workspace .] [--verify-cmd "npm test"]
  foreshadow exec  "<command>" [--workspace .] [--commit] [--json]
  foreshadow bench [--json]
  foreshadow --help | --version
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
    console.log('1.0.0');
    return;
  }

  if (subcommand === 'bench') {
    const asJson = args.includes('--json');
    const report = await runForeshadowBenchmark();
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
  const verifyCmd = parseFlag(args, '--verify-cmd');

  if (subcommand === 'mcp') {
    const runtime = new ForeshadowRuntime({
      workspaceRoot,
      defaultVerifyCommand: verifyCmd,
    });
    const mcp = new ForeshadowMcpServer(runtime);
    const stdioHandle = mcp.startStdio(process.stdin, process.stdout);

    const shutdown = async (): Promise<void> => {
      stdioHandle.close();
      await runtime.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
    return;
  }

  if (subcommand === 'proxy') {
    const portStr = parseFlag(args, '--port', '8787')!;
    const port = Number.parseInt(portStr, 10);
    const upstream = parseFlag(
      args,
      '--upstream',
      process.env.FORESHADOW_UPSTREAM_URL ?? 'https://api.openai.com'
    )!;
    const host = parseFlag(args, '--host', '127.0.0.1')!;

    const runtime = new ForeshadowRuntime({
      workspaceRoot,
      defaultVerifyCommand: verifyCmd,
    });
    const proxy = new ForeshadowSseProxy({
      runtime,
      upstreamBaseUrl: upstream,
      host,
      port,
    });

    const bound = await proxy.start();
    console.error(
      `[foreshadow] Zero-buffering SSE speculative proxy listening on ${bound.url} -> ${upstream}`
    );
    console.error(
      `[foreshadow] Workspace indexed: ${runtime.trie.getIndexedFileCount()} files, ${runtime.trie.getIndexedSymbolCount()} symbols (${workspaceRoot})`
    );

    const shutdown = async (): Promise<void> => {
      await proxy.stop();
      await runtime.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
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
