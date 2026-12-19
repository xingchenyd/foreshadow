import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { it, type TestContext } from 'node:test';
import {
  createDirectMcp, type DirectMcpOptions, type DirectStats, type PredictionInfo, type RankedCandidate,
} from '../src/index.js';

interface ToolResponse {
  content: [{ text: string }];
  structuredContent: { source: string; prediction?: PredictionInfo; result: unknown };
}

async function fixture(t: TestContext, files: Record<string, string>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-predict-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(root, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, contents);
  }
  return root;
}

function session(t: TestContext, workspaceRoot: string, options: Partial<DirectMcpOptions> = {}) {
  const stats: DirectStats[] = [];
  const rankings: RankedCandidate[][] = [];
  const peer = createDirectMcp({
    workspaceRoot, prefetch: 'smart', onStats: event => stats.push(event),
    onPrediction: items => rankings.push([...items]), ...options,
  });
  let closed = false;
  const finish = async () => {
    if (!closed) { closed = true; await peer.close(); }
    return stats.at(-1)!;
  };
  t.after(async () => { await finish(); });
  const invoke = async (name: string, args: object) => {
    const reply = await peer.server.handleJsonRpc({
      id: 1, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: args },
    });
    assert(!reply?.error, reply?.error?.message);
    await peer.waitForPrefetch();
    return reply?.result as ToolResponse;
  };
  return {
    stats, rankings, invoke, finish, ready: () => peer.waitForPrefetch(),
    read: (file: string, range: object = {}) => invoke('read_file', { path: file, ...range }),
  };
}

const calls = {
  'src/cart.ts': 'import { idle } from "./idle.js";\nimport { charge as pay } from "./pay.js";\npay(3);\n',
  'src/idle.ts': 'export function idle() {}\n',
  'src/pay.ts': 'export function charge() {}\n',
  'tests/cart.test.ts': 'test("shopping", () => {})\n',
};

for (const mode of ['smart', 'adaptive']) it('CLI ' + mode + ' stdio ranks an actual call and explains its first hit without changing compact text',
  { timeout: 15_000 }, async t => {
    const ws = await fixture(t, calls);
    const child = spawn(process.execPath, [
      path.resolve(__dirname, '../src/cli.js'), 'direct', '--workspace', ws,
      '--prefetch=' + mode, '--task-type', 'debug', '--stats',
    ], { env: {}, windowsHide: true, signal: t.signal });
    const exit = once(child, 'close');
    t.after(() => { if (child.exitCode === null) child.kill(); });
    const replies = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const events = readline.createInterface({ input: child.stderr })[Symbol.asyncIterator]();
    const read = async (file: string) => {
      const params = { name: 'read_file', arguments: { path: file } };
      child.stdin.write(JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/call', params }) + '\n');
      return JSON.parse((await replies.next()).value).result as ToolResponse;
    };
    await read('src/cart.ts');
    const stat = JSON.parse((await events.next()).value);
    assert.equal(stat.event, 'prefetch');
    assert.doesNotMatch(JSON.stringify(stat), /cart|pay|idle|charge/);
    const reply = await read('src/pay.ts');
    assert.equal(reply.structuredContent.source, 'swan_completed_hit');
    const info = reply.structuredContent.prediction!;
    assert.equal(info.taskType, 'debug');
    assert.equal(info.rank, 1);
    assert.ok(info.candidates >= 2 && info.score > 0 && info.score <= 100);
    assert.deepEqual(info.reasons, ['import', 'call']);
    assert.deepEqual(info, stat.prediction);
    assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent.result);
    assert.equal((await read('src/pay.ts')).structuredContent.prediction, undefined);
    child.stdin.end();
    let summary;
    do { summary = JSON.parse((await events.next()).value); } while (summary.event !== 'summary');
    assert.equal(summary.predictionHits, 1);
    assert.equal(summary.completedHits, 2);
    if (mode === 'adaptive') {
      assert.equal(summary.adaptive.unusedBytes, 0);
    }
    assert.deepEqual(await exit, [0, null]);
  });

