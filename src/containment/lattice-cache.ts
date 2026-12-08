import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import {
  BlastRadiusReceipt,
  GrepSearchRequest,
  GrepSearchResult,
  ListDirRequest,
  ListDirResult,
  ReadFileRequest,
  ReadFileResult,
  ResolvedToolEnvelope,
  VerifyCmdRequest,
} from '../types.js';
import { PathGuard } from '../utils/path-guard.js';
import {
  executeDirectGrepSearch,
  executeDirectListDir,
  executeReadMaterial,
  NormalizedGrepOp,
  NormalizedListDirOp,
  NormalizedReadOp,
  projectGrepSearch,
  projectListDir,
  projectReadFile,
  subsumesGrep,
  subsumesListDir,
  subsumesRead,
  WideReadMaterial,
} from './projections.js';

interface CachedReadEntry {
  generation: number;
  op: NormalizedReadOp;
  material: WideReadMaterial;
  executionDurationMs: number;
}

interface CachedListEntry {
  generation: number;
  op: NormalizedListDirOp;
  result: ListDirResult;
  executionDurationMs: number;
}

interface CachedGrepEntry {
  generation: number;
  op: NormalizedGrepOp;
  result: GrepSearchResult;
  executionDurationMs: number;
}

interface CachedVerifyEntry {
  generation: number;
  command: string;
  canonicalCwd: string;
  workspaceManifestHash: string;
  receipt: BlastRadiusReceipt;
  executionDurationMs: number;
}

interface InFlightTask<TOp, TData> {
  id: number;
  generationAtStart: number;
  op: TOp;
  invalidated: boolean;
  startedAtMs: number;
  executionDurationMs: number;
  promise: Promise<TData>;
}

export interface LatticeHooks {
  /** Optional hook invoked right before underlying disk execution (used by unit tests to count & pace IO) */
  onUnderlyingExecution?: (kind: 'read_file' | 'list_dir' | 'grep_search' | 'verify_cmd', detail: string) => Promise<void> | void;
}

/**
 * Formal SWAN ("Speculate Wide, Answer Narrow") Containment Lattice & In-Flight Coalescer.
 * Guarantees:
 * 1. Zero stale cache reads via monotonic `workspaceGeneration` + `(mtimeMs, size, sha256)` disk freshness check.
 * 2. Mid-flight Promise coalescing when narrow request `N` arrives while wide `W` (`W ⊇ N`) is executing.
 * 3. Lossless byte-for-byte identical narrow projections `project(W, N)`.
 */
export class SwanContainmentLattice {
  private readonly pathGuard: PathGuard;
  private readonly hooks: LatticeHooks;

  private workspaceGeneration = 1;
  private nextTaskId = 1;

  private readCache: CachedReadEntry[] = [];
  private listCache: CachedListEntry[] = [];
  private grepCache: CachedGrepEntry[] = [];
  private verifyCache: CachedVerifyEntry[] = [];

  private inFlightReads = new Map<number, InFlightTask<NormalizedReadOp, WideReadMaterial>>();
  private inFlightLists = new Map<number, InFlightTask<NormalizedListDirOp, ListDirResult>>();
  private inFlightGreps = new Map<number, InFlightTask<NormalizedGrepOp, GrepSearchResult>>();
  private inFlightVerifies = new Map<
    number,
    InFlightTask<{ command: string; canonicalCwd: string; workspaceManifestHash: string }, BlastRadiusReceipt>
  >();

  private completedHits = 0;
  private coalescedHits = 0;
  private directExecutions = 0;
  private totalSavedMs = 0;

  constructor(pathGuard: PathGuard, hooks: LatticeHooks = {}) {
    this.pathGuard = pathGuard;
    this.hooks = hooks;
  }

  public getGeneration(): number {
    return this.workspaceGeneration;
  }

  public getMetrics(): {
    workspaceGeneration: number;
    swanCompletedHits: number;
    swanInFlightCoalescedHits: number;
    directExecutions: number;
    estimatedLatencySavedMs: number;
  } {
    return {
      workspaceGeneration: this.workspaceGeneration,
      swanCompletedHits: this.completedHits,
      swanInFlightCoalescedHits: this.coalescedHits,
      directExecutions: this.directExecutions,
      estimatedLatencySavedMs: Number(this.totalSavedMs.toFixed(2)),
    };
  }

