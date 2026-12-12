// First run --prepare --cache <new-directory>. All subsequent replays use local blobs only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const repositories = [
  { name: 'express', project: 'expressjs/express', tag: 'v5.1.0', language: 'JavaScript', ext: '.js',
    commit: 'cd7d4397c398a3f3ecadeaf9ef6ac1377bd414c4' },
  { name: 'flask', project: 'pallets/flask', tag: '3.1.1', language: 'Python', ext: '.py',
    commit: '7fff56f5172c48b6f3aedf17ee14ef5c2533dfd1' },
  { name: 'vue', project: 'vuejs/core', tag: 'v3.5.17', language: 'TypeScript', ext: '.ts',
    commit: '5f8314cb7f4b25efcc189987639bd9ac7f171926' },
  { name: 'ripgrep', project: 'BurntSushi/ripgrep', tag: '14.1.1', language: 'Rust', ext: '.rs',
    commit: '4649aa9700619f94cf9c66876e9549d83420e16c' },
];
const { values: options } = parseArgs({ options: {
  cache: { type: 'string' }, prepare: { type: 'boolean' }, details: { type: 'boolean' },
  repeats: { type: 'string', default: '4' }, inventory: { type: 'boolean' },
} });
const repeats = Number(options.repeats);
assert(Number.isInteger(repeats) && repeats >= 1 && repeats <= 20, 'Use --repeats 1..20');
assert(options.cache, 'Supply --cache <directory outside this checkout>. Add --prepare on the first run.');
const cache = path.resolve(options.cache);
const checkout = fileURLToPath(new URL('../', import.meta.url));
const rel = path.relative(checkout, cache);
assert(path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep), 'Keep the cache outside Foreshadow');

function git(directory, args, input) {
  // Do not inherit credentials, project git settings, smudge filters or a custom template.
  const gitEnv = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : os.devNull,
    GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: options.prepare ? 'https' : '' };
  for (const key of ['PATH', 'SystemRoot', 'ProgramFiles', 'TEMP', 'TMP']) {
    if (process.env[key]) gitEnv[key] = process.env[key];
  }
  return execFileSync('git', ['-c', 'credential.helper=', '-c', 'core.hooksPath=disabled-hooks',
    '--no-pager', ...args], {
    cwd: directory, env: gitEnv, windowsHide: true, input, stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 128 * 1024 * 1024, timeout: 120_000,
  });
}

async function prepare() {
  await fs.mkdir(cache);
  for (const { name, project, commit } of repositories) {
    const directory = path.join(cache, name);
    const origin = 'https://github.com/' + project + '.git';
    await fs.mkdir(directory);
    git(directory, ['init', '--bare', '--quiet', '--template=']);
    git(directory, ['fetch', '--quiet', '--no-tags', '--depth=1', origin, commit + ':refs/heads/fixture']);
    const actual = git(directory, ['rev-parse', 'refs/heads/fixture^{commit}']).toString().trim();
    assert.equal(actual, commit);
    console.error('Prepared', project, commit);
  }
}

async function materialize({ name, commit, ext }, root) {
  const directory = path.join(cache, name);
  const tree = git(directory, ['ls-tree', '-rz', '--full-tree', commit]).toString('utf8').split('\0').filter(Boolean);
  const files = [];
  for (const entry of tree) {
    const tab = entry.indexOf('\t');
    const [mode, type, sha] = entry.slice(0, tab).split(' ');
    if (type !== 'blob' || !['100644', '100755'].includes(mode)) continue;
    const file = entry.slice(tab + 1);
    assert(!/[\\:\0\uFFFD]/.test(file) && !file.split('/').some(p => ['', '.', '..', '.git'].includes(p.toLowerCase())));
    files.push({ file, sha });
  }
  const data = git(directory, ['cat-file', '--batch'], files.map(f => f.sha + '\n').join(''));
  let offset = 0, bytes = 0, sources = 0, sourceBytes = 0;
  for (const { file, sha } of files) {
    const end = data.indexOf(10, offset);
    assert(end > offset);
    const [id, type, size] = data.subarray(offset, end).toString('ascii').split(' ');
    assert(id === sha && type === 'blob' && /^\d+$/.test(size));
    offset = end + 1;
    const blob = data.subarray(offset, offset + Number(size));
    assert.equal(createHash('sha1').update('blob ' + size + '\0').update(blob).digest('hex'), sha);
    offset += blob.length + 1;
    const output = path.join(root, file);
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(output, blob, { flag: 'wx' });
    bytes += blob.length;
    if (file.endsWith(ext)) { sources++; sourceBytes += blob.length; }
  }
  assert.equal(offset, data.length);
  return { files: files.length, bytes, sources, sourceBytes, skipped: tree.length - files.length };
}

