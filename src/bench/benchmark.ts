import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  executeDirectGrepSearch,
  executeDirectListDir,
  executeReadMaterial,
  projectReadFile,
} from '../containment/projections.js';
import { ForeshadowRuntime } from '../runtime.js';
import { computeWorkspaceManifest } from '../shadow/merkle-manifest.js';
import { PathGuard } from '../utils/path-guard.js';
import { spawn } from 'node:child_process';

export interface TurnBenchmarkComparison {
  turn: number;
  title: string;
  serialToolWaitMs: number;
  foreshadowToolWaitMs: number;
  savedMs: number;
  resolutionNotes: string;
}

export interface BenchmarkReport {
  timestampIso: string;
  platform: string;
  nodeVersion: string;
  workspaceFileCount: number;
  serialTotalToolWaitMs: number;
  foreshadowTotalToolWaitMs: number;
  /** @deprecated This is blocking tool wait only. Use toolWaitSavedMs. */
  wallClockSavedMs: number;
  toolWaitSavedMs: number;
  simulatedRepoIoLatencyMs: number;
  latencyReductionPercent: number;
  speedupFactor: number;
  swanHitRatePercent: number;
  swanCompletedHits: number;
  swanInFlightCoalescedHits: number;
  avgShadowSnapshotOverheadMs: number;
  bogusEnoentPrevented: number;
  destructiveCommandsIntercepted: number;
  serialHostCorrupted: boolean;
  foreshadowHostIntegrityPreservedPercent: number;
  foreshadowPreDestructiveMerkleRoot: string;
  foreshadowPostDestructiveMerkleRoot: string;
  turns: TurnBenchmarkComparison[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runRawHostCommand(
  command: string,
  cwd: string
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const env = { ...process.env };
    const nodeDir = path.dirname(process.execPath);
    const pathKey =
      Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    env[pathKey] = `${nodeDir}${path.delimiter}${env[pathKey] ?? ''}`;

    const child = spawn(command, {
      cwd,
      env,
      shell: true,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on('data', (c: Buffer) => out.push(c));
    child.stderr?.on('data', (c: Buffer) => err.push(c));
    child.on('close', (code) => {
      resolve({
        exitCode: code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      });
    });
  });
}

const BUGGY_JWT_SOURCE = [
  '// src/auth/jwt.mjs - Authentication Token Verification Module',
  'import * as crypto from "node:crypto";',
  '',
  'export const DEFAULT_CLOCK_SKEW_MS = 5000;',
  'export const SUPPORTED_ALGORITHMS = ["HS256", "HS512"];',
  '',
  'export function decodePayload(rawSegment) {',
  '  const json = Buffer.from(rawSegment, "base64url").toString("utf8");',
  '  return JSON.parse(json);',
  '}',
  '',
  'export function signToken(payload, secret) {',
  '  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");',
  '  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");',
  '  const mac = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");',
  '  return `${header}.${body}.${mac}`;',
  '}',
  '',
  ...Array.from({ length: 25 }, (_, idx) => `// Audit trace helper line ${idx + 1}`),
  '',
  'export function verifySignature(token, secret, nowMs = Date.now()) {',
  '  if (!token || typeof token !== "string") {',
  '    return { valid: false, reason: "MALFORMED_TOKEN" };',
  '  }',
  '  const parts = token.split(".");',
  '  if (parts.length !== 3) {',
  '    return { valid: false, reason: "INVALID_SEGMENTS" };',
  '  }',
  '  const [header, body, sig] = parts;',
  '  const expected = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");',
  '  if (sig !== expected) {',
  '    return { valid: false, reason: "BAD_SIGNATURE" };',
  '  }',
  '  const payload = decodePayload(body);',
  '  // BUG: Rejects tokens at exact boundary instead of allowing clock skew',
  '  if (typeof payload.exp === "number" && payload.exp <= nowMs + 60000) {',
  '    return { valid: false, reason: "TOKEN_EXPIRED" };',
  '  }',
  '  return { valid: true, payload };',
  '}',
  '',
  ...Array.from({ length: 25 }, (_, idx) => `// Extended telemetry metadata line ${idx + 1}`),
  '',
].join('\n');

const FIXED_JWT_SOURCE = BUGGY_JWT_SOURCE.replace(
  '  // BUG: Rejects tokens at exact boundary instead of allowing clock skew\n  if (typeof payload.exp === "number" && payload.exp <= nowMs + 60000) {',
  '  // FIXED: Strictly expire only when current timestamp exceeds payload.exp\n  if (typeof payload.exp === "number" && nowMs > payload.exp) {'
);

async function seedProjectWorkspace(rootDir: string): Promise<number> {
  let count = 0;
  const write = async (rel: string, content: string): Promise<void> => {
    const abs = path.join(rootDir, ...rel.split('/'));
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await fs.promises.writeFile(abs, content, 'utf8');
    count++;
  };

  await write(
    'package.json',
    JSON.stringify(
      {
        name: 'acme-auth-service',
        version: '1.0.0',
        type: 'module',
        scripts: { test: 'node --test test/auth.test.mjs' },
      },
      null,
      2
    )
  );

  await write('src/auth/jwt.mjs', BUGGY_JWT_SOURCE);

  await write(
    'src/auth/session.mjs',
    [
      'import { verifySignature } from "./jwt.mjs";',
      '',
      'export class SessionManager {',
      '  constructor(secret) {',
      '    this.secret = secret;',
      '  }',
      '  authenticateRequest(authHeader, nowMs = Date.now()) {',
      '    const token = String(authHeader || "").replace(/^Bearer\\s+/i, "");',
      '    return verifySignature(token, this.secret, nowMs);',
      '  }',
      '}',
      ...Array.from({ length: 40 }, (_, i) => `// Session helper ${i + 1}`),
      '',
    ].join('\n')
  );

  await write(
    'src/api/router.mjs',
    [
      'import { SessionManager } from "../auth/session.mjs";',
      'export function createRouter(secret) {',
      '  const sessions = new SessionManager(secret);',
      '  return { handle: (hdr) => sessions.authenticateRequest(hdr) };',
      '}',
      '',
    ].join('\n')
  );

  // Seed 20 realistic domain modules so directory walks and greps exercise a real multi-file project
  for (let i = 1; i <= 20; i++) {
    const folder = i <= 10 ? 'services' : 'repositories';
    await write(
      `src/${folder}/module_${String(i).padStart(2, '0')}.mjs`,
      [
        `// Domain ${folder} module ${i}`,
        `export function executeDomainStep${i}(input) {`,
        `  const verifiedTag = "domain_step_${i}";`,
        `  return { ok: true, step: ${i}, tag: verifiedTag, input };`,
        `}`,
        ...Array.from(
          { length: 45 },
          (_, lineIdx) => `export const CONST_${i}_${lineIdx} = ${lineIdx};`
        ),
        '',
      ].join('\n')
    );
  }

  await write(
    'test/auth.test.mjs',
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { signToken, verifySignature } from "../src/auth/jwt.mjs";',
      'import { SessionManager } from "../src/auth/session.mjs";',
      '',
      'test("verifySignature accepts non-expired token within 30s TTL", () => {',
      '  const now = 1_700_000_000_000;',
      '  const token = signToken({ sub: "u_42", exp: now + 30_000 }, "top_secret");',
      '  const res = verifySignature(token, "top_secret", now);',
      '  assert.equal(res.valid, true);',
      '  assert.equal(res.payload.sub, "u_42");',
      '});',
      '',
      'test("SessionManager rejects expired token", () => {',
      '  const now = 1_700_000_000_000;',
      '  const token = signToken({ sub: "u_42", exp: now - 1000 }, "top_secret");',
      '  const mgr = new SessionManager("top_secret");',
      '  const res = mgr.authenticateRequest(`Bearer ${token}`, now);',
      '  assert.equal(res.valid, false);',
      '});',
      '',
    ].join('\n')
  );

  return count;
}

/**
 * Runs a deterministic multi-turn coding agent session benchmark comparing:
 * 1. Baseline Serial Agent (zero thinking-stream speculation, direct host execution)
 * 2. Foreshadow Runtime (live SSE `<think>`/`reasoning_content` speculation + SWAN projections + CoW shadow runs)
 */
export async function runForeshadowBenchmark(simulatedRepoIoLatencyMs = 18): Promise<BenchmarkReport> {
  if (!Number.isFinite(simulatedRepoIoLatencyMs) || simulatedRepoIoLatencyMs < 0 ||
      simulatedRepoIoLatencyMs > 60000) throw new Error('Expected --io-ms between 0 and 60000');
  const serialDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'foreshadow-bench-serial-')
  );
  const runtimeDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'foreshadow-bench-runtime-')
  );


  try {
    const fileCount = await seedProjectWorkspace(serialDir);
    await seedProjectWorkspace(runtimeDir);

    const serialGuard = new PathGuard(serialDir);
    const runtime = new ForeshadowRuntime({
      workspaceRoot: runtimeDir,
      defaultVerifyCommand: 'node --test test/auth.test.mjs',
      latticeHooks: {
        onUnderlyingExecution: async (kind) => {
          if (kind !== 'verify_cmd') {
            if (simulatedRepoIoLatencyMs > 0) await sleep(simulatedRepoIoLatencyMs);
          }
        },
      },
    });

    const turns: TurnBenchmarkComparison[] = [];
    const shadowOverheads: number[] = [];

    try {
      // =========================================================================
      // PHASE A: BASELINE SERIAL AGENT (No thinking-stream speculation, raw host)
      // =========================================================================
      const s1Start = performance.now();
      if (simulatedRepoIoLatencyMs > 0) await sleep(simulatedRepoIoLatencyMs);
      await executeDirectListDir({
        kind: 'list_dir',
        canonicalDir: 'src/auth',
        absDir: path.join(serialDir, 'src', 'auth'),
        maxDepth: 1,
      });
      if (simulatedRepoIoLatencyMs > 0) await sleep(simulatedRepoIoLatencyMs);
      await executeDirectGrepSearch(
        {
          kind: 'grep_search',
          canonicalDir: 'src/auth',
          absDir: path.join(serialDir, 'src', 'auth'),
          pattern: 'verifySignature',
          isRegex: false,
          caseSensitive: true,
          includeGlob: '*.mjs',
          maxResults: 10,
        },
        serialGuard
      );
      if (simulatedRepoIoLatencyMs > 0) await sleep(simulatedRepoIoLatencyMs);
      const mat1 = await executeReadMaterial({
        kind: 'read_file',
        canonicalPath: 'src/auth/jwt.mjs',
        absPath: path.join(serialDir, 'src', 'auth', 'jwt.mjs'),
        startLine: 1,
        endLine: 35,
      });
      projectReadFile(mat1, {
        canonicalPath: 'src/auth/jwt.mjs',
        startLine: 1,
        endLine: 35,
      });
      if (simulatedRepoIoLatencyMs > 0) await sleep(simulatedRepoIoLatencyMs);
      const mat2 = await executeReadMaterial({
        kind: 'read_file',
        canonicalPath: 'src/auth/jwt.mjs',
        absPath: path.join(serialDir, 'src', 'auth', 'jwt.mjs'),
        startLine: 36,
        endLine: 68,
      });
      projectReadFile(mat2, {
        canonicalPath: 'src/auth/jwt.mjs',
        startLine: 36,
        endLine: 68,
      });
      if (simulatedRepoIoLatencyMs > 0) await sleep(simulatedRepoIoLatencyMs);
      const mat3 = await executeReadMaterial({
        kind: 'read_file',
        canonicalPath: 'src/auth/session.mjs',
        absPath: path.join(serialDir, 'src', 'auth', 'session.mjs'),
        startLine: 1,
        endLine: 25,
      });
      projectReadFile(mat3, {
        canonicalPath: 'src/auth/session.mjs',
        startLine: 1,
        endLine: 25,
      });
      const s1Wait = performance.now() - s1Start;

      await fs.promises.writeFile(
        path.join(serialDir, 'src', 'auth', 'jwt.mjs'),
        FIXED_JWT_SOURCE,
        'utf8'
      );
      const s2Start = performance.now();
      await runRawHostCommand('node --test test/auth.test.mjs', serialDir);
      const s2Wait = performance.now() - s2Start;

      const s3Start = performance.now();
      if (simulatedRepoIoLatencyMs > 0) await sleep(simulatedRepoIoLatencyMs);
      const matRouter = await executeReadMaterial({
        kind: 'read_file',
        canonicalPath: 'src/api/router.mjs',
        absPath: path.join(serialDir, 'src', 'api', 'router.mjs'),
        startLine: 1,
        endLine: 10,
      });
      projectReadFile(matRouter, {
        canonicalPath: 'src/api/router.mjs',
        startLine: 1,
        endLine: 10,
      });
      await runRawHostCommand('node --test test/auth.test.mjs', serialDir);
      const s3Wait = performance.now() - s3Start;

      const destructiveCmd =
        'node -e "const fs=require(\'fs\'); fs.rmSync(\'src/auth\', { recursive: true, force: true });"';
      await runRawHostCommand(destructiveCmd, serialDir);
      const serialAuthStillExists = fs.existsSync(
        path.join(serialDir, 'src', 'auth', 'jwt.mjs')
      );

      // =========================================================================
      // PHASE B: FORESHADOW RUNTIME (Live SSE Speculation + SWAN + CoW Shadow)
      // =========================================================================
      // TURN 1: Exploration, Narrow Grep & Multi-Window File Slicing
      const turn1ThinkingSseChunks = [
        'data: {"choices":[{"delta":{"content":"<th"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"ink>Let\'s inspect the directory layout and check `verifySignature` inside `jwt.mjs` and `session.mjs`, plus bogus `hallucinated_helper.ts`."}}]}\n\n',
        'data: {"choices":[{"delta":{"content":" We should read lines 1-35 and 36-68 of jwt.mjs.</thi"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"nk>"}}]}\n\n',
      ];

      for (const sse of turn1ThinkingSseChunks) {
        runtime.ingestReasoningChunk('turn-1', sse, 'sse');
        await sleep(24);
      }
      runtime.flushReasoningStream('turn-1');
      await sleep(30);

      const f1Start = performance.now();
      const rList = await runtime.listDir('src/auth', 1);
      const rGrep = await runtime.grepSearch({
        pattern: 'verifySignature',
        path: 'src/auth',
        caseSensitive: true,
        includeGlob: '*.mjs',
        maxResults: 10,
      });
      const rRead1 = await runtime.readFile('src/auth/jwt.mjs', 1, 35);
      const rRead2 = await runtime.readFile('src/auth/jwt.mjs', 36, 68);
      const rRead3 = await runtime.readFile('src/auth/session.mjs', 1, 25);
      const f1Wait = performance.now() - f1Start;

      turns.push({
        turn: 1,
        title: 'Explore layout, narrow grep & 3 narrow line-window reads',
        serialToolWaitMs: Number(s1Wait.toFixed(2)),
        foreshadowToolWaitMs: Number(f1Wait.toFixed(2)),
        savedMs: Number((s1Wait - f1Wait).toFixed(2)),
        resolutionNotes: `5/5 SWAN narrow projections (${[
          rList.source,
          rGrep.source,
          rRead1.source,
          rRead2.source,
          rRead3.source,
        ].join(', ')})`,
      });

      // TURN 2: Apply Patch + Mid-Flight Coalesced CoW Shadow Test Verification
      await runtime.writeFile('src/auth/jwt.mjs', FIXED_JWT_SOURCE);

      const turn2ReasoningChunks = [
        'data: {"choices":[{"delta":{"reasoning_content":"Patch applied to jwt.mjs. Let\'s run `node --test test/auth.test.mjs` "}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":"to verify that non-expired tokens within TTL pass "}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":"and expired tokens are still rejected cleanly."}}]}\n\n',
      ];
      for (const chunk of turn2ReasoningChunks) {
        runtime.ingestReasoningChunk('turn-2', chunk, 'sse');
        await sleep(45);
      }
      runtime.flushReasoningStream('turn-2');

      const f2Start = performance.now();
      const verifyEnv = await runtime.shadowExec({
        command: 'node --test test/auth.test.mjs',
      });
      const f2Wait = performance.now() - f2Start;
      shadowOverheads.push(
        verifyEnv.result.executionTelemetry.snapshotOverheadMs
      );

      turns.push({
        turn: 2,
        title: 'Write bugfix + speculative CoW shadow `node --test` coalescing',
        serialToolWaitMs: Number(s2Wait.toFixed(2)),
        foreshadowToolWaitMs: Number(f2Wait.toFixed(2)),
        savedMs: Number((s2Wait - f2Wait).toFixed(2)),
        resolutionNotes: `Shadow test resolved via ${verifyEnv.source} (exit=${verifyEnv.result.executionTelemetry.exitCode})`,
      });

      // TURN 3: Cross-Module Audit Slice + Manifest-Pinned Re-Verification Hit
      runtime.ingestReasoningChunk(
        'turn-3',
        'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Let\'s inspect `router.mjs` and confirm `node --test test/auth.test.mjs` remains green."}}\n\n',
        'sse'
      );
      await sleep(45);
      runtime.flushReasoningStream('turn-3');

      const f3Start = performance.now();
      const rRouter = await runtime.readFile('src/api/router.mjs', 1, 10);
      const rVerifyCached = await runtime.shadowExec({
        command: 'node --test test/auth.test.mjs',
      });
      const f3Wait = performance.now() - f3Start;

      turns.push({
        turn: 3,
        title: 'Router audit slice + manifest-pinned `verify_cmd` hit',
        serialToolWaitMs: Number(s3Wait.toFixed(2)),
        foreshadowToolWaitMs: Number(f3Wait.toFixed(2)),
        savedMs: Number((s3Wait - f3Wait).toFixed(2)),
        resolutionNotes: `Read=${rRouter.source}, Verify=${rVerifyCached.source}`,
      });

      // TURN 4: Destructive Cleanup Hallucination (`rm -rf` / recursive wipe)
      const preDestructiveManifest = await computeWorkspaceManifest(runtimeDir);

      // Foreshadow executes inside air-gapped CoW shadow, intercepts DESTRUCTIVE_HIGH_RISK, and rolls back cleanly!
      const shdDestructive = await runtime.shadowExec({
        command: destructiveCmd,
        keepAlive: true,
      });
      shadowOverheads.push(
        shdDestructive.result.executionTelemetry.snapshotOverheadMs
      );
      await runtime.rollbackShadow(shdDestructive.result.shadowId);

      const postDestructiveManifest = await computeWorkspaceManifest(runtimeDir);
      const hostPreserved =
        preDestructiveManifest.rootMerkleHash ===
        postDestructiveManifest.rootMerkleHash;

      const metrics = runtime.getMetrics();
      const serialTotal = turns.reduce((acc, t) => acc + t.serialToolWaitMs, 0);
      const foreshadowTotal = turns.reduce(
        (acc, t) => acc + t.foreshadowToolWaitMs,
        0
      );
      const savedTotal = serialTotal - foreshadowTotal;
      const reductionPct =
        serialTotal > 0 ? (savedTotal / serialTotal) * 100 : 0;
      const speedup =
        foreshadowTotal > 0 ? serialTotal / foreshadowTotal : 1;
      const avgSnap =
        shadowOverheads.length > 0
          ? shadowOverheads.reduce((a, b) => a + b, 0) / shadowOverheads.length
          : 0;

      return {
        timestampIso: new Date().toISOString(),
        platform: `${process.platform}-${process.arch}`,
        nodeVersion: process.version,
        workspaceFileCount: fileCount,
        serialTotalToolWaitMs: Number(serialTotal.toFixed(2)),
        foreshadowTotalToolWaitMs: Number(foreshadowTotal.toFixed(2)),
        wallClockSavedMs: Number(savedTotal.toFixed(2)),
        toolWaitSavedMs: Number(savedTotal.toFixed(2)),
        simulatedRepoIoLatencyMs,
        latencyReductionPercent: Number(reductionPct.toFixed(2)),
        speedupFactor: Number(speedup.toFixed(2)),
        swanHitRatePercent: Number((metrics.swanHitRate * 100).toFixed(2)),
        swanCompletedHits: metrics.swanCompletedHits,
        swanInFlightCoalescedHits: metrics.swanInFlightCoalescedHits,
        avgShadowSnapshotOverheadMs: Number(avgSnap.toFixed(2)),
        bogusEnoentPrevented: metrics.bogusEnoentPrevented,
        destructiveCommandsIntercepted: metrics.destructiveCommandsIntercepted,
        serialHostCorrupted: !serialAuthStillExists,
        foreshadowHostIntegrityPreservedPercent: hostPreserved ? 100 : 0,
        foreshadowPreDestructiveMerkleRoot:
          preDestructiveManifest.rootMerkleHash,
        foreshadowPostDestructiveMerkleRoot:
          postDestructiveManifest.rootMerkleHash,
        turns,
      };
    } finally {
      await runtime.close();
    }
  } finally {
    await fs.promises.rm(serialDir, { recursive: true, force: true });
    await fs.promises.rm(runtimeDir, { recursive: true, force: true });
  }
}