it('test mode follows source/test pairs in both directions, including listed alternatives', async t => {
  const root = await fixture(t, { ...calls, 'src/widget.ts': 'class Widget {}', 'src/widget.spec.ts': 'test()' });
  const test = session(t, root, { taskType: 'test' });
  const control = session(t, root, { prefetch: 'off' });
  await test.read('src/cart.ts');
  const hit = await test.read('tests/cart.test.ts');
  assert.equal(hit.structuredContent.source, 'swan_completed_hit');
  assert.deepEqual(hit.structuredContent.prediction?.reasons, ['test-pair']);
  assert.equal(hit.content[0].text, (await control.read('tests/cart.test.ts')).content[0].text);
  const auto = session(t, root);
  await auto.read('tests/cart.test.ts');
  const source = await auto.read('src/cart.ts');
  assert.equal(source.structuredContent.prediction?.taskType, 'test');
  await test.invoke('list_dir', { path: 'src' });
  await test.read('src/widget.ts');
  assert.ok((await test.read('src/widget.spec.ts')).structuredContent.prediction?.reasons.includes('listed'));
});

it('joins observed import edges without reading a predicted dependency recursively', async t => {
  const root = await fixture(t, calls);
  const peer = session(t, root);
  await peer.read('src/cart.ts');
  assert.equal(peer.stats.length, 1);
  assert.equal(peer.rankings[0][0].path, 'src/pay.ts');
  await peer.read('src/pay.ts');
  const result = await peer.read('src/idle.ts');
  assert.deepEqual(result.structuredContent.prediction?.reasons, ['graph-peer']);
  assert.equal(peer.stats.length, 2);
  assert.ok(peer.rankings.every(group => group.length <= 4));
});

it('limits parsing to the requested window and recognizes Python aliases and assigned require', async t => {
  const root = await fixture(t, {
    'calc.py': 'from .other import other\nfrom .amount import rate as cost\ncost(1)\n',
    'amount.py': 'def rate(x): return x\n', 'other.py': 'def other(): pass\n',
    'app.cjs': 'const first = require("./unused.cjs");\nconst named = require("./called.cjs");\nnamed.run();\n',
    'unused.cjs': '// not invoked', 'called.cjs': 'exports.run = () => 7;',
  });
  const p = session(t, root);
  await p.read('calc.py');
  assert.equal(p.rankings[0][0].path, 'amount.py');
  await p.read('app.cjs');
  assert.equal(p.rankings[1][0].path, 'called.cjs');
  const narrow = session(t, root);
  await narrow.read('calc.py', { startLine: 1, endLine: 1 });
  assert.equal(narrow.rankings[0][0].path, 'other.py');
  assert.equal((await narrow.read('amount.py')).structuredContent.source, 'direct_execution');
});

it('keeps unseen lines out of MCP replies and rankings, and ordinary range hits out of prediction hits', async t => {
  const root = await fixture(t, {
    'index.ts': 'const first = 1;\nconst last = 2;\nimport "./unseen.ts";\n',
    'unseen.ts': 'export const item = 3;\n',
  });
  const p = session(t, root, { prefetch: 'adaptive' });
  for (const n of [1, 2]) {
    const reply = await p.read('index.ts', { startLine: n, endLine: n });
    assert.doesNotMatch(JSON.stringify(reply), /unseen/);
    assert.equal(reply.structuredContent.source, n === 1 ? 'direct_execution' : 'swan_completed_hit');
    assert.equal(reply.structuredContent.prediction, undefined);
  }
  assert(!p.rankings.flat().some(x => x.path === 'unseen.ts'));
  const summary = await p.finish();
  assert.equal(summary.attempted, 0);
  assert.equal(summary.predictionHits, 0);
  assert.equal(summary.completedHits, 1);
});