async function withTree(repository, run) {
  const parent = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, 'foreshadow-trace-'));
  try {
    return await run(root, await materialize(repository, root));
  } finally {
    assert(path.dirname(root) === parent && path.basename(root).startsWith('foreshadow-trace-'));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Hand-authored navigation, never inferred from the predictor's output.
// Each trace uses a fresh session and visits each file at most once. No task labels
// or future steps are provided to the predictor. Strings are whole-file reads.
const read = (file, startLine, endLine) => ['read_file', { path: file, startLine, endLine }];
const list = path => ['list_dir', { path, maxDepth: 1 }];
const find = (path, pattern) => ['grep_search', { path, pattern, caseSensitive: true, maxResults: 48 }];
const vue = 'packages/reactivity/';
const ts = name => vue + 'src/' + name + '.ts';
const spec = name => vue + '__tests__/' + name + '.spec.ts';
const py = name => 'src/flask/' + name + '.py';
const traces = {
  express: [
    ['render chain', list('lib'), 'lib/express.js', 'lib/application.js', 'lib/view.js', 'test/app.render.js'],
    ['response encoding', 'lib/express.js', 'lib/response.js', 'lib/utils.js', 'test/res.json.js'],
    ['accept header', find('lib', 'req.accepts ='), read('lib/request.js', 112, 160), 'test/req.accepts.js'],
    ['sendFile test', 'test/res.sendFile.js', find('lib', 'res.sendFile ='), read('lib/response.js', 355, 460), 'lib/utils.js'],
    ['view integration', 'test/res.render.js', 'lib/response.js', 'lib/application.js', 'lib/view.js'],
    ['non-first import', 'index.js', 'lib/express.js', 'lib/request.js', 'lib/response.js', 'lib/application.js'],
    ['cross-cutting', 'lib/application.js', 'test/app.listen.js', 'lib/request.js', 'test/app.js', 'lib/view.js'],
    ['module map', find('lib', 'require('), 'lib/view.js', 'lib/application.js', 'lib/utils.js'],
  ],
  flask: [
    ['application stack', py('__init__'), py('app'), py('ctx'), py('globals'), 'tests/test_reqctx.py'],
    ['configuration test', list('src/flask'), py('config'), 'tests/test_config.py', py('app')],
    ['helper range', find('src/flask', 'def send_file('), read(py('helpers'), 400, 480), 'tests/test_helpers.py'],
    ['session interface', find('src/flask', 'class SecureCookieSessionInterface'), py('sessions'), py('json/tag'), 'tests/test_session_interface.py'],
    ['CLI entry', py('__main__'), py('cli'), 'tests/test_cli.py', py('helpers')],
    ['blueprints', py('__init__'), py('blueprints'), py('sansio/blueprints'), py('sansio/scaffold'), 'tests/test_blueprints.py'],
    ['JSON providers', py('json/__init__'), py('json/provider'), 'tests/test_json.py', py('json/tag')],
    ['context callers', find('src/flask', 'AppContext'), py('ctx'), py('app'), 'tests/test_appctx.py'],
  ],
  vue: [
    ['reactive proxies', list(vue + 'src'), ts('reactive'), ts('baseHandlers'), ts('collectionHandlers'), spec('reactive')],
    ['ref tracking', ts('ref'), ts('dep'), ts('effect'), spec('ref')],
    ['watch range', find(vue + 'src', 'export function watch('), read(ts('watch'), 120, 220), spec('watch')],
    ['effect definition', find(vue + 'src', 'export class ReactiveEffect<'), ts('effect'), ts('effectScope'), spec('effectScope')],
    ['type import', ts('effect'), ts('computed'), ts('constants'), ts('dep')],
    ['test to source', spec('computed'), ts('computed'), ts('effect'), ts('dep')],
    ['collection behavior', ts('reactive'), spec('collections/Map'), ts('collectionHandlers'), ts('constants'), ts('baseHandlers')],
    ['cleanup paths', find(vue + 'src', 'onWatcherCleanup'), ts('watch'), ts('effect'), spec('watch')],
  ],
  ripgrep: [
    ['CLI diagnostics', list('crates/core'), 'crates/core/main.rs', 'crates/core/messages.rs', 'crates/core/logger.rs'],
    ['argument parsing', 'crates/core/main.rs', 'crates/core/flags/mod.rs', 'crates/core/flags/parse.rs', 'crates/core/flags/lowargs.rs'],
    ['matcher range', find('crates/regex/src', 'pub struct RegexMatcher {'), read('crates/regex/src/matcher.rs', 360, 430), 'crates/regex/src/config.rs'],
    ['line buffer', find('crates/searcher/src', 'struct LineBuffer {'), 'crates/searcher/src/line_buffer.rs', 'crates/searcher/src/lines.rs', 'tests/multiline.rs'],
    ['regex syntax', 'crates/regex/src/lib.rs', 'crates/regex/src/ast.rs', 'crates/regex/src/literal.rs', 'crates/regex/src/error.rs'],
    ['search pipeline', 'crates/core/main.rs', 'crates/core/search.rs', 'crates/searcher/src/searcher/mod.rs', 'crates/searcher/src/searcher/core.rs'],
    ['configuration', 'crates/core/flags/mod.rs', 'crates/core/flags/config.rs', 'crates/core/flags/hiargs.rs', 'crates/core/flags/doc/mod.rs'],
    ['matcher callers', find('crates/regex/src', 'RegexMatcherBuilder'), 'crates/regex/src/matcher.rs', 'crates/regex/src/lib.rs', 'tests/regression.rs'],
  ],
};

const modes = ['off', 'balanced', 'smart', 'adaptive'];
const schedules = ['burst', 'gap10', 'drained'];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const sum = (rows, field) => rows.reduce((n, row) => n + row[field], 0);
const rounded = n => Number(n.toFixed(3));
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return rounded((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2);
}

async function task(root, [title, ...steps]) {
  const paths = new Set();
  const calls = [];
  for (const [id, step] of steps.entries()) {
    const [name, args] = typeof step === 'string' ? ['read_file', { path: step }] : step;
    const request = { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } };
    if (name !== 'read_file') { calls.push({ request }); continue; }
    assert(!paths.has(args.path), 'A repeat read could inflate prediction hits');
    paths.add(args.path);
    const file = await fs.readFile(path.join(root, args.path));
    const text = file.toString('utf8');
    const expected = args.startLine === undefined ? text :
      (text.match(/[^\n]*\n|[^\n]+/g) ?? []).slice(args.startLine - 1, args.endLine).join('');
    assert(expected, title + ' requested an empty range');
    calls.push({ request, expected, bytes: file.length });
  }
  return { title, calls };
}