  /**
   * Atomically advances `workspaceGeneration`, evicts affected completed cache entries,
   * and marks overlapping in-flight operations as invalidated so pre-write bytes can never commit.
   */
  public invalidateOnMutation(affectedInputPaths?: string[]): number {
    this.workspaceGeneration += 1;

    if (!affectedInputPaths || affectedInputPaths.length === 0) {
      this.readCache = [];
      this.listCache = [];
      this.grepCache = [];
      this.verifyCache = [];
      for (const t of this.inFlightReads.values()) t.invalidated = true;
      for (const t of this.inFlightLists.values()) t.invalidated = true;
      for (const t of this.inFlightGreps.values()) t.invalidated = true;
      for (const t of this.inFlightVerifies.values()) t.invalidated = true;
      return this.workspaceGeneration;
    }

    const canonicalSet = new Set<string>();
    for (const p of affectedInputPaths) {
      try {
        canonicalSet.add(this.pathGuard.resolve(p).canonicalRel);
      } catch {
        // Ignore invalid paths
      }
    }

    this.readCache = this.readCache.filter(
      (entry) => !canonicalSet.has(entry.op.canonicalPath)
    );
    for (const task of this.inFlightReads.values()) {
      if (canonicalSet.has(task.op.canonicalPath)) {
        task.invalidated = true;
      }
    }

    // Any file write/create/delete can alter grep matches, directory listings (file sizes/entries), and verify_cmd hashes
    this.listCache = [];
    this.grepCache = [];
    this.verifyCache = [];
    for (const t of this.inFlightLists.values()) t.invalidated = true;
    for (const t of this.inFlightGreps.values()) t.invalidated = true;
    for (const t of this.inFlightVerifies.values()) t.invalidated = true;

    return this.workspaceGeneration;
  }

  /**
   * Prefetches a wide full-file buffer (`1..Infinity`) into the SWAN containment lattice.
   */
  public async prefetchWideRead(inputPath: string): Promise<void> {
    await this.resolveReadFile(
      {
        kind: 'read_file',
        path: inputPath,
        startLine: 1,
        endLine: Number.POSITIVE_INFINITY,
      },
      true
    );
  }

  public async prefetchWideListDir(inputDir: string = '', maxDepth: number = 8): Promise<void> {
    await this.resolveListDir(
      {
        kind: 'list_dir',
        path: inputDir,
        maxDepth,
      },
      true
    );
  }

  public async prefetchWideGrep(
    pattern: string,
    inputDir: string = '',
    maxResults: number = 5000
  ): Promise<void> {
    await this.resolveGrepSearch(
      {
        kind: 'grep_search',
        pattern,
        path: inputDir,
        isRegex: false,
        caseSensitive: false,
        maxResults,
      },
      true
    );
  }