it('ranks a search definition, caller or test by task and abstains on ambiguous or truncated results', async t => {
  const root = await fixture(t, {
    'src/api.ts': 'export function executeOrder() {}',
    'src/start.ts': 'executeOrder();',
    'tests/start.test.ts': '// executeOrder',
    'a.ts': 'sameValue();', 'b.ts': 'sameValue();',
  });
  for (const [taskType, target, reason] of [
    ['explore', 'src/api.ts', 'definition'], ['debug', 'src/start.ts', 'caller'], ['test', 'tests/start.test.ts', 'test-file'],
  ] as const) {
    const p = session(t, root, { taskType });
    await p.invoke('grep_search', { pattern: 'executeOrder' });
    assert.equal(p.rankings[0][0].path, target);
    assert.ok((await p.read(target)).structuredContent.prediction?.reasons.includes(reason));
  }
  const tied = session(t, root);
  await tied.invoke('grep_search', { pattern: 'sameValue' });
  await tied.invoke('grep_search', { pattern: 'executeOrder', maxResults: 1 });
  assert.equal(tied.stats.length, 0);
});

it('uses repeated local co-changes only when explicitly enabled and degrades without Git', async t => {
  const root = await fixture(t, { 'a.ts': 'a', 'b.ts': 'b', 'once.ts': 'once' });
  const noGit = session(t, root, { gitHistory: true });
  await noGit.read('a.ts');
  assert.equal(noGit.stats.length, 0);
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'commit.gpgsign=false', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'core.hooksPath=empty-hooks', ...args,
  ], { cwd: root, windowsHide: true, stdio: 'pipe', env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  } });
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'sample one');
  for (const file of ['a.ts', 'b.ts']) await fs.appendFile(path.join(root, file), '2');
  git('add', '.');
  git('commit', '-qm', 'sample two');
  for (const prefetch of ['off', 'balanced', 'smart'] as const) {
    const p = session(t, root, { taskType: 'edit', prefetch, gitHistory: prefetch !== 'smart' });
    await p.read('a.ts');
    assert.equal(p.stats.length, 0);
    assert.equal((await p.read('b.ts')).structuredContent.source, 'direct_execution');
  }
  const enabled = session(t, root, { taskType: 'edit', gitHistory: true });
  await enabled.read('a.ts');
  assert.equal(enabled.stats[0]?.gitHistory, 'ready');
  assert.equal(enabled.rankings[0][0].path, 'b.ts');
  assert.ok(!enabled.rankings[0].some(item => item.path === 'once.ts'));
  assert.deepEqual((await enabled.read('b.ts')).structuredContent.prediction?.reasons, ['git-cochange']);
});

it('skips excluded, linked and oversized candidates, and drops attribution on a stale prediction', async t => {
  const root = await fixture(t, {
    'entry.ts': 'import "./.private/secret.ts";\nimport "./node_modules/lib.ts";\nimport "./tool.ts";\nimport "./large.ts";\n',
    '.private/secret.ts': 'hidden', 'node_modules/lib.ts': 'dependency',
    'copy.ts': 'linked', 'large.ts': 'x'.repeat(128 * 1024 + 1),
    ...calls,
  });
  await fs.link(path.join(root, 'copy.ts'), path.join(root, 'tool.ts'));
  const p = session(t, root);
  await p.read('entry.ts');
  assert.equal(p.stats.length, 0);
  await p.read('src/cart.ts');
  await fs.writeFile(path.join(root, 'src/pay.ts'), 'export const updated = true;');
  const fresh = await p.read('src/pay.ts');
  assert.equal(fresh.structuredContent.source, 'direct_execution');
  assert.equal(fresh.structuredContent.prediction, undefined);
  assert.match(fresh.content[0].text, /updated/);
});

it('keeps the 64-file lifetime limit with one 128 KiB admission per foreground operation', async t => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 66; i++) {
    files['main' + i + '.ts'] = 'import "./dep' + i + '.ts";';
    files['dep' + i + '.ts'] = 'x'.repeat(128 * 1024);
  }
  const root = await fixture(t, files);
  const p = session(t, root);
  for (let i = 0; i < 66; i++) await p.read('main' + i + '.ts');
  assert.equal(p.stats.length, 64);
  assert.equal(p.stats.at(-1)?.admittedBytes, 8 * 1024 * 1024);
  assert.equal((await p.read('dep65.ts')).structuredContent.source, 'direct_execution');
});