async function replay(create, root, { title, calls }, mode, schedule) {
  let stats;
  const peer = create({ workspaceRoot: root, prefetch: mode, taskType: 'auto', gitHistory: false,
    onStats(event) { if (event.event === 'summary') stats = event; } });
  const results = [];
  try {
    for (const call of calls) {
      const start = performance.now();
      const reply = await peer.server.handleJsonRpc(call.request);
      const elapsedMs = performance.now() - start;
      results.push({ reply, elapsedMs, ...call });
      // Idle windows are fixed regardless of predictor state. Only the separate drained
      // diagnostic waits for completion. Include the same final window for unused work.
      if (schedule === 'gap10') await pause(10);
      if (schedule === 'drained') await peer.waitForPrefetch();
    }
  } finally { await peer.close(); }

  const hash = createHash('sha256');
  let completed = 0, inFlight = 0, reads = 0, eligible = 0, reused = 0, covered = 0, toolBytes = 0;
  const readTimes = [];
  for (const { request, reply, elapsedMs, expected, bytes } of results) {
    assert(reply?.result && !reply.error && !reply.result.isError, title + ' ' + JSON.stringify(request.params));
    const { source, result } = reply.result.structuredContent;
    const compact = reply.result.content;
    // Hash every ordered request, text reply and semantic result. Timing, source and
    // ranking are deliberately different across modes and never enter the digest.
    hash.update(JSON.stringify([request, compact, result]));
    toolBytes += Buffer.byteLength(compact[0].text);
    if (request.params.name === 'grep_search') assert(result.matches.length > 0, title);
    if (request.params.name === 'list_dir') assert(result.entries.length > 0, title);
    if (request.params.name !== 'read_file') continue;
    assert.equal(result.content, expected, title + ' file content mismatch');
    assert.equal(result.path, request.params.arguments.path);
    assert.equal(result.byteLength, Buffer.byteLength(expected));
    reads++;
    if (request.id > 0) eligible++;
    readTimes.push(elapsedMs);
    if (source === 'direct_execution') continue;
    assert(request.id > 0 && mode !== 'off');
    if (source === 'swan_completed_hit') completed++;
    else { assert.equal(source, 'swan_inflight_coalesced'); inFlight++; }
    reused += bytes;
    covered += result.byteLength;
  }
  const hits = completed + inFlight;
  assert.equal(stats.failed, 0);
  assert.equal(stats.directExecutions + hits, calls.length);
  assert.equal(stats.attempted, stats.completed);
  assert(stats.attempted >= hits && stats.admittedBytes >= reused && reused >= covered);
  if (stats.predictionHits !== undefined) assert.equal(stats.predictionHits, hits);
  return {
    title, mode, schedule, calls: calls.length, reads, eligible, completed, inFlight, hits,
    attempts: stats.attempted, unused: stats.attempted - hits, admittedBytes: stats.admittedBytes,
    unusedBytes: stats.admittedBytes - reused, partialBytes: reused - covered, toolBytes,
    foregroundMs: sum(results, 'elapsedMs'), readTimes, sha256: hash.digest('hex'),
    ...(stats.adaptive && { admission: stats.adaptive }),
  };
}