  public async resolveReadFile(
    req: ReadFileRequest,
    isSpeculativePrefetch: boolean = false
  ): Promise<ResolvedToolEnvelope<ReadFileResult>> {
    const t0 = performance.now();
    const resolvedPath = this.pathGuard.resolve(req.path);
    const normStart =
      req.startLine !== undefined ? Math.max(1, Math.floor(req.startLine)) : 1;
    const normOp: NormalizedReadOp = {
      kind: 'read_file',
      canonicalPath: resolvedPath.canonicalRel,
      absPath: resolvedPath.absPath,
      startLine: normStart,
      endLine:
        req.endLine !== undefined && Number.isFinite(req.endLine)
          ? Math.max(normStart, Math.floor(req.endLine))
          : Number.POSITIVE_INFINITY,
    };

    // 1. Check completed SWAN lattice entries (W ⊇ N) + disk freshness verification
    for (let i = this.readCache.length - 1; i >= 0; i--) {
      const entry = this.readCache[i];
      if (!subsumesRead(entry.op, normOp)) continue;

      const fresh = await this.verifyReadMaterialFreshness(entry.material);
      if (!fresh) {
        this.readCache.splice(i, 1);
        continue;
      }

      const projected = projectReadFile(entry.material, normOp);
      const waitMs = performance.now() - t0;
      const saved = Math.max(0, entry.executionDurationMs - waitMs);
      if (!isSpeculativePrefetch) {
        this.completedHits++;
        this.totalSavedMs += saved;
      }
      return {
        result: projected,
        source: 'swan_completed_hit',
        waitMs,
        savedMsEstimate: saved,
        generation: this.workspaceGeneration,
      };
    }

    // 2. Check In-Flight tasks (W ⊇ N) and coalesce onto running Promise!
    for (const task of this.inFlightReads.values()) {
      if (!task.invalidated && subsumesRead(task.op, normOp)) {
        const material = await task.promise;
        if (!task.invalidated) {
          const projected = projectReadFile(material, normOp);
          const waitMs = performance.now() - t0;
          const saved = Math.max(0, task.executionDurationMs - waitMs);
          if (!isSpeculativePrefetch) {
            this.coalescedHits++;
            this.totalSavedMs += saved;
          }
          return {
            result: projected,
            source: 'swan_inflight_coalesced',
            waitMs,
            savedMsEstimate: saved,
            generation: this.workspaceGeneration,
          };
        }
        // Task was invalidated mid-flight by a concurrent write_file: re-resolve at new generation!
        return this.resolveReadFile(req, isSpeculativePrefetch);
      }
    }

    // 3. Execute underlying read (registering in-flight so concurrent requests coalesce onto this one!)
    const taskId = this.nextTaskId++;
    const genAtStart = this.workspaceGeneration;
    const taskRecord: InFlightTask<NormalizedReadOp, WideReadMaterial> = {
      id: taskId,
      generationAtStart: genAtStart,
      op: normOp,
      invalidated: false,
      startedAtMs: t0,
      executionDurationMs: 0,
      promise: Promise.resolve(null as unknown as WideReadMaterial),
    };

    const execPromise = (async (): Promise<WideReadMaterial> => {
      const execStart = performance.now();
      if (this.hooks.onUnderlyingExecution) {
        await this.hooks.onUnderlyingExecution('read_file', normOp.canonicalPath);
      }
      const mat = await executeReadMaterial(normOp);
      taskRecord.executionDurationMs = performance.now() - execStart;
      return mat;
    })();

    taskRecord.promise = execPromise;
    this.inFlightReads.set(taskId, taskRecord);

    try {
      const material = await execPromise;
      if (!taskRecord.invalidated) {
        this.readCache.push({
          generation: this.workspaceGeneration,
          op: normOp,
          material,
          executionDurationMs: taskRecord.executionDurationMs,
        });
        if (this.readCache.length > 256) {
          this.readCache.shift();
        }
      }
      if (!isSpeculativePrefetch) {
        this.directExecutions++;
      }
      const projected = projectReadFile(material, normOp);
      return {
        result: projected,
        source: 'direct_execution',
        waitMs: performance.now() - t0,
        savedMsEstimate: 0,
        generation: this.workspaceGeneration,
      };
    } finally {
      this.inFlightReads.delete(taskId);
    }
  }

