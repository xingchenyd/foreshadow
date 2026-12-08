import { spawn, spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  BlastRadiusReceipt,
  CommitConflict,
  CommitShadowResult,
  WorkspaceManifest,
} from '../types.js';
import { PathGuard } from '../utils/path-guard.js';
import {
  computeWorkspaceManifest,
  diffWorkspaceManifests,
  LINKABLE_DEPENDENCY_DIRS,
  ManifestDiffSummary,
} from './merkle-manifest.js';
import {
  classifyCommandStatic,
  finalizeCommandRisk,
  scrubEnvironment,
  shouldAirGapDependencyJunctions,
} from './risk-classifier.js';

export interface ShadowExecOptions {
  command: string;
  cwd?: string;
  timeoutMs?: number;
  /**
   * Keep the shadow snapshot directory alive after completion for `commitShadow` / `previewBlastRadius`.
   * Defaults to `true` unless `timedOut === true` or explicitly set to `false`.
   */
  keepAlive?: boolean;
  maxOutputBytes?: number;
  precomputedBaseManifest?: WorkspaceManifest;
}

export interface CommitShadowOptions {
  allowHighRisk?: boolean;
  strictWorkspaceCheck?: boolean;
}

interface ActiveShadowSession {
  shadowId: string;
  shadowRootAbs: string;
  junctionAbsPaths: string[];
  baseManifest: WorkspaceManifest;
  afterManifest: WorkspaceManifest;
  delta: ManifestDiffSummary;
  receipt: BlastRadiusReceipt;
  disposed: boolean;
}

async function copyFileCoWFast(srcAbs: string, dstAbs: string): Promise<void> {
  try {
    await fs.promises.copyFile(
      srcAbs,
      dstAbs,
      fs.constants.COPYFILE_FICLONE
    );
  } catch {
    await fs.promises.copyFile(srcAbs, dstAbs);
  }
}

async function copyFileCoW(srcAbs: string, dstAbs: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(dstAbs), { recursive: true });
  await copyFileCoWFast(srcAbs, dstAbs);
}

/**
 * Forcefully terminates an entire child process tree on Windows (`taskkill /T /F`)
 * and POSIX (negative process-group `SIGKILL`).
 */
function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      // Ignore if process already exited
    }
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Ignore if already exited
      }
    }
  }
}

/**
 * Safely disposes a shadow temporary directory by unlinking any mounted directory junctions FIRST
 * before recursively deleting the ephemeral root.
 */
async function disposeShadowDirectory(
  shadowRootAbs: string,
  junctionAbsPaths: string[]
): Promise<void> {
  for (const junc of junctionAbsPaths) {
    try {
      await fs.promises.unlink(junc);
    } catch {
      try {
        await fs.promises.rmdir(junc);
      } catch {
        // Already removed
      }
    }
  }

  try {
    await fs.promises.rm(shadowRootAbs, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 40,
    });
  } catch {
    // Ignore final cleanup race
  }
}

/**
 * Hybrid Copy-on-Write (CoW) Ephemeral Shadow Workspace & Blast-Radius Engine.
 */
export class ShadowEngine {
  private readonly pathGuard: PathGuard;
  private readonly onWorkspaceCommitted?: (touchedPaths: string[]) => void;
  private readonly sessions = new Map<string, ActiveShadowSession>();
  private lastHostManifest?: WorkspaceManifest;

  private shadowRunsExecuted = 0;
  private shadowCommitsSucceeded = 0;
  private shadowRollbacks = 0;
  private shadowConflictsPrevented = 0;
  private destructiveCommandsIntercepted = 0;

  constructor(
    pathGuard: PathGuard,
    onWorkspaceCommitted?: (touchedPaths: string[]) => void
  ) {
    this.pathGuard = pathGuard;
    this.onWorkspaceCommitted = onWorkspaceCommitted;
  }

  public getStats(): {
    shadowRunsExecuted: number;
    shadowCommitsSucceeded: number;
    shadowRollbacks: number;
    shadowConflictsPrevented: number;
    destructiveCommandsIntercepted: number;
  } {
    return {
      shadowRunsExecuted: this.shadowRunsExecuted,
      shadowCommitsSucceeded: this.shadowCommitsSucceeded,
      shadowRollbacks: this.shadowRollbacks,
      shadowConflictsPrevented: this.shadowConflictsPrevented,
      destructiveCommandsIntercepted: this.destructiveCommandsIntercepted,
    };
  }

