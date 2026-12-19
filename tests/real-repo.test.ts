import assert from 'node:assert/strict';
import { promises as disk } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { it } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { ForeshadowRuntime, PathGuard, SwanContainmentLattice } from '../src/index.js';

async function withFixture(check: (runtime: ForeshadowRuntime) => Promise<void>) {
  const parent = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, 'foreshadow-real-test-'));
  const file = 'node_modules/react/index.js';
  try {
    await fs.mkdir(path.join(root, 'node_modules/react'), { recursive: true });
    await fs.writeFile(path.join(root, file), 'export const React = "react";\n');
    await fs.writeFile(path.join(root, 'runtime.ts'), 'export const runtime = true;\n');
    const runtime = new ForeshadowRuntime({ workspaceRoot: root });
    try {
      await check(runtime);
    } finally {
      await runtime.close();
    }
  } finally {
    assert.equal(path.dirname(await fs.realpath(root)), parent);
    await fs.rm(root, { recursive: true, force: true });
  }
}

it('does not project a root listing into a dependency it did not traverse', async () => {
  await withFixture(async runtime => {
    await runtime.lattice.prefetchWideListDir('', 8);
    const first = await runtime.listDir('node_modules/react', 1);
    assert.equal(first.source, 'direct_execution');
    assert.deepEqual(first.result.entries.map(entry => entry.name), ['index.js']);
    assert.equal((await runtime.listDir('node_modules/react', 1)).source, 'swan_completed_hit');
  });
});

it('does not coalesce a dependency grep with an in-flight root scan that skips it', async () => {
  await withFixture(async runtime => {
    const wide = runtime.lattice.prefetchWideGrep('react');
    const narrow = await runtime.grepSearch({ pattern: 'React', path: 'node_modules/react' });
    await wide;
    assert.equal(narrow.source, 'direct_execution');
    assert.equal(narrow.result.totalMatches, 1);
    assert.equal((await runtime.grepSearch({ pattern: 'React', path: 'node_modules/react' })).source,
      'swan_completed_hit');
  });
});

it('grounds absolute workspace paths and line hints but rejects absolute outsiders', async () => {
  await withFixture(async ({ workspaceRoot, trie }) => {
    const absolute = path.join(workspaceRoot, 'runtime.ts').replace(/^[A-Z]:/, drive => drive.toLowerCase());
    const [match] = trie.resolveToken(absolute + ':19:2');
    assert.equal(match?.canonicalPath, 'runtime.ts');
    assert.equal(match.lineHint, 19);
    assert.deepEqual(trie.resolveToken(path.join(path.dirname(workspaceRoot), 'runtime.ts')), []);
  });
});

const needle = { kind: 'grep_search', path: 'sub', pattern: 'needle' } as const;
const listing = { kind: 'list_dir', path: 'sub', maxDepth: 1 } as const;

async function withScans(check: (guard: PathGuard, file: string) => Promise<void>) {
  await withFixture(async ({ workspaceRoot }) => {
    const file = path.join(workspaceRoot, 'sub', 'a.txt');
    await fs.mkdir(path.dirname(file));
    await fs.writeFile(file, 'a NEEDLE\r\nneedle 2\n');
    await check(new PathGuard(workspaceRoot), file);
  });
}

it('returns byte-identical subdirectory grep before a 300ms root scan and keeps the wide cache', async () => {
  await withScans(async guard => {
    let executions = 0;
    const lattice = new SwanContainmentLattice(guard, {
      onUnderlyingExecution: async () => { if (++executions === 1) await wait(300); },
    });
    const direct = await new SwanContainmentLattice(guard).resolveGrepSearch(needle);
    const wide = lattice.prefetchWideGrep('needle');
    const start = performance.now();
    const result = await lattice.resolveGrepSearch(needle);
    const elapsed = performance.now() - start;
    await wide;
    assert.equal(JSON.stringify(result.result), JSON.stringify(direct.result));
    assert(elapsed < 100, 'narrow grep took ' + elapsed + 'ms');
    assert.equal(result.source, 'direct_execution');
    assert.equal((await lattice.resolveGrepSearch({ ...needle, path: '' })).source, 'swan_completed_hit');
    assert.equal(executions, 2);
  });
});