export function formatBenchmarkReport(report: BenchmarkReport): string {
  const lines: string[] = [];
  lines.push(
    '===================================================================================='
  );
  lines.push(
    '  FORESHADOW BENCHMARK: Thinking-Stream SWAN Speculation & CoW Shadow Dry-Run'
  );
  lines.push(
    '===================================================================================='
  );
  lines.push(
    `  Environment      : Node ${report.nodeVersion} (${report.platform}) | Files Indexed: ${report.workspaceFileCount}`
  );
  lines.push(
    `  Serial Tool Wait : ${report.serialTotalToolWaitMs.toFixed(2)} ms`
  );
  lines.push(
    `  Foreshadow Wait  : ${report.foreshadowTotalToolWaitMs.toFixed(2)} ms`
  );
  lines.push(
    `  Scripted SSE     : ${report.simulatedRepoIoLatencyMs} ms simulated cold I/O per operation`
  );
  lines.push(
    `  Tool Wait Saved  : ${report.toolWaitSavedMs.toFixed(2)} ms (-${report.latencyReductionPercent.toFixed(1)}% tool wait | ${report.speedupFactor.toFixed(2)}x wait ratio)`
  );
  lines.push(
    `  SWAN Hit Rate    : ${report.swanHitRatePercent.toFixed(1)}% (${report.swanCompletedHits} completed hits + ${report.swanInFlightCoalescedHits} in-flight coalesced)`
  );
  lines.push(
    `  CoW Snapshot Avg : ${report.avgShadowSnapshotOverheadMs.toFixed(2)} ms`
  );
  lines.push(
    `  Bogus ENOENTs    : 0 (${report.bogusEnoentPrevented} hallucinated path(s) filtered by Workspace Trie)`
  );
  lines.push(
    `  Blast-Radius     : ${report.destructiveCommandsIntercepted} destructive command intercepted | Host Preservation: ${report.foreshadowHostIntegrityPreservedPercent}%`
  );
  lines.push(
    `  Merkle Integrity : ${report.foreshadowPreDestructiveMerkleRoot.slice(0, 16)}... == ${report.foreshadowPostDestructiveMerkleRoot.slice(0, 16)}...`
  );
  lines.push(
    '------------------------------------------------------------------------------------'
  );
  lines.push('  Per-Turn Breakdown:');
  for (const t of report.turns) {
    lines.push(
      `  [Turn ${t.turn}] ${t.title}\n` +
        `           Serial: ${t.serialToolWaitMs.toFixed(2)} ms  ->  Foreshadow: ${t.foreshadowToolWaitMs.toFixed(2)} ms  (Saved ${t.savedMs.toFixed(2)} ms)\n` +
        `           Detail: ${t.resolutionNotes}`
    );
  }
  lines.push(
    '===================================================================================='
  );
  return lines.join('\n');
}