it('adaptive abstains from weak neighbors, equal debug imports, costly files and missing targets', async t => {
  const root = await fixture(t, {
    ...calls,
    'src/tie.ts': 'import "./one.ts";\nimport "./two.ts";\n',
    'src/one.ts': 'one', 'src/two.ts': 'two',
    'src/bulk.ts': 'x'.repeat(100 * 1024),
    'src/costly.ts': 'import "./bulk.ts";\n',
    'src/missing.ts': 'import "./no-such-file.ts";\n',
  });
  const guarded = session(t, root, { prefetch: 'adaptive', taskType: 'debug' });
  await guarded.read('src/tie.ts');
  await guarded.read('src/costly.ts');
  await guarded.read('src/missing.ts');
  const outcome = await guarded.finish();
  assert.equal(outcome.attempted, 0);
  assert.equal(outcome.adaptive?.ambiguous, 1);
  assert.equal(outcome.adaptive?.cost, 1);
  assert.equal(outcome.adaptive?.unavailable, 1);

  const graph = session(t, root, { prefetch: 'adaptive' });
  await graph.read('src/cart.ts');
  assert.ok((await graph.read('src/pay.ts')).structuredContent.prediction?.reasons.includes('call'));
  // Only a common parent suggests idle.ts, so it should not be fetched.
  assert.equal((await graph.read('src/idle.ts')).structuredContent.source, 'direct_execution');
  const summary = await graph.finish();
  assert.equal(summary.predictionHits, 1);
  assert.ok(summary.adaptive!.weak > 0);
  assert.equal(summary.attempted, 1);
});

it('adaptive credits a delayed reuse exactly once and leaves unrelated user reads unchanged', async t => {
  const root = await fixture(t, {
    'first.ts': 'import "./late.ts";\n', 'late.ts': 'line 1\nline 2\n', 'a.ts': 'one', 'b.ts': 'two',
  });
  const p = session(t, root, { prefetch: 'adaptive' });
  const off = session(t, root, { prefetch: 'off' });
  for (const file of ['first.ts', 'a.ts', 'b.ts']) {
    assert.equal((await p.read(file)).content[0].text, (await off.read(file)).content[0].text);
  }
  const range = { startLine: 2, endLine: 2 };
  const reused = await p.read('late.ts', range);
  assert.equal(reused.content[0].text, (await off.read('late.ts', range)).content[0].text);
  assert.ok(reused.structuredContent.prediction);
  assert.equal((await p.read('late.ts')).structuredContent.prediction, undefined);
  const summary = await p.finish();
  assert.equal(summary.completedHits, 2);
  assert.equal(summary.predictionHits, 1);
  assert.equal(summary.adaptive?.missedWithinWindow, 1);
  assert.equal(summary.adaptive?.lateHits, 1);
  assert.equal(summary.adaptive?.unusedBytes, 0);
});

it('adaptive recognizes nested, central and component Python test suites in a bounded probe', async t => {
  const root = await fixture(t, {
    'engine/geom/volume.py': 'from .math import compute\ncompute()',
    'engine/geom/math.py': 'def compute(): pass',
    'engine/geom/tests/test_volume.py': 'def test_volume(): pass',
    'src/engine/reader.py': 'def load(): pass',
    'tests/test_reader.py': 'def test_read(): pass',
    'engine/checker.py': 'def verify(): pass',
    'tests/checker/tests.py': 'def test_check(): pass',
    'other.py': '# intervening read',
  });
  const passive = session(t, root, { prefetch: 'adaptive', taskType: 'explore' });
  await passive.read('src/engine/reader.py');
  assert.equal((await passive.finish()).attempted, 0);
  const listed = session(t, root, { prefetch: 'adaptive' });
  await listed.invoke('list_dir', { path: 'tests' });
  await listed.read('src/engine/reader.py');
  assert.ok((await listed.read('tests/test_reader.py')).structuredContent.prediction?.reasons.includes('listed'));
  const p = session(t, root, { prefetch: 'adaptive', taskType: 'test' });
  for (const [source, test] of [
    ['engine/geom/volume.py', 'engine/geom/tests/test_volume.py'],
    ['src/engine/reader.py', 'tests/test_reader.py'],
    ['engine/checker.py', 'tests/checker/tests.py'],
  ]) {
    await p.read(source);
    if (source.includes('reader')) await p.read('other.py');
    assert.ok((await p.read(test)).structuredContent.prediction?.reasons.includes('test-pair'));
  }
  assert.ok(p.rankings.every(r => r.length <= 4));
  const stats = await p.finish();
  assert.equal(stats.adaptive?.immediateHits, 2);
  assert.equal(stats.adaptive?.secondHits, 1);
  assert.equal(stats.adaptive?.lateHits, 0);
  assert.equal(stats.adaptive?.unusedBytes, 0);
  const reverse = session(t, root, { prefetch: 'adaptive' });
  await reverse.read('engine/geom/tests/test_volume.py');
  assert.ok((await reverse.read('engine/geom/volume.py')).structuredContent.prediction);
});

