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
  t.after(peer.close);
  const invoke = async (name: string, args: object) => {
    const reply = await peer.server.handleJsonRpc({
      id: 1, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: args },
    });
    assert(!reply?.error, reply?.error?.message);
    await peer.waitForPrefetch();
    return reply?.result as ToolResponse;
  };
  return {
    stats, rankings, invoke,
    read: (file: string, range: object = {}) => invoke('read_file', { path: file, ...range }),
  };
}

const calls = {
  'src/cart.ts': 'import { idle } from "./idle.js";\nimport { charge as pay } from "./pay.js";\npay(3);\n',
  'src/idle.ts': 'export function idle() {}\n',
  'src/pay.ts': 'export function charge() {}\n',
  'tests/cart.test.ts': 'test("shopping", () => {})\n',
};

it('CLI smart stdio ranks an actual call and explains its first hit without changing compact text',
  { timeout: 15_000 }, async t => {
    const ws = await fixture(t, calls);
    const child = spawn(process.execPath, [
      path.resolve(__dirname, '../src/cli.js'), 'direct', '--workspace', ws,
      '--prefetch=smart', '--task-type', 'debug', '--stats',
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