  public async resolveListDir(
    req: ListDirRequest,
    isSpeculativePrefetch: boolean = false
  ): Promise<ResolvedToolEnvelope<ListDirResult>> {
    const t0 = performance.now();
    const resolvedDir = this.pathGuard.resolve(req.path ?? '');
    const normOp: NormalizedListDirOp = {
      kind: 'list_dir',
      canonicalDir: resolvedDir.canonicalRel,
      absDir: resolvedDir.absPath,
      maxDepth: req.maxDepth !== undefined ? Math.max(1, Math.floor(req.maxDepth)) : 2,
    };

    // 1. Check completed wide list_dir cache
    for (let i = this.listCache.length - 1; i >= 0; i--) {
      const entry = this.listCache[i];
      if (
        entry.generation === this.workspaceGeneration &&
        subsumesListDir(entry.op, entry.result, normOp)
      ) {
        const projected = projectListDir(entry.op, entry.result, normOp);
        const waitMs = performance.now() - t0;
        const saved = Math.max(0, entry.executionDurationMs - waitMs);
        if (!isSpeculativePrefetch) {
          this.completedHits++;
          this.totalSavedMs += saved;
        }
        return {
          result: projected,
          source: 'swan_completed_hit',
          waitMs,
          savedMsEstimate: saved,
          generation: this.workspaceGeneration,
        };
      }
    }

    // 2. Check In-Flight wide list_dir tasks
    for (const task of this.inFlightLists.values()) {
      if (task.invalidated) continue;
      const candidateFakeResult: ListDirResult = {
        path: task.op.canonicalDir,
        maxDepth: task.op.maxDepth,
        entries: [],
        isTruncated: false,
      };
      if (subsumesListDir(task.op, candidateFakeResult, normOp)) {
        const wideResult = await task.promise;
        if (!task.invalidated && subsumesListDir(task.op, wideResult, normOp)) {
          const projected = projectListDir(task.op, wideResult, normOp);
          const waitMs = performance.now() - t0;
          const saved = Math.max(0, task.executionDurationMs - waitMs);
          if (!isSpeculativePrefetch) {
            this.coalescedHits++;
            this.totalSavedMs += saved;
          }
          return {
            result: projected,
            source: 'swan_inflight_coalesced',
            waitMs,
            savedMsEstimate: saved,
            generation: this.workspaceGeneration,
          };
        }
      }
    }

    // 3. Direct execution
    const taskId = this.nextTaskId++;
    const taskRecord: InFlightTask<NormalizedListDirOp, ListDirResult> = {
      id: taskId,
      generationAtStart: this.workspaceGeneration,
      op: normOp,
      invalidated: false,
      startedAtMs: t0,
      executionDurationMs: 0,
      promise: Promise.resolve(null as unknown as ListDirResult),
    };

    const execPromise = (async (): Promise<ListDirResult> => {
      const execStart = performance.now();
      if (this.hooks.onUnderlyingExecution) {
        await this.hooks.onUnderlyingExecution('list_dir', normOp.canonicalDir);
      }
      const res = await executeDirectListDir(normOp);
      taskRecord.executionDurationMs = performance.now() - execStart;
      return res;
    })();

    taskRecord.promise = execPromise;
    this.inFlightLists.set(taskId, taskRecord);

    try {
      const res = await execPromise;
      if (!taskRecord.invalidated) {
        this.listCache.push({
          generation: this.workspaceGeneration,
          op: normOp,
          result: res,
          executionDurationMs: taskRecord.executionDurationMs,
        });
        if (this.listCache.length > 64) this.listCache.shift();
      }
      if (!isSpeculativePrefetch) {
        this.directExecutions++;
      }
      return {
        result: res,
        source: 'direct_execution',
        waitMs: performance.now() - t0,
        savedMsEstimate: 0,
        generation: this.workspaceGeneration,
      };
    } finally {
      this.inFlightLists.delete(taskId);
    }
  }