it('finds called Python sibling aliases while rejecting outside roots and duplicate cached windows', async t => {
  const root = await fixture(t, {
    'lib/driver.py': 'from ... import escape\nfrom . import alpha, beta as b\nb.run()\nfrom . import gamma\ngamma.run()',
    'lib/alpha.py': '# unused', 'lib/beta.py': 'def run(): pass', 'lib/gamma.py': 'def run(): pass',
  });
  const p = session(t, root, { prefetch: 'adaptive' });
  for (let i = 0; i < 2; i++) await p.read('lib/driver.py', { startLine: 1, endLine: 3 });
  assert.equal(p.rankings.length, 1);
  assert.ok(p.rankings[0].every(r => !r.path.includes('..') && !r.path.includes('gamma')));
  const hit = await p.read('lib/beta.py');
  assert.deepEqual(hit.structuredContent.prediction?.reasons, ['import', 'call']);
  await p.read('lib/driver.py', { startLine: 4, endLine: 5 });
  assert.ok((await p.read('lib/gamma.py')).structuredContent.prediction);
  const summary = await p.finish();
  assert.equal(summary.adaptive?.immediateHits, 1);
  assert.equal(summary.adaptive?.secondHits, 1);
  assert.doesNotMatch(JSON.stringify(summary), /driver|gamma|alpha|beta/);
});

it('adaptive bounds unused work across a session, releases bytes on late hits and rejects large passive imports', async t => {
  const files: Record<string, string> = {
    'index.ts': 'import "./heavy.ts";', 'heavy.ts': 'x'.repeat(32 * 1024 + 1),
  };
  for (let i = 0; i < 12; i++) {
    files['src/task' + i + '.ts'] = 'import { run } from "./runner' + i + '.ts";\nrun()';
    files['src/runner' + i + '.ts'] = 'x'.repeat(96 * 1024);
  }
  const root = await fixture(t, files);
  const auto = session(t, root, { prefetch: 'adaptive' });
  await auto.read('index.ts');
  assert.equal((await auto.finish()).adaptive?.cost, 1);
  const p = session(t, root, { prefetch: 'adaptive', taskType: 'debug' });
  for (let i = 0; i < 12; i++) await p.read('src/task' + i + '.ts');
  const hit = await p.read('src/runner0.ts');
  assert.ok(hit.structuredContent.prediction);
  const stats = await p.finish();
  assert.ok(stats.adaptive!.budget > 0);
  assert.ok(stats.adaptive!.peakUnusedBytes <= 512 * 1024);
  assert.equal(stats.adaptive!.unusedBytes, stats.admittedBytes - 96 * 1024);
  assert.equal(stats.adaptive!.lateHits, 1);
});

it('an adaptive stale read falls back without claiming a prediction win on later cache hits', async t => {
  const root = await fixture(t, { 'a.ts': 'import "./b.ts";', 'b.ts': 'small' });
  const p = session(t, root, { prefetch: 'adaptive' });
  await p.read('a.ts');
  await fs.writeFile(path.join(root, 'b.ts'), 'externally changed');
  const current = await p.read('b.ts');
  assert.equal(current.structuredContent.source, 'direct_execution');
  assert.equal(current.structuredContent.prediction, undefined);
  assert.equal((await p.read('b.ts')).structuredContent.prediction, undefined);
  const summary = await p.finish();
  assert.equal(summary.predictionHits, 0);
  assert.equal(summary.adaptive?.unusedBytes, Buffer.byteLength('small'));
});