  public getActiveShadowDirectoryPaths(): string[] {
    const active: string[] = [];
    for (const s of this.sessions.values()) {
      if (!s.disposed && fs.existsSync(s.shadowRootAbs)) {
        active.push(s.shadowRootAbs);
      }
    }
    return active;
  }

  public async computeHostManifest(): Promise<WorkspaceManifest> {
    const manifest = await computeWorkspaceManifest(
      this.pathGuard.rootAbs,
      this.lastHostManifest
    );
    this.lastHostManifest = manifest;
    return manifest;
  }

  public async executeInShadow(
    options: ShadowExecOptions
  ): Promise<BlastRadiusReceipt> {
    const resolvedCwd = this.pathGuard.resolve(options.cwd ?? '');
    const timeoutMs = options.timeoutMs ?? 30_000;
    const maxOutputBytes = options.maxOutputBytes ?? 256 * 1024;
    const staticRisk = classifyCommandStatic(options.command);
    const airGapped = shouldAirGapDependencyJunctions(
      options.command,
      staticRisk.tier
    );

    const snapStart = performance.now();
    const shadowId = `shd_${crypto.randomBytes(6).toString('hex')}`;
    const shadowRootAbs = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'foreshadow-shadow-')
    );
    const junctionAbsPaths: string[] = [];
    const linkedReadOnlyDirs: string[] = [];

    let keepAlive = options.keepAlive ?? true;
    let sessionRegistered = false;

    try {
      // 1. Compute pre-execution Merkle manifest (using Git-index-style stat cache) & CoW clone tracked files
      const baseManifest =
        options.precomputedBaseManifest ?? (await this.computeHostManifest());
      const uniqueDirs = new Set<string>();
      for (const relPosix of baseManifest.files.keys()) {
        const dirRel = path.posix.dirname(relPosix);
        if (dirRel !== '.') {
          uniqueDirs.add(path.join(shadowRootAbs, ...dirRel.split('/')));
        }
      }
      await Promise.all(
        [...uniqueDirs].map((dirAbs) =>
          fs.promises.mkdir(dirAbs, { recursive: true })
        )
      );
      await Promise.all(
        [...baseManifest.files.keys()].map(async (relPosix) => {
          const srcAbs = path.join(
            this.pathGuard.rootAbs,
            ...relPosix.split('/')
          );
          const dstAbs = path.join(shadowRootAbs, ...relPosix.split('/'));
          await copyFileCoWFast(srcAbs, dstAbs);
        })
      );

      // Ensure requested CWD subdirectory exists inside shadow workspace
      const shadowCwdAbs =
        resolvedCwd.canonicalRel === ''
          ? shadowRootAbs
          : path.join(shadowRootAbs, ...resolvedCwd.canonicalRel.split('/'));
      await fs.promises.mkdir(shadowCwdAbs, { recursive: true });

      // 2. Mount heavy dependency directories via guarded OS junctions/symlinks when safe
      if (!airGapped) {
        for (const depName of LINKABLE_DEPENDENCY_DIRS) {
          const hostDepAbs = path.join(this.pathGuard.rootAbs, depName);
          const shadowDepAbs = path.join(shadowRootAbs, depName);
          if (fs.existsSync(hostDepAbs) && !fs.existsSync(shadowDepAbs)) {
            try {
              const st = await fs.promises.stat(hostDepAbs);
              if (st.isDirectory()) {
                await fs.promises.symlink(
                  hostDepAbs,
                  shadowDepAbs,
                  process.platform === 'win32' ? 'junction' : 'dir'
                );
                junctionAbsPaths.push(shadowDepAbs);
                linkedReadOnlyDirs.push(depName);
              }
            } catch {
              // Junction creation optional if unavailable
            }
          }
        }
      }

      const snapshotOverheadMs = Number(
        (performance.now() - snapStart).toFixed(2)
      );

      // 3. Scrub secrets from child environment and execute command with timeout process-tree reaper
      const { env: childEnv, scrubbedKeys } = scrubEnvironment(process.env);
      const execResult = await this.runSandboxedProcess(
        options.command,
        shadowCwdAbs,
        childEnv,
        timeoutMs,
        maxOutputBytes
      );

      this.shadowRunsExecuted++;

      // 4. Compute post-execution Merkle manifest & transactional delta
      const afterManifest = fs.existsSync(shadowRootAbs)
        ? await computeWorkspaceManifest(shadowRootAbs)
        : {
            rootMerkleHash: crypto.createHash('sha256').digest('hex'),
            files: new Map(),
            computedAtMs: Date.now(),
          };

      const delta = await diffWorkspaceManifests(
        this.pathGuard.rootAbs,
        baseManifest,
        shadowRootAbs,
        afterManifest
      );

      const finalRisk = finalizeCommandRisk(
        staticRisk,
        delta,
        execResult.timedOut
      );
      if (finalRisk.tier === 'DESTRUCTIVE_HIGH_RISK') {
        this.destructiveCommandsIntercepted++;
      }

      // Timed-out runs must NEVER leave lingering temp directories on disk
      if (execResult.timedOut) {
        keepAlive = false;
      }

      const canAutoCommit =
        !execResult.timedOut &&
        execResult.exitCode === 0 &&
        finalRisk.tier !== 'DESTRUCTIVE_HIGH_RISK';
      const requiresHumanApproval =
        finalRisk.tier === 'DESTRUCTIVE_HIGH_RISK' ||
        delta.deleted.length > 0 ||
        execResult.exitCode !== 0;

      const receipt: BlastRadiusReceipt = {
        shadowId,
        command: options.command,
        filesystemDelta: {
          baseMerkleRoot: baseManifest.rootMerkleHash,
          afterMerkleRoot: afterManifest.rootMerkleHash,
          created: delta.created,
          modified: delta.modified,
          deleted: delta.deleted,
          totalLinesAdded: delta.totalLinesAdded,
          totalLinesRemoved: delta.totalLinesRemoved,
          totalBytesDelta: delta.totalBytesDelta,
          fileDiffs: delta.fileDiffs,
        },
        commandRisk: finalRisk,
        environmentIsolation: {
          shadowRootDir: shadowRootAbs,
          cwd: resolvedCwd.canonicalRel || '.',
          scrubbedEnvKeys: scrubbedKeys,
          linkedReadOnlyDirs,
          airGappedDependencies: airGapped,
        },
        executionTelemetry: {
          exitCode: execResult.exitCode,
          signal: execResult.signal,
          timedOut: execResult.timedOut,
          durationMs: execResult.durationMs,
          snapshotOverheadMs,
          stdout: execResult.stdout,
          stderr: execResult.stderr,
        },
        commitSafety: {
          canAutoCommit,
          requiresHumanApproval,
          status: keepAlive ? 'PENDING' : 'ROLLED_BACK',
        },
      };

      const session: ActiveShadowSession = {
        shadowId,
        shadowRootAbs,
        junctionAbsPaths,
        baseManifest,
        afterManifest,
        delta,
        receipt,
        disposed: !keepAlive,
      };
      this.sessions.set(shadowId, session);
      sessionRegistered = true;

      if (!keepAlive) {
        await disposeShadowDirectory(shadowRootAbs, junctionAbsPaths);
      }

      return receipt;
    } finally {
      if (!sessionRegistered || !keepAlive) {
        await disposeShadowDirectory(shadowRootAbs, junctionAbsPaths);
      }
    }
  }

  public previewBlastRadius(shadowId: string): BlastRadiusReceipt {
    const session = this.sessions.get(shadowId);
    if (!session) {
      throw new Error(`Unknown shadow session "${shadowId}"`);
    }
    return session.receipt;
  }

  /**
   * Two-Phase Conflict-Checked Atomic Promotion (`commitShadow`).
   * Verifies that host files have not been concurrently modified since the snapshot
   * before atomically promoting created, modified, and deleted files.
   */
  public async commitShadow(
    shadowId: string,
    options: CommitShadowOptions = {}
  ): Promise<CommitShadowResult> {
    const session = this.sessions.get(shadowId);
    if (!session) {
      throw new Error(`Unknown shadow session "${shadowId}"`);
    }
    if (session.disposed) {
      throw new Error(
        `Shadow session "${shadowId}" has already been ${session.receipt.commitSafety.status}`
      );
    }
    if (
      session.receipt.commandRisk.tier === 'DESTRUCTIVE_HIGH_RISK' &&
      !options.allowHighRisk
    ) {
      throw new Error(
        `Refusing to commit DESTRUCTIVE_HIGH_RISK shadow "${shadowId}" without explicit allowHighRisk=true override`
      );
    }

    // Phase 1: Optimistic Concurrency Control (MVCC SHA-256 verification against live host workspace)
    const conflicts: CommitConflict[] = [];
    const pathsToVerify = new Set<string>([
      ...session.delta.modified,
      ...session.delta.deleted,
      ...(options.strictWorkspaceCheck
        ? [...session.baseManifest.files.keys()]
        : []),
    ]);

    for (const relPosix of pathsToVerify) {
      const baseEntry = session.baseManifest.files.get(relPosix);
      if (!baseEntry) continue;
      const hostAbs = this.pathGuard.resolve(relPosix).absPath;
      if (!fs.existsSync(hostAbs)) {
        conflicts.push({
          path: relPosix,
          reason: 'HOST_DELETED_SINCE_SNAPSHOT',
          expectedSha256: baseEntry.sha256,
        });
        continue;
      }
      const liveBuf = await fs.promises.readFile(hostAbs);
      const liveSha = crypto.createHash('sha256').update(liveBuf).digest('hex');
      if (liveSha !== baseEntry.sha256) {
        conflicts.push({
          path: relPosix,
          reason: 'HOST_MODIFIED_SINCE_SNAPSHOT',
          expectedSha256: baseEntry.sha256,
          actualSha256: liveSha,
        });
      }
    }

    for (const createdRel of session.delta.created) {
      const hostAbs = this.pathGuard.resolve(createdRel).absPath;
      if (fs.existsSync(hostAbs)) {
        const liveBuf = await fs.promises.readFile(hostAbs);
        const liveSha = crypto.createHash('sha256').update(liveBuf).digest('hex');
        const shadowAfterSha = session.afterManifest.files.get(createdRel)?.sha256;
        if (liveSha !== shadowAfterSha) {
          conflicts.push({
            path: createdRel,
            reason: 'HOST_FILE_CREATED_CONCURRENTLY',
            actualSha256: liveSha,
          });
        }
      }
    }

    if (conflicts.length > 0) {
      this.shadowConflictsPrevented++;
      session.receipt.commitSafety.status = 'CONFLICT_ABORTED';
      return {
        shadowId,
        committed: false,
        promotedCreated: [],
        promotedModified: [],
        promotedDeleted: [],
        newGeneration: -1,
        conflicts,
      };
    }

    // Phase 2: Journaled Atomic Promotion
    const backupJournal = new Map<string, Buffer | null>();
    const touchedPaths = [
      ...session.delta.created,
      ...session.delta.modified,
      ...session.delta.deleted,
    ];

    try {
      for (const relPosix of session.delta.created) {
        backupJournal.set(relPosix, null);
      }
      for (const relPosix of [
        ...session.delta.modified,
        ...session.delta.deleted,
      ]) {
        const hostAbs = this.pathGuard.resolve(relPosix).absPath;
        backupJournal.set(relPosix, await fs.promises.readFile(hostAbs));
      }

      // Apply creations & modifications via atomic sibling temp-file rename
      for (const relPosix of [
        ...session.delta.created,
        ...session.delta.modified,
      ]) {
        const shadowFileAbs = path.join(
          session.shadowRootAbs,
          ...relPosix.split('/')
        );
        const hostFileAbs = this.pathGuard.resolve(relPosix).absPath;
        await fs.promises.mkdir(path.dirname(hostFileAbs), { recursive: true });
        const tmpHostAbs = `${hostFileAbs}.foreshadow-tmp-${process.pid}-${Date.now()}`;
        await copyFileCoW(shadowFileAbs, tmpHostAbs);
        await fs.promises.rename(tmpHostAbs, hostFileAbs);
      }

      // Apply deletions
      for (const relPosix of session.delta.deleted) {
        const hostFileAbs = this.pathGuard.resolve(relPosix).absPath;
        if (fs.existsSync(hostFileAbs)) {
          await fs.promises.unlink(hostFileAbs);
        }
      }
    } catch (err) {
      // Rollback partial host writes from in-memory journal
      for (const [relPosix, prevBytes] of backupJournal.entries()) {
        const hostFileAbs = this.pathGuard.resolve(relPosix).absPath;
        try {
          if (prevBytes === null) {
            if (fs.existsSync(hostFileAbs)) await fs.promises.unlink(hostFileAbs);
          } else {
            await fs.promises.mkdir(path.dirname(hostFileAbs), { recursive: true });
            await fs.promises.writeFile(hostFileAbs, prevBytes);
          }
        } catch {
          // Best-effort journal restore
        }
      }
      throw err;
    }

    session.disposed = true;
    session.receipt.commitSafety.status = 'COMMITTED';
    this.shadowCommitsSucceeded++;
    await disposeShadowDirectory(session.shadowRootAbs, session.junctionAbsPaths);

    if (this.onWorkspaceCommitted) {
      this.onWorkspaceCommitted(touchedPaths);
    }

    return {
      shadowId,
      committed: true,
      promotedCreated: [...session.delta.created],
      promotedModified: [...session.delta.modified],
      promotedDeleted: [...session.delta.deleted],
      newGeneration: 0, // Filled by runtime wrapper with exact lattice generation
      conflicts: [],
    };
  }

  public async rollbackShadow(
    shadowId: string
  ): Promise<{ shadowId: string; rolledBack: boolean }> {
    const session = this.sessions.get(shadowId);
    if (!session) {
      throw new Error(`Unknown shadow session "${shadowId}"`);
    }
    if (!session.disposed) {
      session.disposed = true;
      await disposeShadowDirectory(
        session.shadowRootAbs,
        session.junctionAbsPaths
      );
    }
    session.receipt.commitSafety.status = 'ROLLED_BACK';
    this.shadowRollbacks++;
    return { shadowId, rolledBack: true };
  }

  public async disposeAll(): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const session of this.sessions.values()) {
      if (!session.disposed) {
        session.disposed = true;
        tasks.push(
          disposeShadowDirectory(
            session.shadowRootAbs,
            session.junctionAbsPaths
          )
        );
      }
    }
    await Promise.all(tasks);
  }

  private runSandboxedProcess(
    command: string,
    cwdAbs: string,
    env: NodeJS.ProcessEnv,
    timeoutMs: number,
    maxOutputBytes: number
  ): Promise<{
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    timedOut: boolean;
    durationMs: number;
    stdout: string;
    stderr: string;
  }> {
    return new Promise((resolve) => {
      const startMs = performance.now();
      const isWin = process.platform === 'win32';
      const shellCmd = isWin ? process.env.ComSpec || 'cmd.exe' : '/bin/sh';
      const shellArgs = isWin ? ['/d', '/s', '/c', command] : ['-c', command];

      const child = spawn(shellCmd, shellArgs, {
        cwd: cwdAbs,
        env,
        detached: !isWin,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let stdoutLen = 0;
      let stderrLen = 0;
      let timedOut = false;
      let settled = false;

      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdoutLen < maxOutputBytes) {
          const slice = chunk.subarray(0, maxOutputBytes - stdoutLen);
          stdoutChunks.push(slice);
          stdoutLen += slice.length;
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrLen < maxOutputBytes) {
          const slice = chunk.subarray(0, maxOutputBytes - stderrLen);
          stderrChunks.push(slice);
          stderrLen += slice.length;
        }
      });

      const finish = (
        exitCode: number | null,
        signal: NodeJS.Signals | null
      ): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          exitCode,
          signal,
          timedOut,
          durationMs: Number((performance.now() - startMs).toFixed(2)),
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
        });
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child.pid);
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
        // Guarantee settlement even if orphan pipe handle lingers briefly on Windows
        setTimeout(() => finish(null, 'SIGKILL'), 120).unref();
      }, timeoutMs);

      child.on('error', (err) => {
        stderrChunks.push(Buffer.from(String(err.message), 'utf8'));
        finish(1, null);
      });

      child.on('close', (code, signal) => {
        finish(code, signal);
      });
    });
  }
}
