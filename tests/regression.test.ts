import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
  ForeshadowRuntime,
  PathContainmentError,
  PathGuard,
  ReasoningStreamParser,
  SwanContainmentLattice,
} from '../src/index.js';

async function withTempWorkspace(
  fn: (dir: string) => Promise<void>
): Promise<void> {
  const dir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'foreshadow-reg-')
  );
  try {
    await fn(dir);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

describe('Adversarial Systems Regression Suite (9 Hardened Edge Cases)', () => {
  it('1. Split <think> / </think> tag fragmentation across 1-3 byte & mid-UTF8 boundaries', () => {
    // Exact prompt fragmentation sequence
    const parserA = new ReasoningStreamParser('inline');
    const chunksA = ['<th', 'ink>', 'check app.ts', '</thi', 'nk>'];
    const outA = chunksA
      .flatMap((c) => parserA.feedInlineChunk(c))
      .map((e) => e.delta)
      .join('');
    assert.equal(outA, 'check app.ts');

    // Extreme 1-byte Buffer split across interior `<`, `</`, multi-byte UTF-8, and trailing non-think text
    const fullSseStream = Buffer.from(
      'data: {"choices":[{"delta":{"content":"Preface <th"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":"ink>if (a < b && c </ 2) check `jwt.ts` 反重力</thi"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":"nk>Visible answer outside think"}}]}\n\n',
      'utf8'
    );

    const parserB = new ReasoningStreamParser('auto');
    let reconstructed = '';
    for (let i = 0; i < fullSseStream.length; i += 2) {
      const slice = fullSseStream.subarray(
        i,
        Math.min(i + 2, fullSseStream.length)
      );
      for (const ev of parserB.feed(slice)) {
        reconstructed += ev.delta;
      }
    }
    for (const ev of parserB.flush()) {
      reconstructed += ev.delta;
    }

    assert.equal(
      reconstructed,
      'if (a < b && c </ 2) check `jwt.ts` 反重力'
    );
  });

  it('2. Write-after-prefetch AND mid-flight write cache invalidation (gen=1 -> gen=2)', async () => {
    await withTempWorkspace(async (ws) => {
      const gen1Text = Array.from(
        { length: 20 },
        (_, i) => `GEN1_LINE_${i + 1}`
      ).join('\n');
      const gen2Text = Array.from(
        { length: 20 },
        (_, i) => `GEN2_UPDATED_${i + 1}`
      ).join('\n');

      await fs.promises.writeFile(path.join(ws, 'foo.ts'), gen1Text, 'utf8');
      await fs.promises.writeFile(path.join(ws, 'pending.ts'), gen2Text, 'utf8');

      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      let pendingReads = 0;
      const runtime = new ForeshadowRuntime({
        workspaceRoot: ws,
        latticeHooks: {
          onUnderlyingExecution: async (kind, file) => {
            if (kind === 'read_file' && file === 'pending.ts') {
              pendingReads++;
              await gate;
            }
          },
        },
      });

      try {
        // Case 2A: Completed gen=1 wide prefetch invalidated by writeFile -> gen=2
        await runtime.lattice.prefetchWideRead('foo.ts');
        assert.equal(runtime.lattice.getGeneration(), 1);

        const writeRes = await runtime.writeFile('foo.ts', gen2Text);
        assert.equal(writeRes.newGeneration, 2);

        const narrowAfterWrite = await runtime.readFile('foo.ts', 1, 10);
        assert.equal(narrowAfterWrite.generation, 2);
        assert.ok(!narrowAfterWrite.result.content.includes('GEN1_LINE_'));
        assert.match(narrowAfterWrite.result.content, /GEN2_UPDATED_1/);
        assert.match(narrowAfterWrite.result.content, /GEN2_UPDATED_10/);

        // Case 2B needs a cold file: 2A's narrow read now covers all of foo.ts.
        // Gate the actual execution so the write always precedes its completion.
        const midFlightWide = runtime.lattice.prefetchWideRead('pending.ts');
        const coalescedNarrowPromise = runtime.readFile('pending.ts', 1, 18);
        assert.equal(pendingReads, 1);
        const gen3Text = Array.from(
          { length: 20 },
          (_, i) => `GEN3_FRESH_${i + 1}`
        ).join('\n');
        await runtime.writeFile('pending.ts', gen3Text);
        release();

        const [, narrowAfterMidFlightWrite] = await Promise.all([
          midFlightWide,
          coalescedNarrowPromise,
        ]);

        assert.equal(narrowAfterMidFlightWrite.generation, 3);
        assert.equal(pendingReads, 2);
        assert.match(narrowAfterMidFlightWrite.result.content, /GEN3_FRESH_1/);
        assert.ok(
          !narrowAfterMidFlightWrite.result.content.includes('GEN2_UPDATED_')
        );
      } finally {
        release();
        await runtime.close();
      }
    });
  });

  it('3. In-flight coalescing under concurrent narrow requests (executions === 1)', async () => {
    await withTempWorkspace(async (ws) => {
      const lines = Array.from(
        { length: 50 },
        (_, i) => `export const ITEM_${i + 1} = ${i + 1};`
      ).join('\n');
      await fs.promises.writeFile(path.join(ws, 'shared.ts'), lines, 'utf8');

      let executions = 0;
      const lattice = new SwanContainmentLattice(new PathGuard(ws), {
        onUnderlyingExecution: async (kind) => {
          if (kind === 'read_file') {
            executions++;
            await new Promise((r) => setTimeout(r, 110));
          }
        },
      });

      const wideTask = lattice.prefetchWideRead('shared.ts');
      await new Promise((r) => setTimeout(r, 30));

      // Two distinct narrow line slices arrive concurrently while wide read is mid-flight
      const [narrowA, narrowB] = await Promise.all([
        lattice.resolveReadFile({
          kind: 'read_file',
          path: 'shared.ts',
          startLine: 1,
          endLine: 10,
        }),
        lattice.resolveReadFile({
          kind: 'read_file',
          path: 'shared.ts',
          startLine: 21,
          endLine: 30,
        }),
      ]);
      await wideTask;

      assert.equal(executions, 1);
      assert.equal(narrowA.source, 'swan_inflight_coalesced');
      assert.equal(narrowB.source, 'swan_inflight_coalesced');
      assert.match(narrowA.result.content, /ITEM_1 = 1;/);
      assert.match(narrowB.result.content, /ITEM_21 = 21;/);
    });
  });

  it('4. Path traversal containment escape (../../, backslashes, null bytes) rejected everywhere', async () => {
    await withTempWorkspace(async (ws) => {
      const runtime = new ForeshadowRuntime({ workspaceRoot: ws });
      try {
        const maliciousPaths = [
          '../../etc/passwd',
          '..\\..\\Windows\\win.ini',
          'src/../../../outside.txt',
          'valid_name\0hidden.ts',
        ];

        for (const badPath of maliciousPaths) {
          await assert.rejects(
            () => runtime.readFile(badPath, 1, 5),
            (err: unknown) => err instanceof PathContainmentError
          );
          await assert.rejects(
            () => runtime.listDir(badPath, 1),
            (err: unknown) => err instanceof PathContainmentError
          );
          await assert.rejects(
            () => runtime.grepSearch({ pattern: 'root', path: badPath }),
            (err: unknown) => err instanceof PathContainmentError
          );
          await assert.rejects(
            () => runtime.writeFile(badPath, 'evil'),
            (err: unknown) => err instanceof PathContainmentError
          );
          await assert.rejects(
            () => runtime.shadowExec({ command: 'echo hi', cwd: badPath }),
            (err: unknown) => err instanceof PathContainmentError
          );
        }
      } finally {
        await runtime.close();
      }
    });
  });

  it('5. Windows CRLF vs LF & backslash/forward-slash canonical cache normalization', async () => {
    await withTempWorkspace(async (ws) => {
      await fs.promises.mkdir(path.join(ws, 'src', 'auth'), {
        recursive: true,
      });
      const crlfBody = [
        'line1_alpha',
        'line2_beta',
        'line3_gamma',
        'line4_delta',
        'line5_epsilon',
      ].join('\r\n') + '\r\n';

      await fs.promises.writeFile(
        path.join(ws, 'src', 'auth', 'jwt.ts'),
        crlfBody,
        'utf8'
      );

      let readExecutions = 0;
      const lattice = new SwanContainmentLattice(new PathGuard(ws), {
        onUnderlyingExecution: (kind) => {
          if (kind === 'read_file') readExecutions++;
        },
      });

      // Prefetch using Windows backslash path
      await lattice.prefetchWideRead('src\\auth\\jwt.ts');
      assert.equal(readExecutions, 1);

      // Query using POSIX forward-slash path -> MUST hit same canonical cache entry!
      const forwardHit = await lattice.resolveReadFile({
        kind: 'read_file',
        path: 'src/auth/jwt.ts',
        startLine: 2,
        endLine: 4,
      });
      assert.equal(forwardHit.source, 'swan_completed_hit');
      assert.equal(readExecutions, 1);
      assert.equal(forwardHit.result.path, 'src/auth/jwt.ts');
      assert.equal(forwardHit.result.lineEnding, 'CRLF');
      assert.equal(
        forwardHit.result.content,
        'line2_beta\r\nline3_gamma\r\nline4_delta\r\n'
      );
      assert.equal(forwardHit.result.totalLines, 5);
    });
  });

  it('6. Optimistic concurrency conflict on commitShadow() prevents clobbering concurrent human edit', async () => {
    await withTempWorkspace(async (ws) => {
      const fileAbs = path.join(ws, 'a.ts');
      await fs.promises.writeFile(
        fileAbs,
        'export const VALUE = "initial";\n',
        'utf8'
      );

      const runtime = new ForeshadowRuntime({ workspaceRoot: ws });
      try {
        // Agent snapshots workspace and modifies `a.ts` inside isolated shadow
        const shd = await runtime.shadowExec({
          command:
            'node -e "require(\'fs\').writeFileSync(\'a.ts\', \'export const VALUE = \\"agent_edit\\";\\n\')"',
          keepAlive: true,
        });
        assert.deepEqual(shd.result.filesystemDelta.modified, ['a.ts']);

        // BEFORE commitShadow(), a human edits `a.ts` on the live host!
        const humanContent = 'export const VALUE = "human_urgent_hotfix";\n';
        await fs.promises.writeFile(fileAbs, humanContent, 'utf8');

        // commitShadow() MUST detect SHA-256 conflict and refuse to overwrite human's edit
        const commitRes = await runtime.commitShadow(shd.result.shadowId);
        assert.equal(commitRes.committed, false);
        assert.equal(commitRes.conflicts.length, 1);
        assert.equal(commitRes.conflicts[0].path, 'a.ts');
        assert.equal(
          commitRes.conflicts[0].reason,
          'HOST_MODIFIED_SINCE_SNAPSHOT'
        );

        // Verify human's edit on host is 100% intact!
        const hostActual = await fs.promises.readFile(fileAbs, 'utf8');
        assert.equal(hostActual, humanContent);

        await runtime.rollbackShadow(shd.result.shadowId);
      } finally {
        await runtime.close();
      }
    });
  });

  it('7. Subprocess timeout kills hung process tree and leaves zero leaked temp shadow directories', async () => {
    await withTempWorkspace(async (ws) => {
      await fs.promises.writeFile(path.join(ws, 'app.js'), '// ok\n', 'utf8');

      const runtime = new ForeshadowRuntime({ workspaceRoot: ws });
      try {
        const hungEnv = await runtime.shadowExec({
          command: 'node -e "setInterval(()=>{},1000)"',
          timeoutMs: 350,
          keepAlive: true,
        });

        const receipt = hungEnv.result;
        assert.equal(receipt.executionTelemetry.timedOut, true);
        assert.equal(receipt.commitSafety.canAutoCommit, false);
        assert.equal(receipt.commitSafety.status, 'ROLLED_BACK');

        // Temp shadow directory must be cleaned up immediately on timeout!
        assert.equal(
          fs.existsSync(receipt.environmentIsolation.shadowRootDir),
          false,
          `Leaked shadow temp dir: ${receipt.environmentIsolation.shadowRootDir}`
        );
        assert.equal(
          runtime.shadow.getActiveShadowDirectoryPaths().length,
          0
        );
      } finally {
        await runtime.close();
      }
    });
  });

  it('8. Racy-Git same-millisecond equal-byte-length external disk overwrite is detected via SHA-256', async () => {
    await withTempWorkspace(async (ws) => {
      const fileAbs = path.join(ws, 'racy.ts');
      await fs.promises.writeFile(fileAbs, 'export const X = 1;', 'utf8'); // 19 bytes

      const lattice = new SwanContainmentLattice(new PathGuard(ws));
      await lattice.prefetchWideRead('racy.ts');

      // Immediate external write with identical 19-byte size
      fs.writeFileSync(fileAbs, 'export const X = 2;', 'utf8');

      const readRes = await lattice.resolveReadFile({
        kind: 'read_file',
        path: 'racy.ts',
        startLine: 1,
        endLine: 1,
      });
      assert.equal(readRes.result.content, 'export const X = 2;');
    });
  });

  it('9. Host node_modules dependency directory survives destructive rm -rf shadow execution unscathed', async () => {
    await withTempWorkspace(async (ws) => {
      const hostPkgFile = path.join(
        ws,
        'node_modules',
        'critical-dep',
        'index.js'
      );
      await fs.promises.mkdir(path.dirname(hostPkgFile), { recursive: true });
      await fs.promises.writeFile(
        hostPkgFile,
        'module.exports = { alive: true };\n',
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(ws, 'index.js'),
        'console.log("app");\n',
        'utf8'
      );

      const runtime = new ForeshadowRuntime({ workspaceRoot: ws });
      try {
        // Destructive recursive wipe triggers automatic air-gapped dependency isolation
        const shd = await runtime.shadowExec({
          command:
            'node -e "require(\'fs\').rmSync(\'.\', { recursive: true, force: true })"',
          keepAlive: true,
        });
        assert.equal(
          shd.result.environmentIsolation.airGappedDependencies,
          true
        );
        await runtime.rollbackShadow(shd.result.shadowId);

        assert.equal(fs.existsSync(hostPkgFile), true);
        assert.match(
          await fs.promises.readFile(hostPkgFile, 'utf8'),
          /alive: true/
        );
      } finally {
        await runtime.close();
      }
    });
  });
});