it('a speculative lookup of an existing foreground cache entry never earns prediction credit', async t => {
  const files: Record<string, string> = { 'old.ts': 'old', 'hint.ts': 'import "./old.ts";' };
  for (let i = 0; i < 65; i++) files['other' + i + '.ts'] = '// plain';
  const root = await fixture(t, files);
  const p = session(t, root, { prefetch: 'adaptive' });
  await p.read('old.ts');
  // Leave the 64-entry recent-read set while remaining in the ordinary cache.
  for (let i = 0; i < 65; i++) await p.read('other' + i + '.ts');
  await p.read('hint.ts');
  const served = await p.read('old.ts');
  assert.equal(served.structuredContent.source, 'swan_completed_hit');
  assert.equal(served.structuredContent.prediction, undefined);
  const summary = await p.finish();
  assert.equal(summary.attempted, 1);
  assert.equal(summary.predictionHits, 0);
  assert.equal(summary.adaptive?.unusedBytes, 0);
});

it('unfollowed reads tighten the adaptive threshold, then successful reuse restores it', async t => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 24; i++) {
    files['request' + i + '.ts'] = 'import "./target' + i + '.ts";';
    files['target' + i + '.ts'] = 'value ' + i;
  }
  const root = await fixture(t, files);
  const p = session(t, root, { prefetch: 'adaptive' });
  for (let i = 0; i < 12; i++) await p.read('request' + i + '.ts');
  const initial = p.stats.at(-1)!.attempted;
  assert(initial > 0 && initial < 12);
  const follow = [];
  for (let i = 12; i < 24; i++) {
    await p.read('request' + i + '.ts');
    follow.push(Boolean((await p.read('target' + i + '.ts')).structuredContent.prediction));
  }
  const summary = await p.finish();
  assert.ok(summary.adaptive!.feedback > 0);
  assert.ok(summary.attempted < 24);
  assert.equal(summary.predictionHits, follow.filter(Boolean).length);
  assert.ok(follow.slice(-4).every(Boolean));
  // Feedback stays in this instance. A new instance starts from the same base scores.
  const fresh = session(t, root, { prefetch: 'adaptive' });
  await fresh.read('request20.ts');
  assert.ok((await fresh.read('target20.ts')).structuredContent.prediction);
});

it('adaptive keeps task feedback separate and never admits more than 8 MiB', async t => {
  const files: Record<string, string> = { 'tests/example.test.ts': '// paired source' };
  for (let i = 0; i < 8; i++) {
    files['unused' + i + '.ts'] = 'import "./noFollow' + i + '.ts";';
    files['noFollow' + i + '.ts'] = 'unused';
  }
  const large = 'x'.repeat(128 * 1024);
  files['src/example.ts'] = large;
  for (let i = 0; i < 65; i++) {
    files['call' + i + '.ts'] = 'import { target } from "./code' + i + '.ts";\ntarget();';
    files['code' + i + '.ts'] = large;
  }
  const root = await fixture(t, files);
  const auto = session(t, root, { prefetch: 'adaptive' });
  for (let i = 0; i < 8; i++) await auto.read('unused' + i + '.ts');
  await auto.read('tests/example.test.ts');
  assert.equal((await auto.read('src/example.ts')).structuredContent.prediction?.taskType, 'test');
  assert.ok((await auto.finish()).adaptive!.feedback > 0);
  const p = session(t, root, { prefetch: 'adaptive', taskType: 'debug' });
  for (let i = 0; i < 65; i++) {
    await p.read('call' + i + '.ts');
    const result = await p.read('code' + i + '.ts', { startLine: 1, endLine: 1 });
    assert.equal(result.structuredContent.source, i < 64 ? 'swan_completed_hit' : 'direct_execution');
  }
  const summary = await p.finish();
  assert.equal(summary.attempted, 64);
  assert.equal(summary.predictionHits, 64);
  assert.equal(summary.admittedBytes, 8 * 1024 * 1024);
  assert.equal(summary.adaptive?.unusedBytes, 0);
});

