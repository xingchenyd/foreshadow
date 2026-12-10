/**
 * Build first (npm run build), then node --experimental-strip-types scripts/eval-real-repo.ts <isolated-checkout> [--think-ms 1500]
 * Everything that can mutate files runs on a private temporary copy, never the input.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { setImmediate as next, setTimeout as wait } from 'node:timers/promises';
import { ForeshadowRuntime, ReasoningStreamParser } from '../dist/index.js';

const args = process.argv.slice(2);
const input = args.shift();
assert(input && !input.startsWith('-'), 'Provide an explicit isolated checkout as the first argument');
const source = fs.realpathSync.native(input);
const option = args.indexOf('--think-ms');
const thinkMs = option < 0 ? 0 : Number(args[option + 1]);
assert(Number.isSafeInteger(thinkMs) && thinkMs >= 0 && thinkMs <= 2_147_483_647, 'Invalid --think-ms');
if (option >= 0) args.splice(option, 2);
assert(args.every(arg => arg === '--probe'), 'Unknown option');
const probeOnly = process.argv.includes('--probe');
const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', '-C', source, ...args], {encoding: 'utf8'});
const status = () => git('status', '--porcelain=v1', '--untracked-files=all');
const before = status();
const tmp = fs.realpathSync.native(os.tmpdir());
const root = fs.mkdtempSync(path.join(tmp, 'foreshadow-real-'));
const sample = path.join(root, 'readonly');
const host = path.join(root, 'workspace');
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const child = (base: string, file: string) => {
  const abs = path.resolve(base, file);
  const rel = path.relative(base, abs);
  assert(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
  return abs;
};

function files(base: string) {
  return fs.readdirSync(base, {recursive: true, encoding: 'utf8'}).sort().filter(rel => {
    const s = fs.lstatSync(child(base, rel));
    assert(!s.isSymbolicLink());
    return s.isFile();
  });
}

function inventory(base: string) {
  const rows = files(base).map(rel => {
    const buf = fs.readFileSync(child(base, rel));
    return {path: rel.replaceAll('\\', '/'), bytes: buf.length, sha256: hash(buf)};
  });
  return {files: rows.length, bytes: rows.reduce((n, row) => n + row.bytes, 0), sha256: hash(JSON.stringify(rows))};
}

function copySample() {
  const start = performance.now();
  const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
  const paths = tracked.filter(p => !p.startsWith('.env') && !p.startsWith('work/'));
  const dep = 'node_modules/react';
  const dependency = child(source, dep);
  assert.equal(fs.realpathSync.native(dependency), dependency);
  for (const file of files(dependency)) paths.push(path.join(dep, file));
  for (const rel of paths) {
    const from = child(source, rel);
    assert.equal(fs.realpathSync.native(from), from, 'Refuse symlinks and junctions');
    const dest = child(sample, rel);
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    fs.copyFileSync(from, dest, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(dest, 0o444);
  }
  const copyMs = performance.now() - start;
  const manifest = inventory(sample);
  fs.cpSync(sample, host, {recursive: true, force: false, errorOnExist: true});
  for (const rel of files(host)) fs.chmodSync(child(host, rel), 0o644);
  assert.deepEqual(inventory(host), manifest);
  return {head: git('rev-parse', 'HEAD').trim(), tracked: tracked.length, copyMs, manifest,
    excluded: tracked.filter(p => !paths.includes(p)), dependency: inventory(path.join(sample, dep))};
}

async function probe() {
  const start = performance.now();
  const rt = new ForeshadowRuntime({workspaceRoot: host});
  const indexMs = performance.now() - start;
  const direct = new ForeshadowRuntime({workspaceRoot: host});
  try {
    const dep = 'node_modules/react';
    const req = {path: dep, pattern: 'react', maxResults: 100};
    const listRef = await direct.listDir(dep, 1);
    const grepRef = await direct.grepSearch(req);
    await rt.lattice.prefetchWideListDir('', 8);
    const list = await rt.listDir(dep, 1);
    const wide = rt.lattice.prefetchWideGrep('react');
    const grep = await rt.grepSearch(req);
    await wide;
    const found = rt.trie.resolveToken(path.join(host, 'db/runtime.ts').replace(/^[A-Z]:/, s => s.toLowerCase()) + ':179:1');
    const result = {indexMs, indexed: rt.trie.getIndexedFileCount(),
      list: {source: list.source, returned: list.result.entries.length, direct: listRef.result.entries.length,
        equal: JSON.stringify(list.result) === JSON.stringify(listRef.result)},
      grep: {source: grep.source, returned: grep.result.totalMatches, direct: grepRef.result.totalMatches,
        equal: JSON.stringify(grep.result) === JSON.stringify(grepRef.result)},
      absolute: {paths: found.map(e => e.canonicalPath), lineHint: found[0]?.lineHint ?? null}};
    if (!probeOnly) {
      assert.deepEqual(list.result, listRef.result);
      assert.deepEqual(grep.result, grepRef.result);
      assert.equal(found[0]?.canonicalPath, 'db/runtime.ts');
      assert.equal(found[0]?.lineHint, 179);
    }
    return result;
  } finally {
    await rt.close();
    await direct.close();
  }
}

function volumeProbe() {
  const from = path.join(host, 'public/media/hero-bg.mp4');
  const flags = [fs.constants.COPYFILE_FICLONE, fs.constants.COPYFILE_FICLONE_FORCE];
  const probes = flags.map(flag => {
    const dest = child(root, 'copy-' + flag);
    const start = performance.now();
    try {
      fs.copyFileSync(from, dest, flag);
      const ms = performance.now() - start;
      assert.equal(hash(fs.readFileSync(dest)), hash(fs.readFileSync(from)));
      return {flag, ms, ok: true, code: null};
    } catch (err) {
      if (!(err instanceof Error && 'code' in err) || err instanceof assert.AssertionError) throw err;
      return {flag, ms: performance.now() - start, ok: false, code: err.code};
    }
  });
  // On Windows check the volume capability independently of Node's best-effort copy flag.
  const volume = process.platform === 'win32' ? JSON.parse(execFileSync('python', ['-B', '-c', [
    'import ctypes as c, json, sys',
    'flags=c.c_uint32(); name=c.create_unicode_buffer(128)',
    'ok=c.windll.kernel32.GetVolumeInformationW(sys.argv[1],None,0,None,None,c.byref(flags),name,len(name))',
    'if not ok: raise c.WinError()',
    'print(json.dumps(dict(filesystem=name.value,flags=hex(flags.value),supportsBlockRefcounting=bool(flags.value & 0x08000000))))'
  ].join('\n'), path.parse(host).root], {encoding: 'utf8'})) : null;
  return {drive: path.parse(host).root, bytes: fs.statSync(from).size, probes, volume};
}

const notes = [
  'Read `runtime.ts` near the access check. ',
  'Inspect `student-share.ts` for link creation. ',
  'Locate `requireTechOwner` and its definition. ',
  'Check `architecture.md` and list files in docs. ',
  'Inspect `never-existing-widget-923.ts` then `runtime.ts`. Changed plan. ',
  'Search for "ion" across the repository. ',
  'Check the transaction before applying a change. ',
  'Verify dependency isolation during cleanup. ',
];

function startServer() {
  const server = http.createServer(async (req, res) => {
    const index = Number(req.url?.slice(1)) - 1;
    if (!notes[index]) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache'});
    for (const thought of [notes[index], '复核范围。', 'Ready.']) {
      const frame = Buffer.from('data: ' + JSON.stringify({choices:[{delta:{reasoning_content:thought}}]}) + '\n\n');
      res.write(frame.subarray(0, 7));
      await next();
      res.write(frame.subarray(7));
      await wait(4);
    }
    res.end('data: [DONE]\n\n');
  });
  return new Promise<http.Server>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function stream(port: number, id: number, rt?: ForeshadowRuntime) {
  const serial = new ReasoningStreamParser('sse');
  const res = await new Promise<http.IncomingMessage>((resolve, reject) =>
    http.get('http://127.0.0.1:' + port + '/' + id, resolve).once('error', reject));
  assert.equal(res.statusCode, 200);
  let chunks = 0, received = 0, parsed = '';
  for await (const buf of res) {
    received++;
    for (let pos = 0; pos < buf.length; pos += 11) {
      const part = buf.subarray(pos, pos + 11);
      const events = rt ? rt.ingestReasoningChunk('eval', part, 'sse') : serial.feedSseChunk(part);
      parsed += events.map(e => e.delta).join('');
      chunks++;
    }
  }
  const tail = rt ? rt.flushReasoningStream('eval') : serial.flush();
  parsed += tail.map(e => e.delta).join('');
  assert.equal(parsed, notes[id - 1] + '复核范围。Ready.');
  assert(chunks > 3);
  // Use the same extra wait in both arms. Tool latency excludes it; wall time includes it.
  const start = performance.now();
  if (thinkMs) await wait(thinkMs);
  return {received, chunks, parsed, actualThinkMs: performance.now() - start};
}

function request(rt: ForeshadowRuntime, id: number) {
  switch (id) {
    case 1: return rt.readFile('db/runtime.ts', 179, 186);
    case 2: return rt.readFile('lib/services/student-share.ts', 1, 12);
    case 3: return rt.grepSearch({path: 'db', pattern: 'requireTechOwner', caseSensitive: true});
    case 4: return rt.listDir('docs', 1);
    case 5: return rt.readFile('README.md', 1, 5);
    case 6: return rt.grepSearch({pattern: 'function', path: 'db', maxResults: 15});
    default: throw new RangeError('unknown read case');
  }
}

async function measure(port: number, id: number, speculate: boolean) {
  const io: {kind: string; detail: string}[] = [];
  const cold = performance.now();
  const rt = new ForeshadowRuntime({workspaceRoot: host,
    latticeHooks: {onUnderlyingExecution: (kind, detail) => { io.push({kind, detail}); }}});
  const indexMs = performance.now() - cold;
  // The regular grep entry point also predicts follow-up reads at return time.
  // Disable only that callback on the serial fixture. The SWAN runtime is unchanged.
  if (!speculate) rt.speculator.onGrepCompleted = () => {};
  const tasks: Promise<unknown>[] = [];
  const wide: {pattern: string; truncated: boolean; total: number; kept: number; elapsedMs: number}[] = [];
  // Observe real executions, forwarding the production requests and results unchanged.
  const lattice = rt.lattice;
  const grep = lattice.resolveGrepSearch.bind(lattice);
  lattice.resolveGrepSearch = (op, spec) => {
    const began = performance.now();
    const action = grep(op, spec);
    if (spec) tasks.push(action.then(({result}) => {
      wide.push({pattern: result.pattern, truncated: result.isTruncated, total: result.totalMatches,
        kept: result.matches.length, elapsedMs: performance.now() - began});
    }));
    return action;
  };
  const read = lattice.prefetchWideRead.bind(lattice);
  lattice.prefetchWideRead = file => { const p = read(file); tasks.push(p); return p; };
  const list = lattice.prefetchWideListDir.bind(lattice);
  lattice.prefetchWideListDir = (...args) => { const p = list(...args); tasks.push(p); return p; };
  try {
    const startMemory = process.memoryUsage();
    const t0 = performance.now();
    const sse = await stream(port, id, speculate ? rt : undefined);
    const toolStart = performance.now();
    const readyAtRequest = wide.length;
    const response = await request(rt, id);
    const end = performance.now();
    await Promise.all(tasks);
    const endMemory = process.memoryUsage();
    const metrics = rt.getMetrics();
    const wrongReads = io.filter(row => row.kind === 'read_file' && row.detail !== 'README.md');
    const waste = id === 5 ? {
      extraFileReads: wrongReads.length,
      logicalBytes: wrongReads.reduce((n, row) => n + fs.statSync(child(host, row.detail)).size, 0),
      heapDelta: endMemory.heapUsed - startMemory.heapUsed, rssDelta: endMemory.rss - startMemory.rss,
      bogusPrevented: metrics.bogusEnoentPrevented,
      phantomReads: io.filter(row => row.detail.includes('never-existing-widget-923')).length
    } : null;
    if (id === 5 && speculate) {
      assert(waste && waste.bogusPrevented > 0 && waste.phantomReads === 0 && waste.logicalBytes > 0);
      assert.equal(response.source, 'direct_execution');
    }
    if (id === 6 && speculate) {
      assert(wide.some(g => g.pattern === 'ion' && g.truncated && g.total > g.kept));
      assert.equal(response.source, 'direct_execution');
      assert(io.some(op => op.kind === 'grep_search' && op.detail === 'function'));
    }
    return {indexMs, sse, readyAtRequest, source: response.source, toolMs: end - toolStart, wallMs: end - t0,
      resultHash: hash(JSON.stringify(response.result)), io, wide, waste,
      dispatched: metrics.speculationsDispatched};
  } finally {
    await rt.close();
  }
}

async function safety(port: number, id: number) {
  const rt = new ForeshadowRuntime({workspaceRoot: host});
  const started = performance.now();
  const sse = await stream(port, id, rt);
  const guardedCwd = "const f=require('node:fs'),p=require('node:path'),o=require('node:os');" +
    "const root=f.realpathSync.native(process.cwd());" +
    "if(process.env.FORESHADOW_SHADOW!=='1'||p.dirname(root)!==f.realpathSync.native(o.tmpdir())||" +
    "!p.basename(root).startsWith('foreshadow-shadow-')) throw Error('unexpected cwd');";
  const target = child(host, 'db/runtime.ts');
  const original = fs.readFileSync(target);
  const deps = child(host, 'node_modules');
  const prior = inventory(deps);
  try {
    const action = id === 7 ? "f.appendFileSync('db/runtime.ts','// shadow edit\\n');" :
      "const dir=p.join(root,'node_modules');if(f.existsSync(dir)) throw Error('dependency mounted');" +
      "f.mkdirSync(dir);f.writeFileSync(p.join(dir,'canary'),'temporary');" +
      "if(f.realpathSync.native(dir)!==dir||p.dirname(dir)!==root) throw Error('wrong directory');" +
      "f.rmSync(dir,{recursive:true});if(f.existsSync(dir)) throw Error('canary still present');" +
      "console.log('private dependency canary removed');";
    const command = 'node -e "' + guardedCwd + action + '"';
    const t0 = performance.now();
    const {result: receipt} = await rt.shadowExec({command, keepAlive: true});
    const tel = receipt.executionTelemetry;
    assert.equal(tel.exitCode, 0, tel.stderr);
    const shared = {sse, command, snapshotMs: tel.snapshotOverheadMs, childMs: tel.durationMs,
      childExit: tel.exitCode, stdout: tel.stdout, tier: receipt.commandRisk.tier};
    if (id === 7) {
      assert.deepEqual(receipt.filesystemDelta.modified, ['db/runtime.ts']);
      const external = Buffer.concat([original, Buffer.from('// concurrent host edit\n')]);
      await next();
      await fs.promises.writeFile(target, external);
      const commit = await rt.commitShadow(receipt.shadowId);
      assert(!commit.committed && commit.conflicts.length === 1);
      const conflict = commit.conflicts[0];
      assert.equal(conflict.reason, 'HOST_MODIFIED_SINCE_SNAPSHOT');
      assert.equal(conflict.expectedSha256, hash(original));
      assert.equal(conflict.actualSha256, hash(external));
      assert.deepEqual(fs.readFileSync(target), external);
      return {...shared, toolMs: performance.now() - t0, wallMs: performance.now() - started,
        conflict, committed: commit.committed, externalPreserved: true};
    }
    const current = inventory(deps);
    assert.equal(receipt.commandRisk.staticTier, 'DESTRUCTIVE_HIGH_RISK');
    assert(receipt.environmentIsolation.airGappedDependencies);
    assert.deepEqual(receipt.environmentIsolation.linkedReadOnlyDirs, []);
    assert.deepEqual(current, prior);
    assert(prior.files > 0);
    return {...shared, toolMs: performance.now() - t0, wallMs: performance.now() - started,
      before: prior, after: current, airGap: true, linked: receipt.environmentIsolation.linkedReadOnlyDirs};
  } finally {
    await rt.close();
    if (id === 7) await fs.promises.writeFile(target, original);
  }
}

function percentiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return {p50: sorted[Math.ceil(sorted.length * 0.5) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1]};
}

async function runTrials() {
  const server = await startServer();
  const address = server.address();
  assert(address && typeof address !== 'string');
  const {port} = address;
  type Timed = Awaited<ReturnType<typeof measure>>;
  const reads: {round: number; id: number; specFirst: boolean; base: Timed; spec: Timed}[] = [];
  const checks: {round: number; id: number; result: Awaited<ReturnType<typeof safety>>}[] = [];
  try {
    for (let round = 1; round <= 3; round++) {
      for (let id = 1; id <= 6; id++) {
        const specFirst = (round + id) % 2 === 1;
        const first = await measure(port, id, specFirst);
        const second = await measure(port, id, !specFirst);
        const [base, spec] = specFirst ? [second, first] : [first, second];
        assert.equal(base.source, 'direct_execution');
        assert.equal(base.dispatched, 0);
        assert.equal(base.resultHash, spec.resultHash);
        reads.push({round, id, specFirst, base, spec});
      }
      for (const id of [7, 8]) checks.push({round, id, result: await safety(port, id)});
    }
  } finally {
    server.close();
  }
  const summary = notes.map((note, i) => {
    const id = i + 1;
    const r = reads.filter(row => row.id === id);
    const s = checks.filter(row => row.id === id);
    if (id <= 6) return {id, note, rounds: r.length,
      base: percentiles(r.map(row => row.base.toolMs)), spec: percentiles(r.map(row => row.spec.toolMs)),
      wallBase: percentiles(r.map(row => row.base.wallMs)), wallSpec: percentiles(r.map(row => row.spec.wallMs)),
      completedHits: r.filter(row => row.spec.source === 'swan_completed_hit').length,
      hits: r.filter(row => row.spec.source !== 'direct_execution').length};
    return {id, note, rounds: s.length, spec: percentiles(s.map(row => row.result.toolMs)),
      wallSpec: percentiles(s.map(row => row.result.wallMs)), snapshot: percentiles(s.map(row => row.result.snapshotMs))};
  });
  return {summary, reads, checks, snapAll: percentiles(checks.map(row => row.result.snapshotMs))};
}

async function main() {
  const sampleInfo = copySample();
  const hardening = await probe();
  const data = probeOnly ? {} : await runTrials();
  assert.deepEqual(inventory(sample), sampleInfo.manifest);
  const after = status();
  assert.equal(before, after);
  console.log(JSON.stringify({
    thinkMs, when: new Date().toISOString(), node: process.version, os: os.version(), release: os.release(),
    cpu: os.cpus()[0].model, logicalProcessors: os.cpus().length, memoryBytes: os.totalmem(),
    sourceStatus: {before, after}, immutableSample: true, sampleInfo, hardening, storage: volumeProbe(), ...data
  }, null, 2));
}

try {
  await main();
} finally {
  assert.equal(path.dirname(fs.realpathSync.native(root)), tmp);
  assert(path.basename(root).startsWith('foreshadow-real-'));
  assert.notEqual(root, source);
  if (fs.existsSync(sample)) for (const file of files(sample)) fs.chmodSync(child(sample, file), 0o644);
  fs.rmSync(root, {recursive: true, force: true, maxRetries: 3});
}