it('reads only the first 1 KiB of a 2 MiB binary, closes it, and preserves text order and columns', async t => {
  await withScans(async (guard, file) => {
    const binary = path.join(path.dirname(file), 'b.bin');
    const bytes = Buffer.alloc(2 * 1024 * 1024, 65);
    bytes[1023] = 0;
    bytes.write('needle', 1024);
    await fs.writeFile(binary, bytes);
    await fs.writeFile(path.join(path.dirname(file), 'c.txt'), 'other\n针 needle');
    const open = disk.open;
    const readPath = t.mock.method(disk, 'readFile');
    const probes: number[] = [];
    let fullReads = 0;
    let closes = 0;
    t.mock.method(disk, 'open', async (...args: Parameters<typeof open>) => {
      const handle = await open(...args);
      if (args[0] === binary) {
        const read = handle.read.bind(handle);
        const close = handle.close.bind(handle);
        t.mock.method(handle, 'read', async (buf: Buffer, off: number, len: number, pos: number) => {
          const result = await read(buf, off, len, pos);
          probes.push(result.bytesRead);
          return result;
        });
        t.mock.method(handle, 'readFile', () => { fullReads++; throw Error('binary full read'); });
        t.mock.method(handle, 'close', () => { closes++; return close(); });
      }
      return handle;
    });
    const { result } = await new SwanContainmentLattice(guard).resolveGrepSearch(needle);
    assert.deepEqual(result.matches, [
      { file: 'sub/a.txt', lineNumber: 1, column: 3, lineText: 'a NEEDLE' },
      { file: 'sub/a.txt', lineNumber: 2, column: 1, lineText: 'needle 2' },
      { file: 'sub/c.txt', lineNumber: 2, column: 3, lineText: '针 needle' },
    ]);
    assert(!readPath.mock.calls.some(call => call.arguments[0] === binary));
    assert.deepEqual(probes, [1024]);
    assert.equal(fullReads, 0);
    assert.equal(closes, 1);
  });
});

it('hedges strict subdirectory listings while same-directory requests still share one scan', async () => {
  await withScans(async guard => {
    const calls: string[] = [];
    const lattice = new SwanContainmentLattice(guard, {
      onUnderlyingExecution: async (_, dir) => { calls.push(dir); if (!dir) await wait(150); },
    });
    const wide = lattice.prefetchWideListDir('', 8);
    const [first, second] = await Promise.all([lattice.resolveListDir(listing), lattice.resolveListDir(listing)]);
    await wide;
    assert.deepEqual(calls, ['', 'sub']);
    assert.equal(first.source, 'direct_execution');
    assert.equal(second.source, 'swan_inflight_coalesced');
    assert.deepEqual(first.result, second.result);
  });
});

it('lets a valid wide result win but rejects a truncated projection and a failed wide scan', async () => {
  await withScans(async guard => {
    for (const mode of ['valid', 'truncated', 'failed']) {
      let calls = 0;
      const lattice = new SwanContainmentLattice(guard, {
        onUnderlyingExecution: async () => {
          if (++calls === 1) {
            if (mode === 'failed') throw Error('wide scan failed');
          } else await wait(80);
        },
      });
      const wide = lattice.prefetchWideGrep('needle', '', mode === 'truncated' ? 1 : 5000);
      const finished = mode === 'failed' ? assert.rejects(wide, /wide scan failed/) : wide;
      const result = await lattice.resolveGrepSearch(needle);
      await finished;
      assert.equal(calls, 2);
      assert.equal(result.source, mode === 'valid' ? 'swan_inflight_coalesced' : 'direct_execution');
      assert.equal(result.result.totalMatches, 2);
    }
  });
});

it('retries invalidated list snapshots instead of publishing pre-write sizes under the new generation', async t => {
  await withScans(async (guard, file) => {
    const lattice = new SwanContainmentLattice(guard);
    const stat = disk.stat;
    let mutated = false;
    t.mock.method(disk, 'stat', async (target: string) => {
      const old = await stat(target);
      if (target === file && !mutated) {
        mutated = true;
        await fs.writeFile(file, 'new');
        lattice.invalidateOnMutation(['sub/a.txt']);
      }
      return old;
    });
    const result = await lattice.resolveListDir(listing);
    assert.equal(result.generation, 2);
    assert.equal(result.result.entries[0].size, 3);
    assert.equal((await lattice.resolveListDir(listing)).source, 'swan_completed_hit');
  });
});