function summarize(runs) {
  const summaries = [];
  for (const schedule of schedules) for (const mode of modes) {
    const rows = runs.filter(row => row.mode === mode && row.schedule === schedule);
    const passes = [...new Set(rows.map(row => row.pass))];
    const totals = {};
    for (const field of ['calls', 'reads', 'eligible', 'completed', 'inFlight', 'hits',
      'attempts', 'unused', 'admittedBytes', 'unusedBytes', 'partialBytes', 'toolBytes']) {
      totals[field] = sum(rows, field);
    }
    const row = { schedule, mode, passes: passes.length, traces: rows.length, ...totals };
    if (mode === 'adaptive') {
      row.admission = {};
      for (const key of Object.keys(rows[0].admission)) {
        row.admission[key] = sum(rows.map(r => r.admission), key);
      }
    }
    if (schedule !== 'drained') {
      const passTime = passes.map(pass => sum(rows.filter(r => r.pass === pass), 'foregroundMs'));
      row.medianPassMs = median(passTime);
      row.rangePassMs = [rounded(Math.min(...passTime)), rounded(Math.max(...passTime))];
      row.medianReadMs = median(rows.flatMap(r => r.readTimes));
    }
    summaries.push(row);
  }
  return summaries;
}

async function evaluate() {
  const { createDirectMcp } = await import('../dist/index.js');
  const runs = [];
  const inventory = [];
  const tasks = createHash('sha256');
  for (const repo of repositories) {
    console.error('Replaying', repo.project);
    await withTree(repo, async (root, size) => {
      inventory.push({ ...repo, ...size });
      for (const [order, input] of traces[repo.name].entries()) {
        const plan = await task(root, input);
        let reference;
        for (const schedule of ['drained', 'burst', 'gap10']) {
          const passes = schedule === 'drained' ? 1 : repeats;
          for (let pass = 0; pass < passes; pass++) {
            for (let index = 0; index < modes.length; index++) {
              // Run the untimed off reference first. Counterbalance order on timed passes.
              const mode = modes[schedule === 'drained' ? index : (index + pass + order) % modes.length];
              const row = await replay(createDirectMcp, root, plan, mode, schedule);
              if (!reference) {
                assert.equal(mode, 'off');
                reference = row.sha256;
                tasks.update(repo.name + '/' + row.title + '/' + reference + '\n');
              }
              assert.equal(row.sha256, reference, repo.name + ' ' + row.title + ' differs from off');
              runs.push({ repository: repo.name, pass, ...row });
            }
          }
        }
      }
    });
  }
  const referenceCalls = sum(runs.filter(row => row.schedule === 'drained' && row.mode === 'off'), 'calls');
  const report = {
    environment: { node: process.version, os: process.platform, arch: process.arch,
      predictorSha256: createHash('sha256').update(await fs.readFile(new URL('../dist/mcp/prediction.js', import.meta.url))).digest('hex') },
    measurement: 'MCP handler wall time only. Counts are totals over passes. No model. No timing for drained.',
    checkedCalls: sum(runs, 'calls'), referenceCalls, comparedCalls: sum(runs, 'calls') - referenceCalls,
    checkedReads: sum(runs, 'reads'), referenceSha256: tasks.digest('hex'),
    overall: summarize(runs),
    repositories: inventory.map(repo => ({ ...repo, summary: summarize(runs.filter(r => r.repository === repo.name)) })),
  };
  if (options.details) report.runs = runs.map(row => {
    const { readTimes, foregroundMs, ...result } = row;
    if (row.schedule !== 'drained') result.foregroundMs = rounded(foregroundMs);
    return result;
  });
  console.log(JSON.stringify(report, null, 2));
}

if (options.prepare) {
  await prepare();
} else if (options.inventory) {
  for (const repo of repositories) await withTree(repo, async (_root, size) => console.log(JSON.stringify({ ...repo, ...size })));
} else {
  await evaluate();
}