it('allows a single large request path while enforcing both byte caps and excluding module guesses', async t => {
  const files: Record<string, string> = { 'one.ts': 'a\n' + 'x'.repeat(512 * 1024 - 2) };
  files['too-big.ts'] = files['one.ts'] + '!';
  for (let i = 0; i < 61; i++) {
    files['start' + i + '.ts'] = 'import { a } from "./dep' + i + '.ts"; a();';
    files['dep' + i + '.ts'] = 'a\n' + 'x'.repeat(128 * 1024 - 2);
  }
  const root = await fixture(t, files);
  for (const hint of [{ path: 'too-big.ts', source: 'path' }, { path: 'one.ts', source: 'module' }] as const) {
    const denied = session(t, root, { prefetch:'adaptive', taskPaths:[hint] });
    await denied.ready();
    assert.equal((await denied.finish()).admittedBytes, 0);
  }
  const p = session(t, root, { prefetch:'adaptive',taskType:'debug',taskPaths:[{path:'one.ts',source:'path'}] });
  await p.ready();
  const first = await p.read('one.ts', {endLine:1});
  assert.equal(first.structuredContent.prediction?.reasons[0], 'task-path');
  assert.doesNotMatch(first.content[0].text,/xx/);
  for (let i=0;i<61;i++) {
    await p.read('start' + i + '.ts');
    const r = await p.read('dep' + i + '.ts',{endLine:1});
    assert.equal(!!r.structuredContent.prediction,i<60);
  }
  const stats = await p.finish();
  assert.equal(stats.predictionHits,61);
  assert.equal(stats.admittedBytes,8 * 1024 * 1024);
  assert.equal(stats.adaptive!.unusedBytes,0);
  assert.equal(stats.adaptive!.peakUnusedBytes,512 * 1024);
  assert.ok(stats.adaptive!.budget);
});

it('adaptive auto probes only the entry module companion and limits its size', async t => {
  const root = await fixture(t, {
    'pkg/_cost.py': 'def cost(): pass',
    'pkg/tests/test_cost.py': '#'.repeat(80 * 1024),
    'pkg/next.py': 'def next(): pass',
    'pkg/tests/test_next.py': 'pass',
    'pkg/large.py': 'def large(): pass',
    'pkg/tests/test_large.py': '#'.repeat(80 * 1024 + 1),
  });
  const p = session(t, root, { prefetch: 'adaptive' });
  await p.read('pkg/_cost.py');
  await p.read('pkg/next.py');
  const hit = await p.read('pkg/tests/test_cost.py');
  assert.ok(hit.structuredContent.prediction?.reasons.includes('entry-pair'));
  assert.equal((await p.finish()).attempted, 1);
  const costly = session(t, root, { prefetch: 'adaptive' });
  await costly.read('pkg/large.py');
  assert.equal((await costly.finish()).adaptive!.cost, 1);
  assert.equal(costly.stats.at(-1)!.attempted, 0);
});

it('adaptive declines tied passive Python imports, but still follows a named call', async t => {
  const root = await fixture(t, {
    'one.py': '1', 'two.py': '2',
    'entry.py': 'from .one import a\nfrom .two import b',
    'run.py': 'from .one import a\nfrom .two import b\nb()',
  });
  const p = session(t, root, { prefetch: 'adaptive' });
  await p.read('entry.py');
  assert.equal(p.stats.length, 0);
  await p.read('run.py');
  assert.ok((await p.read('two.py')).structuredContent.prediction?.reasons.includes('call'));
  assert.equal((await p.finish()).adaptive!.ambiguous, 1);
});

it('preserves TypeScript import priority even when an entry companion exists', async t => {
  const root = await fixture(t, {
    'src/service.ts': 'import {format} from "./format.js";\nimport {bill} from "./bill.js";',
    'src/format.ts': 'const format = 1;',
    'src/bill.ts': 'const bill = 2;',
    'tests/service.test.ts': 'test()',
  });
  const p = session(t, root, { prefetch: 'adaptive' });
  await p.read('src/service.ts');
  assert.equal(p.rankings[0][0].path, 'src/format.ts');
  assert.equal(p.rankings[0][1].score, 62);
  assert.deepEqual((await p.read('src/format.ts')).structuredContent.prediction?.reasons, ['import']);
});