it('shares one fresh pass for independent literals, preserves global limits and detaches after completion', async t => {
  await withScans(async (guard, file) => {
    const dir = path.dirname(file);
    const files = Array.from({length: 42}, (_, i) => 'sample-' + i + '.txt');
    await Promise.all(files.map((name, i) => fs.writeFile(path.join(dir, name),
      ('🔷 BLUE\r\n中文 甲 blue\nThree\r!\r\nBlue ' + i + '\n').repeat(i % 11 + 1))));
    const lattice = new SwanContainmentLattice(guard);
    lattice.disableCompletedScanCache();
    const tasks = [
      {...needle, pattern: 'blue', maxResults: 5},
      {...needle, pattern: '甲', maxResults: 17},
      {...needle, pattern: 'Three', caseSensitive: true, maxResults: 1000},
      {...needle, pattern: 'orange'},
    ];
    const expected = [];
    for (const q of tasks) expected.push((await lattice.resolveGrepSearch(q)).result);
    const open = disk.open.bind(disk);
    const reads = t.mock.method(disk, 'open', async (...args: Parameters<typeof open>) => {
      if (args[0] === file || args[0] === path.join(dir, files[0])) await wait(5);
      return open(...args);
    });
    const results = await Promise.all(tasks.map(q => lattice.resolveGrepSearch(q)));
    assert.equal(reads.mock.callCount(), files.length + 1);
    assert.deepEqual(results.map(r => r.result), expected);
    assert.equal(results[0].result.matches.length, 5);
    assert.equal(results[0].result.matches[0].column, 4);
    assert.equal(results[0].result.totalMatches, 3 * files.reduce((n, _, i) => n + i % 11 + 1, 0));
    assert.equal(results[2].result.matches[0].lineText, 'Three\r!');
    assert.equal(results[3].result.matches.length, 0);
    await fs.writeFile(file, 'orange\n');
    const edited = await lattice.resolveGrepSearch(tasks[3]);
    assert.equal(edited.result.matches[0].file, 'sub/a.txt');
  });
});

it('separates patterns by glob, directories and scan generation, isolating a failed regex', async () => {
  await withScans(async guard => {
    const lattice = new SwanContainmentLattice(guard);
    lattice.disableCompletedScanCache();
    const rows = await Promise.allSettled([
      lattice.resolveGrepSearch({...needle, pattern:'[', isRegex:true}),
      lattice.resolveGrepSearch({...needle, includeGlob:'*.ts'}),
      lattice.resolveGrepSearch({...needle, pattern:'a NEEDLE', path:'sub/a.txt'}),
      lattice.resolveGrepSearch({...needle, pattern:'ee', caseSensitive:true, includeGlob:'*.txt'}),
    ]);
    assert.equal(rows[0].status,'rejected');
    assert.deepEqual(rows.slice(1).map(r=>r.status==='fulfilled'?r.value.result.totalMatches:-1),[0,1,1]);
    const generation = lattice.getGeneration();
    const before = lattice.resolveGrepSearch(needle);
    lattice.invalidateOnMutation(['sub/a.txt']);
    const after = lattice.resolveGrepSearch({...needle, pattern:'2'});
    assert((await before).generation > generation);
    assert((await after).generation > generation);
  });
});

it('bounds directory and file work across siblings and preserves depth, truncation and scan order', async t => {
  await withScans(async (guard, file) => {
    const root = path.dirname(file);
    const names = Array.from({ length: 25 }, (_, i) => 'part' + String(i).padStart(2, '0'));
    for (const name of names) {
      await fs.mkdir(path.join(root, name, 'inner'), { recursive: true });
      await fs.writeFile(path.join(root, name, 'inner', 'match.txt'), name + ' needle\n');
    }
    const readdir = disk.readdir.bind(disk);
    let reading = 0, peakRead = 0;
    t.mock.method(disk, 'readdir', async (...args: Parameters<typeof readdir>) => {
      peakRead = Math.max(peakRead, ++reading);
      try {
        if (String(args[0]).endsWith('part00')) await wait(10);
        return await readdir(...args);
      } finally { reading--; }
    });
    const stat = disk.stat.bind(disk);
    let pending = 0, peakStat = 0;
    t.mock.method(disk, 'stat', async (...args: Parameters<typeof stat>) => {
      peakStat = Math.max(peakStat, ++pending);
      try { return await stat(...args); } finally { pending--; }
    });
    const lattice = new SwanContainmentLattice(guard);
    lattice.disableCompletedScanCache();
    const shallow = await lattice.resolveListDir({ ...listing, maxDepth: 2 });
    assert.equal(shallow.result.entries.length, 1 + 2 * names.length);
    assert.equal(shallow.result.entries.at(-1)?.relativePath, 'part24/inner');
    const deep = await lattice.resolveListDir({ ...listing, maxDepth: 3 });
    assert.deepEqual(deep.result.entries.filter(d => d.depth === 3), names.map(name => ({
      name: 'match.txt', type: 'file', size: 14, relativePath: name + '/inner/match.txt', depth: 3,
    })));
    const grep = await lattice.resolveGrepSearch({ ...needle, maxResults: 8 });
    assert.equal(grep.result.totalMatches, 27);
    assert.equal(grep.result.isTruncated, true);
    assert.deepEqual(grep.result.matches.map(m => m.file),
      ['sub/a.txt', 'sub/a.txt', ...names.slice(0, 6).map(n => 'sub/' + n + '/inner/match.txt')]);
    assert(peakRead > 1 && peakRead <= 8);
    assert(peakStat > 1 && peakStat <= 16);
  });
});