  public async resolveGrepSearch(
    req: GrepSearchRequest,
    isSpeculativePrefetch: boolean = false
  ): Promise<ResolvedToolEnvelope<GrepSearchResult>> {
    const t0 = performance.now();
    const resolvedDir = this.pathGuard.resolve(req.path ?? '');
    const normOp: NormalizedGrepOp = {
      kind: 'grep_search',
      canonicalDir: resolvedDir.canonicalRel,
      absDir: resolvedDir.absPath,
      pattern: req.pattern,
      isRegex: req.isRegex ?? false,
      caseSensitive: req.caseSensitive ?? false,
      includeGlob: req.includeGlob,
      maxResults: req.maxResults !== undefined ? Math.max(1, Math.floor(req.maxResults)) : 100,
    };

    // 1. Completed wide grep containment check
    for (let i = this.grepCache.length - 1; i >= 0; i--) {
      const entry = this.grepCache[i];
      if (
        entry.generation === this.workspaceGeneration &&
        subsumesGrep(entry.op, entry.result, normOp)
      ) {
        const projected = projectGrepSearch(entry.result, normOp);
        const waitMs = performance.now() - t0;
        const saved = Math.max(0, entry.executionDurationMs - waitMs);
        if (!isSpeculativePrefetch) {
          this.completedHits++;
          this.totalSavedMs += saved;
        }
        return {
          result: projected,
          source: 'swan_completed_hit',
          waitMs,
          savedMsEstimate: saved,
          generation: this.workspaceGeneration,
        };
      }
    }

    // 2. In-flight wide grep coalescing check
    for (const task of this.inFlightGreps.values()) {
      if (task.invalidated) continue;
      const optimisticUntruncated: GrepSearchResult = {
        pattern: task.op.pattern,
        path: task.op.canonicalDir,
        isRegex: task.op.isRegex,
        caseSensitive: task.op.caseSensitive,
        includeGlob: task.op.includeGlob,
        matches: [],
        totalMatches: 0,
        isTruncated: false,
      };
      if (subsumesGrep(task.op, optimisticUntruncated, normOp)) {
        const wideResult = await task.promise;
        if (!task.invalidated && subsumesGrep(task.op, wideResult, normOp)) {
          const projected = projectGrepSearch(wideResult, normOp);
          const waitMs = performance.now() - t0;
          const saved = Math.max(0, task.executionDurationMs - waitMs);
          if (!isSpeculativePrefetch) {
            this.coalescedHits++;
            this.totalSavedMs += saved;
          }
          return {
            result: projected,
            source: 'swan_inflight_coalesced',
            waitMs,
            savedMsEstimate: saved,
            generation: this.workspaceGeneration,
          };
        }
      }
    }

    // 3. Direct grep execution
    const taskId = this.nextTaskId++;
    const taskRecord: InFlightTask<NormalizedGrepOp, GrepSearchResult> = {
      id: taskId,
      generationAtStart: this.workspaceGeneration,
      op: normOp,
      invalidated: false,
      startedAtMs: t0,
      executionDurationMs: 0,
      promise: Promise.resolve(null as unknown as GrepSearchResult),
    };

    const execPromise = (async (): Promise<GrepSearchResult> => {
      const execStart = performance.now();
      if (this.hooks.onUnderlyingExecution) {
        await this.hooks.onUnderlyingExecution('grep_search', normOp.pattern);
      }
      const res = await executeDirectGrepSearch(normOp, this.pathGuard);
      taskRecord.executionDurationMs = performance.now() - execStart;
      return res;
    })();

    taskRecord.promise = execPromise;
    this.inFlightGreps.set(taskId, taskRecord);

    try {
      const res = await execPromise;
      if (!taskRecord.invalidated) {
        this.grepCache.push({
          generation: this.workspaceGeneration,
          op: normOp,
          result: res,
          executionDurationMs: taskRecord.executionDurationMs,
        });
        if (this.grepCache.length > 64) this.grepCache.shift();
      }
      if (!isSpeculativePrefetch) {
        this.directExecutions++;
      }
      return {
        result: res,
        source: 'direct_execution',
        waitMs: performance.now() - t0,
        savedMsEstimate: 0,
        generation: this.workspaceGeneration,
      };
    } finally {
      this.inFlightGreps.delete(taskId);
    }
  }

