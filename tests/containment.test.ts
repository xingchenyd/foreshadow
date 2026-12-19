import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';
import {
  executeDirectGrepSearch,
  executeDirectListDir,
  executeReadMaterial,
  PathGuard,
  projectReadFile,
  SwanContainmentLattice,
} from '../src/index.js';

async function withTempWorkspace(
  fn: (dir: string) => Promise<void>
): Promise<void> {
  const dir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'foreshadow-contain-')
  );
  try {
    await fn(dir);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

describe('Pillar 2: SWAN Containment Lattice, Lossless Projections & In-Flight Coalescer', () => {
  it('matches existing targets asynchronously and refuses to speculate through aliases or missing parents', async () => {
    await withTempWorkspace(async dir => {
      const workspace = path.join(dir, 'project');
      const inner = path.join(workspace, 'lib');
      await fs.promises.mkdir(inner, { recursive: true });
      await fs.promises.writeFile(path.join(inner, 'run.ts'), 'source');
      const guard = new PathGuard(workspace);
      const absent = 'missing/dir/file.ts';
      assert.equal(guard.resolve(absent).canonicalRel, absent);
      await assert.rejects(guard.resolveExistingUnaliased(absent), { code: 'ENOENT' });
      const target = 'lib/run.ts';
      assert.deepEqual(await guard.resolveExistingUnaliased('lib\\run.ts'), guard.resolve(target));
      await fs.promises.symlink(inner, path.join(workspace, 'mirror'), 'junction');
      assert.equal(guard.resolve('mirror/run.ts').canonicalRel, 'mirror/run.ts');
      for (const file of ['mirror/run.ts', '../x.ts', 'bad\0.ts']) {
        await assert.rejects(guard.resolveExistingUnaliased(file), { code: 'ERR_PATH_CONTAINMENT' });
      }
    });
  });

  it('direct line indexes match ordinary decoding, preserve every boundary and respect retention limits', async () => {
    await withTempWorkspace(async ws => {
      const file = path.join(ws, 'text.py');
      const wide = {kind:'read_file' as const,absPath:file,canonicalPath:'text.py',startLine:1,endLine:Infinity};
      for (const text of ['', '\n', '\r', '\r\n', '\n\n\n', '🐈\r\nβ\r\n', 'a\n二\r\n\nZ',
        '\ufeff🚀x\rstandalone\r', '\r\r\n\r', Buffer.from([0x0a,0x80,0xff,13,10,97])]) {
        await fs.promises.writeFile(file,text);
        const ref = await executeReadMaterial(wide);
        for (const limit of [undefined,Buffer.byteLength(text)]) {
          const indexed = await executeReadMaterial(wide,limit,'indexed');
          assert('offsets' in indexed);
          assert.equal(indexed.offsets.length,ref.totalLines+1);
          assert.equal(indexed.sha256,ref.sha256);
          for(let i=1;i<=ref.totalLines+1;i++) for (const endLine of [i,i+1,Infinity]) {
            const request = {...wide,startLine:i,endLine};
            assert.deepEqual(projectReadFile(indexed,request),projectReadFile(ref,request));
          }
        }
      }
      const first = {...wide,endLine:1};
      for(const [text,allow] of [['\n'.repeat(16384),true],['\n'.repeat(16384)+'z',false],
        ['a'.repeat(512*1024),true],['a'.repeat(512*1024+1),false]] as const) {
        await fs.promises.writeFile(file,text);
        const material=await executeReadMaterial(first,undefined,'indexed');
        assert.equal('offsets' in material,allow);
        assert.equal(material.endLine,allow?Infinity:1);
        assert.deepEqual(projectReadFile(material,first),projectReadFile(await executeReadMaterial(first),first));
        const partial = await executeReadMaterial(first,Buffer.byteLength(text),'indexed');
        assert.equal(partial.endLine,1);
      }
    });
  });

  it('reuses disjoint small-file windows, even after an empty range, without expanding replies', async () => {
    await withTempWorkspace(async ws => {
      const file = path.join(ws, 'example.ts');
      const text = 'alpha\r\n第二行\n\nlast';
      await fs.promises.writeFile(file, text);
      const cache = new SwanContainmentLattice(new PathGuard(ws));
      for (const [startLine, endLine] of [[7, 9], [2, 2], [4, 4], [1, 3], [1, Infinity]]) {
        const op = { kind: 'read_file' as const, path: 'example.ts', startLine, endLine };
        const actual = await cache.resolveReadFile(op);
        const direct = { ...op, absPath: file, canonicalPath: op.path };
        const material = await executeReadMaterial(direct);
        assert.equal(material.startLine, startLine);
        assert.deepEqual(actual.result, projectReadFile(material, direct));
      }
      assert.equal(cache.getMetrics().directExecutions, 1);
      assert.equal(cache.getMetrics().swanCompletedHits, 4);
      await fs.promises.writeFile(file, text.replace('last', 'next'));
      const row = { kind: 'read_file' as const, path: 'example.ts', startLine: 4, endLine: 4 };
      const modified = await cache.resolveReadFile(row);
      assert.equal(modified.source, 'direct_execution');
      assert.equal(modified.result.content, 'next');
      cache.invalidateOnMutation([row.path]);
      assert.equal((await cache.resolveReadFile(row)).source, 'direct_execution');
    });
  });

  it('bounds retained windows by bytes and lines and never widens speculative slices', async () => {
    await withTempWorkspace(async ws => {
      const cases: [string, boolean, boolean][] = [
        ['a\n' + 'x'.repeat(65534), false, true],
        ['a\n' + 'x'.repeat(65535), false, false],
        ['a\n'.repeat(2048), false, true],
        ['a\n'.repeat(2049), false, false],
        ['a\nb\n', true, false],
      ];
      for (const [contents, speculative, hit] of cases) {
        await fs.promises.writeFile(path.join(ws, 'lines.ts'), contents);
        const cache = new SwanContainmentLattice(new PathGuard(ws));
        const op = { kind: 'read_file' as const, path: 'lines.ts', startLine: 1, endLine: 1 };
        const first = await cache.resolveReadFile(op, speculative);
        assert.equal(first.result.content, 'a\n');
        const second = await cache.resolveReadFile({ ...op, startLine: 2, endLine: 2 });
        assert.equal(second.source, hit ? 'swan_completed_hit' : 'direct_execution');
      }
    });
  });

  it('proves byte-for-byte equivalence of read_file narrow projections vs direct uncached execution', async () => {
    await withTempWorkspace(async (ws) => {
      const lfLines = Array.from(
        { length: 60 },
        (_, i) => `Line ${i + 1}: const alpha_${i + 1} = "λ-${i + 1}";`
      ).join('\n') + '\n';
      const crlfLines = Array.from(
        { length: 40 },
        (_, i) => `WinLine ${i + 1}: export const beta_${i + 1} = ${i};`
      ).join('\r\n'); // Intentionally no trailing CRLF on final line

      await fs.promises.writeFile(path.join(ws, 'lf.ts'), lfLines, 'utf8');
      await fs.promises.writeFile(path.join(ws, 'crlf.ts'), crlfLines, 'utf8');
      await fs.promises.writeFile(path.join(ws, 'empty.ts'), '', 'utf8');

      const guard = new PathGuard(ws);
      const lattice = new SwanContainmentLattice(guard);

      await lattice.prefetchWideRead('lf.ts');
      await lattice.prefetchWideRead('crlf.ts');
      await lattice.prefetchWideRead('empty.ts');

      const slicesToVerify: Array<[string, number, number]> = [
        ['lf.ts', 1, 1],
        ['lf.ts', 1, 15],
        ['lf.ts', 18, 42],
        ['lf.ts', 55, 999],
        ['crlf.ts', 1, 10],
        ['crlf.ts', 11, 39],
        ['crlf.ts', 35, 40],
        ['empty.ts', 1, 10],
      ];

      for (const [file, startLine, endLine] of slicesToVerify) {
        const projected = await lattice.resolveReadFile({
          kind: 'read_file',
          path: file,
          startLine,
          endLine,
        });
        assert.equal(projected.source, 'swan_completed_hit');

        const directMat = await executeReadMaterial({
          kind: 'read_file',
          canonicalPath: file,
          absPath: path.join(ws, file),
          startLine,
          endLine,
        });
        const directRes = projectReadFile(directMat, {
          canonicalPath: file,
          startLine,
          endLine,
        });

        assert.deepEqual(projected.result, directRes);
      }
    });
  });

  it('proves byte-for-byte equivalence of list_dir subtree & depth projections', async () => {
    await withTempWorkspace(async (ws) => {
      await fs.promises.mkdir(path.join(ws, 'src', 'auth', 'providers'), {
        recursive: true,
      });
      await fs.promises.mkdir(path.join(ws, 'src', 'db'), { recursive: true });
      await fs.promises.writeFile(path.join(ws, 'package.json'), '{}', 'utf8');
      await fs.promises.writeFile(path.join(ws, 'src', 'index.ts'), 'export {};\n', 'utf8');
      await fs.promises.writeFile(path.join(ws, 'src', 'auth', 'jwt.ts'), 'export const x = 1;\n', 'utf8');
      await fs.promises.writeFile(
        path.join(ws, 'src', 'auth', 'providers', 'oauth.ts'),
        'export const oauth = true;\n',
        'utf8'
      );
      await fs.promises.writeFile(path.join(ws, 'src', 'db', 'pool.ts'), 'export const pool = 1;\n', 'utf8');

      const guard = new PathGuard(ws);
      const lattice = new SwanContainmentLattice(guard);

      // Wide root directory tree prefetch
      await lattice.prefetchWideListDir('', 8);

      const queries: Array<[string, number]> = [
        ['', 1],
        ['src', 1],
        ['src', 2],
        ['src/auth', 2],
      ];

      for (const [subDir, maxDepth] of queries) {
        const projected = await lattice.resolveListDir({
          kind: 'list_dir',
          path: subDir,
          maxDepth,
        });
        assert.equal(projected.source, 'swan_completed_hit');

        const resolved = guard.resolve(subDir);
        const direct = await executeDirectListDir({
          kind: 'list_dir',
          canonicalDir: resolved.canonicalRel,
          absDir: resolved.absPath,
          maxDepth,
        });

        assert.deepEqual(projected.result, direct);
      }
    });
  });

  it('proves byte-for-byte equivalence of grep_search projections and refuses truncated wide greps', async () => {
    await withTempWorkspace(async (ws) => {
      await fs.promises.mkdir(path.join(ws, 'src', 'auth'), { recursive: true });
      await fs.promises.mkdir(path.join(ws, 'src', 'notes'), { recursive: true });

      await fs.promises.writeFile(
        path.join(ws, 'src', 'auth', 'jwt.ts'),
        [
          'export function verifySignature(token: string) {',
          '  return verifyInternal(token);',
          '}',
          'function verifyInternal(t: string) { return t.length > 2; }',
          'export const VERIFY_VERSION = 2;',
        ].join('\n'),
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(ws, 'src', 'auth', 'readme.md'),
        'Documentation for verifySignature helper.\n',
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(ws, 'src', 'notes', 'todo.ts'),
        '// TODO: verifySignature audit\n',
        'utf8'
      );

      const guard = new PathGuard(ws);
      const lattice = new SwanContainmentLattice(guard);

      // Wide untruncated case-insensitive grep on stem "verify"
      await lattice.prefetchWideGrep('verify', '', 5000);

      const narrowReq = {
        kind: 'grep_search' as const,
        pattern: 'verifySignature',
        path: 'src/auth',
        caseSensitive: true,
        includeGlob: '*.ts',
        maxResults: 5,
      };

      const projected = await lattice.resolveGrepSearch(narrowReq);
      assert.equal(projected.source, 'swan_completed_hit');

      const direct = await executeDirectGrepSearch(
        {
          kind: 'grep_search',
          canonicalDir: 'src/auth',
          absDir: path.join(ws, 'src', 'auth'),
          pattern: 'verifySignature',
          isRegex: false,
          caseSensitive: true,
          includeGlob: '*.ts',
          maxResults: 5,
        },
        guard
      );

      assert.deepEqual(projected.result, direct);

      // Verify soundness guard: a truncated wide grep (maxResults=1) MUST NOT subsume a narrow grep
      const latticeTrunc = new SwanContainmentLattice(guard);
      await latticeTrunc.prefetchWideGrep('verify', '', 1);
      const fallback = await latticeTrunc.resolveGrepSearch(narrowReq);
      assert.equal(fallback.source, 'direct_execution');
      assert.deepEqual(fallback.result, direct);
    });
  });

  it('evicts stale entries on external out-of-band disk edits via stat/SHA-256 freshness check', async () => {
    await withTempWorkspace(async (ws) => {
      const target = path.join(ws, 'config.ts');
      await fs.promises.writeFile(target, 'export const PORT = 3000;\n', 'utf8');

      const lattice = new SwanContainmentLattice(new PathGuard(ws));
      await lattice.prefetchWideRead('config.ts');

      const hit1 = await lattice.resolveReadFile({
        kind: 'read_file',
        path: 'config.ts',
        startLine: 1,
        endLine: 1,
      });
      assert.equal(hit1.source, 'swan_completed_hit');
      assert.match(hit1.result.content, /3000/);

      // External editor modifies file directly on disk WITHOUT calling runtime.writeFile
      await fs.promises.writeFile(target, 'export const PORT = 9090;\n', 'utf8');

      const afterExternalEdit = await lattice.resolveReadFile({
        kind: 'read_file',
        path: 'config.ts',
        startLine: 1,
        endLine: 1,
      });
      assert.equal(afterExternalEdit.source, 'direct_execution');
      assert.match(afterExternalEdit.result.content, /9090/);
    });
  });

  it('coalesces narrow requests onto an in-flight wide read Promise without duplicate IO', async () => {
    await withTempWorkspace(async (ws) => {
      const content = Array.from({ length: 30 }, (_, i) => `line-${i + 1}`).join('\n');
      await fs.promises.writeFile(path.join(ws, 'slow.ts'), content, 'utf8');

      let diskReads = 0;
      const lattice = new SwanContainmentLattice(new PathGuard(ws), {
        onUnderlyingExecution: async (kind) => {
          if (kind === 'read_file') {
            diskReads++;
            await new Promise((r) => setTimeout(r, 120));
          }
        },
      });

      // Start wide prefetch at t=0 (will take ~120ms)
      const widePromise = lattice.prefetchWideRead('slow.ts');
      await new Promise((r) => setTimeout(r, 55));

      // Arrive mid-flight at t=55ms with a narrow slice [5, 10]
      const tNarrow = performance.now();
      const narrowEnv = await lattice.resolveReadFile({
        kind: 'read_file',
        path: 'slow.ts',
        startLine: 5,
        endLine: 10,
      });
      const narrowWait = performance.now() - tNarrow;
      await widePromise;

      assert.equal(narrowEnv.source, 'swan_inflight_coalesced');
      assert.equal(diskReads, 1);
      assert.ok(
        narrowWait < 105,
        `Expected coalesced wait < 105ms, got ${narrowWait.toFixed(1)}ms`
      );
      assert.equal(narrowEnv.result.startLine, 5);
      assert.equal(narrowEnv.result.endLine, 10);
    });
  });
});