it('ordinary expanded windows preserve text, detect changes and never predict unseen lines', async t => {
  const root = await fixture(t, {
    'large.ts': 'x\r\n' + '// '.padEnd(68 * 1024, '.') + '\nimport "./hidden.ts";\r\nλ\n',
    'hidden.ts': 'secret',
  });
  const p = session(t, root, { prefetch: 'adaptive' });
  const one = await p.read('large.ts', { endLine: 1 });
  assert.equal(JSON.parse(one.content[0].text).content, 'x\r\n');
  const four = await p.read('large.ts', { startLine: 4, endLine: 4 });
  assert.equal(JSON.parse(four.content[0].text).content, 'λ\n');
  assert.equal(four.structuredContent.source, 'swan_completed_hit');
  assert.equal(four.structuredContent.prediction, undefined);
  assert(!p.rankings.flat().some(r => r.path === 'hidden.ts'));
  await fs.writeFile(path.join(root, 'large.ts'), 'changed');
  const changed = await p.read('large.ts');
  assert.equal(JSON.parse(changed.content[0].text).content, 'changed');
  const counts = await p.finish();
  assert.equal(counts.completedHits, 1);
  assert.equal(counts.attempted, 0);
  assert.equal(counts.predictionHits, 0);
});

it('direct window retention is bounded by count, line and byte limits even without prefetch', async t => {
  const files: Record<string, string> = { 'bytes.ts': 'z\n' + 'y'.repeat(512 * 1024), 'lines.ts': 'q\n'.repeat(16385) };
  for (let i = 0; i < 9; i++) files['f' + i + '.ts'] = 'x\n'.repeat(16384);
  const root = await fixture(t, files);
  const p = session(t, root, { prefetch: 'off' });
  for (const name of Object.keys(files)) await p.read(name, { endLine: 1 });
  const row = { startLine: 3, endLine: 3 };
  for (const file of ['bytes.ts','lines.ts','f0.ts']) {
    assert.equal((await p.read(file, row)).structuredContent.source, 'direct_execution');
  }
  assert.equal((await p.read('f8.ts', row)).structuredContent.source, 'swan_completed_hit');
  assert.equal((await p.finish()).attempted, 0);
});

it('tracks an exact symbol across languages and discounts unrelated frequent callers', async t=>{
  const root = await fixture(t,{
    'lib/price_rules.rb':'class PriceRules\nend',
    'lib/router.rb':'class Router\n  def seek\n    PriceRules.new\n  end\nend',
    'src/Service.php':'<?php\n final class Service { public function serve() {} }',
    'src/Api.php':'<?php\n class Api { private $state; }\n // new Service()',
    'src/frequent.rs':'  eprintln!("ready");\n'.repeat(8),
  });
  const peer = session(t,root,{prefetch:'adaptive'});
  for(const [pattern,file] of [['PriceRules','lib/price_rules.rb'],['Service','src/Service.php']]){
    await peer.invoke('grep_search',{pattern});
    const read=await peer.read(file);
    assert(read.structuredContent.prediction?.reasons.includes('symbol-file'));
  }
  await peer.invoke('grep_search',{pattern:'ready'});
  assert.equal((await peer.read('src/frequent.rs')).structuredContent.prediction,undefined);
  assert.equal((await peer.finish()).predictionHits,2);
});

it('uses only complete untied grep signals, keeping regex text and consumed leaders out of weak guesses',async t=>{
  const root=await fixture(t,{
    'src/Product.java':' public final class Product { }',
    'src/other.java':'Product();',
    'src/Parser.java':'Parser();',
    'src/Sample.java':'Parser();',
  });
  const peer=session(t,root,{prefetch:'adaptive'});
  await peer.read('src/Product.java');
  await peer.invoke('grep_search',{pattern:'Product'});
  await peer.invoke('grep_search',{pattern:'Parser',isRegex:true});
  await peer.invoke('grep_search',{pattern:'Parser',maxResults:1});
  assert.equal((await peer.finish()).attempted,0);
});