  /**
   * Resolves or coalesces a manifest-pinned pure/safe shadow verification command (`verify_cmd`).
   */
  public async resolveVerifyCmd(
    req: VerifyCmdRequest,
    executor: () => Promise<BlastRadiusReceipt>,
    isSpeculativePrefetch: boolean = false
  ): Promise<ResolvedToolEnvelope<BlastRadiusReceipt>> {
    const t0 = performance.now();
    const canonicalCwd = this.pathGuard.resolve(req.cwd ?? '').canonicalRel;
    const normCmd = req.command.trim();

    for (let i = this.verifyCache.length - 1; i >= 0; i--) {
      const entry = this.verifyCache[i];
      if (
        entry.generation === this.workspaceGeneration &&
        entry.command === normCmd &&
        entry.canonicalCwd === canonicalCwd &&
        entry.workspaceManifestHash === req.workspaceManifestHash
      ) {
        const waitMs = performance.now() - t0;
        const saved = Math.max(0, entry.executionDurationMs - waitMs);
        if (!isSpeculativePrefetch) {
          this.completedHits++;
          this.totalSavedMs += saved;
        }
        return {
          result: entry.receipt,
          source: 'swan_completed_hit',
          waitMs,
          savedMsEstimate: saved,
          generation: this.workspaceGeneration,
        };
      }
    }

    for (const task of this.inFlightVerifies.values()) {
      if (
        !task.invalidated &&
        task.op.command === normCmd &&
        task.op.canonicalCwd === canonicalCwd &&
        task.op.workspaceManifestHash === req.workspaceManifestHash
      ) {
        const receipt = await task.promise;
        if (!task.invalidated) {
          const waitMs = performance.now() - t0;
          const saved = Math.max(0, task.executionDurationMs - waitMs);
          if (!isSpeculativePrefetch) {
            this.coalescedHits++;
            this.totalSavedMs += saved;
          }
          return {
            result: receipt,
            source: 'swan_inflight_coalesced',
            waitMs,
            savedMsEstimate: saved,
            generation: this.workspaceGeneration,
          };
        }
      }
    }

    const taskId = this.nextTaskId++;
    const taskRecord: InFlightTask<
      { command: string; canonicalCwd: string; workspaceManifestHash: string },
      BlastRadiusReceipt
    > = {
      id: taskId,
      generationAtStart: this.workspaceGeneration,
      op: {
        command: normCmd,
        canonicalCwd,
        workspaceManifestHash: req.workspaceManifestHash,
      },
      invalidated: false,
      startedAtMs: t0,
      executionDurationMs: 0,
      promise: Promise.resolve(null as unknown as BlastRadiusReceipt),
    };

    const execPromise = (async (): Promise<BlastRadiusReceipt> => {
      const execStart = performance.now();
      if (this.hooks.onUnderlyingExecution) {
        await this.hooks.onUnderlyingExecution('verify_cmd', normCmd);
      }
      const receipt = await executor();
      taskRecord.executionDurationMs = performance.now() - execStart;
      return receipt;
    })();

    taskRecord.promise = execPromise;
    this.inFlightVerifies.set(taskId, taskRecord);

    try {
      const receipt = await execPromise;
      const noMutations =
        receipt.filesystemDelta.created.length === 0 &&
        receipt.filesystemDelta.modified.length === 0 &&
        receipt.filesystemDelta.deleted.length === 0;

      if (!taskRecord.invalidated && noMutations) {
        this.verifyCache.push({
          generation: this.workspaceGeneration,
          command: normCmd,
          canonicalCwd,
          workspaceManifestHash: req.workspaceManifestHash,
          receipt,
          executionDurationMs: taskRecord.executionDurationMs,
        });
        if (this.verifyCache.length > 32) this.verifyCache.shift();
      }
      if (!isSpeculativePrefetch) {
        this.directExecutions++;
      }
      return {
        result: receipt,
        source: 'direct_execution',
        waitMs: performance.now() - t0,
        savedMsEstimate: 0,
        generation: this.workspaceGeneration,
      };
    } finally {
      this.inFlightVerifies.delete(taskId);
    }
  }

  /**
   * Verifies `(mtimeMs, size)` and SHA-256 fallback against live filesystem so external out-of-band
   * edits on disk can never return stale bytes.
   */
  private async verifyReadMaterialFreshness(material: WideReadMaterial): Promise<boolean> {
    try {
      const stat = await fs.promises.stat(material.absPath);
      if (stat.size !== material.size) {
        return false;
      }
      // Racy-Git window guard: if file mtime is >50ms older than current wall clock and matches cached mtimeMs,
      // trust stat without re-hashing; within the 50ms racy window, verify SHA-256 directly.
      const outsideRacyWindow = Math.abs(Date.now() - stat.mtimeMs) > 50;
      if (outsideRacyWindow && stat.mtimeMs === material.mtimeMs) {
        return true;
      }
      const buf = await fs.promises.readFile(material.absPath);
      const currentSha = crypto.createHash('sha256').update(buf).digest('hex');
      if (currentSha === material.sha256) {
        material.mtimeMs = stat.mtimeMs;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
}
