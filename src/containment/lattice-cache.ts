import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { SearchFilter } from './search-filter.js';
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
  executeGrepPass,
  executeDirectListDir,
  executeReadMaterial,
  NormalizedGrepOp,
  NormalizedListDirOp,
  NormalizedReadOp,
  projectGrepSearch,
  projectListDir,
  projectReadFile,
  scanMaterial,
  smallReadWindow,
  subsumesGrep,
  subsumesListDir,
  subsumesRead,
  ReadMaterial,
} from './projections.js';

interface CachedReadEntry {
  expanded?: boolean;
  speculative?: boolean;
  fromSearch?: boolean;
  generation: number;
  op: NormalizedReadOp;
  material: ReadMaterial;
  executionDurationMs: number;
}

interface CachedListEntry {
  generation: number;
  op: NormalizedListDirOp;
  result: ListDirResult;
  executionDurationMs: number;
}

interface WaitingSearch {
  op: NormalizedGrepOp;
  resolve: (r: GrepSearchResult) => void;
  reject: (error: unknown) => void;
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
  speculativeRead?: boolean;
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
  private searchFilter?: SearchFilter;
  private searchesFromReads = 0;
  private retainedSources = 0;
  private retainedBytes = 0;
  private viewsFromSearch = 0;
  private retainSource?: (file: string) => boolean;

  public enableSearchReuse(eligible: (file: string) => boolean): void {
    this.retainSource = eligible;
  }

  public searchReuse() {
    return {
      ...(this.searchesFromReads ? { reusedSearchInputs: this.searchesFromReads } : {}),
      ...(this.retainedSources ? { retainedSearchSources: this.retainedSources, retainedSearchBytes: this.retainedBytes,
        reusedFileViews: this.viewsFromSearch } : {}),
    };
  }

  public keptFromSearch(file: string): boolean {
    return this.readCache.some(r => r.fromSearch && r.op.canonicalPath === file);
  }

  public enableSearchFilter(): void {
    this.searchFilter ??= new SearchFilter();
  }

  public skippedFileReads(): number {
    return this.searchFilter?.skipped ?? 0;
  }

  private readonly pathGuard: PathGuard;
  private readonly hooks: LatticeHooks;

  private workspaceGeneration = 1;
  private retainScans = true;
  private expandWindows = false;
  private nextTaskId = 1;

  private readCache: CachedReadEntry[] = [];
  private listCache: CachedListEntry[] = [];
  private grepCache: CachedGrepEntry[] = [];
  private verifyCache: CachedVerifyEntry[] = [];

  private inFlightReads = new Map<number, InFlightTask<NormalizedReadOp, ReadMaterial>>();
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

  /** A read-only MCP peer receives no workspace mutation events from the editor. */
  public disableCompletedScanCache(): void {
    this.retainScans = false;
    this.listCache = [];
    this.grepCache = [];
  }

  /** Direct MCP only. Reuse existing line partitions without speculative I/O. */
  public enableExpandedReadWindows(): void {
    this.expandWindows = true;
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
    if (this.searchFilter) this.searchFilter = new SearchFilter();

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
  public async prefetchWideRead(inputPath: string, byteLimit?: number): Promise<void> {
    await this.resolveReadFile(
      {
        kind: 'read_file',
        path: inputPath,
        startLine: 1,
        endLine: Number.POSITIVE_INFINITY,
      },
      true,
      byteLimit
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

  private cacheRead(entry: CachedReadEntry): void {
    // Bound incremental retention to eight expanded entries, at most
    // 4 MiB of input data and 131,072 segments across all eight. Remove
    // only these ordinary entries, leaving speculative credit untouched.
    if (entry.expanded) {
      let retained = 0;
      for (let i = this.readCache.length - 1; i >= 0; i--) {
        if (this.readCache[i].expanded && ++retained === 8) {
          this.readCache.splice(i, 1);
          break;
        }
      }
    }
    this.readCache.push(entry);
    if (this.readCache.length > 256) {
      this.readCache.shift();
    }
  }

  public async resolveReadFile(
    req: ReadFileRequest,
    isSpeculativePrefetch: boolean = false,
    prefetchLimit?: number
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
      // A mutation or eviction may have shifted the cache during the async check.
      if (this.readCache[i] !== entry) break;
      if (!fresh) {
        this.readCache.splice(i, 1);
        continue;
      }

      if (!isSpeculativePrefetch) {
        if (entry.fromSearch) this.viewsFromSearch++;
        entry.fromSearch = false;
        entry.speculative = false;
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
        let material: ReadMaterial;
        try {
          material = await task.promise;
        } catch (error) {
          // A failed prediction must not become the foreground request's error.
          if (task.speculativeRead && !isSpeculativePrefetch) continue;
          throw error;
        }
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
        return this.resolveReadFile(req, isSpeculativePrefetch, prefetchLimit);
      }
    }

    // 3. Execute underlying read (registering in-flight so concurrent requests coalesce onto this one!)
    const taskId = this.nextTaskId++;
    const genAtStart = this.workspaceGeneration;
    const taskRecord: InFlightTask<NormalizedReadOp, ReadMaterial> = {
      id: taskId,
      speculativeRead: isSpeculativePrefetch,
      generationAtStart: genAtStart,
      op: normOp,
      invalidated: false,
      startedAtMs: t0,
      executionDurationMs: 0,
      promise: Promise.resolve(null as unknown as ReadMaterial),
    };

    const execPromise = (async (): Promise<ReadMaterial> => {
      const execStart = performance.now();
      if (this.hooks.onUnderlyingExecution) {
        await this.hooks.onUnderlyingExecution('read_file', normOp.canonicalPath);
      }
      const mat = this.expandWindows
        ? await executeReadMaterial(normOp, prefetchLimit, 'indexed')
        : await executeReadMaterial(normOp, prefetchLimit, !isSpeculativePrefetch);
      taskRecord.executionDurationMs = performance.now() - execStart;
      return mat;
    })();

    taskRecord.promise = execPromise;
    this.inFlightReads.set(taskId, taskRecord);

    try {
      const material = await execPromise;
      if (!taskRecord.invalidated) {
        const expanded = this.expandWindows && !isSpeculativePrefetch &&
          !smallReadWindow(material.size, material.totalLines) &&
          (material.startLine < normOp.startLine || material.endLine > normOp.endLine);
        this.cacheRead({
          expanded, speculative: isSpeculativePrefetch,
          generation: this.workspaceGeneration,
          // Only the completed entry can cover additional lines. Prediction and
          // the reply still see exactly the caller's requested window.
          op: { ...normOp, startLine: material.startLine, endLine: material.endLine },
          material,
          executionDurationMs: taskRecord.executionDurationMs,
        });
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

    return this.resolveScan(
      normOp, isSpeculativePrefetch, t0, this.inFlightLists,
      (op, result) => subsumesListDir(op, result ?? {
        path: op.canonicalDir, maxDepth: op.maxDepth, entries: [], isTruncated: false,
      }, normOp),
      (op, result) => projectListDir(op, result, normOp),
      () => executeDirectListDir(normOp),
      entry => {
        this.listCache.push(entry);
        if (this.listCache.length > 64) this.listCache.shift();
      }
    );
  }

  // Receipt from an actual read of this file only. A different literal
  // still runs through the normal matcher, limits and excerpt generation.
  private readonly searchedText = (op: NormalizedGrepOp, stat: fs.Stats) => {
    const before = Date.now() - 1000;
    if (!this.expandWindows || stat.nlink !== 1 || stat.ino <= 0 || stat.size > 512 * 1024 ||
        stat.mtimeMs <= 0 || stat.ctimeMs <= 0 || stat.mtimeMs >= before || stat.ctimeMs >= before) return;
    const entry = this.readCache.findLast(r => r.op.absPath === op.absDir);
    const m = entry?.material;
    if (entry?.speculative) return;
    if (m && 'offsets' in m && m.dev === stat.dev && m.ino === stat.ino && m.size === stat.size &&
        m.mtimeMs === stat.mtimeMs && m.ctimeMs === stat.ctimeMs && !m.text.includes('\0')) {
      this.searchesFromReads++;
      return { text: m.text, offsets: m.offsets };
    }
    if (!this.retainSource?.(op.canonicalDir)) return;
    const generation = this.workspaceGeneration;
    return { offer: (text: string, after: fs.Stats) => {
      // A matching explicit search has already read the file. Save at most
      // one such unclaimed source and never compete with a running read.
      if (generation !== this.workspaceGeneration || !after.isFile() || after.nlink !== 1 ||
          stat.ino !== after.ino || stat.dev !== after.dev || stat.size !== after.size ||
          stat.mtimeMs !== after.mtimeMs || stat.ctimeMs !== after.ctimeMs ||
          this.readCache.some(r => r !== entry && r.op.absPath === op.absDir) ||
          Array.from(this.inFlightReads.values()).some(r => r.op.absPath === op.absDir)) return;
      const material = scanMaterial(op, stat, text);
      if (!material) return;
      this.readCache = this.readCache.filter(r => r !== entry && !r.fromSearch);
      this.cacheRead({ material, generation, expanded: true, fromSearch: true, executionDurationMs: 0,
        op: { kind: 'read_file', absPath: op.absDir, canonicalPath: op.canonicalDir, startLine: 1, endLine: Infinity } });
      this.retainedSources++;
      this.retainedBytes += stat.size;
    } };
  };

  private readonly waitingSearches = new Map<string, WaitingSearch[]>();

  /** Direct clients can ask for several independent literals in one model turn.
   * Only combine simultaneous requests to the same scope. Never wait on a
   * speculative guess, merge across writes, or cache a directory snapshot. */
  private search(op: NormalizedGrepOp): Promise<GrepSearchResult> {
    if (this.retainScans || op.isRegex) return executeDirectGrepSearch(op, this.pathGuard);
    const key = JSON.stringify([this.workspaceGeneration, op.absDir, op.includeGlob]);
    return new Promise((resolve, reject) => {
      let requests = this.waitingSearches.get(key);
      if (!requests) {
        const group: WaitingSearch[] = [];
        requests = group;
        this.waitingSearches.set(key, group);
        setImmediate(() => {
          if (this.waitingSearches.get(key) === group) this.waitingSearches.delete(key);
          void executeGrepPass(group.map(r => r.op), this.pathGuard, this.searchFilter, this.searchedText).then(
            results => group.forEach((r, i) => r.resolve(results[i])),
            error => group.forEach(r => r.reject(error))
          );
        });
      }
      requests.push({op, resolve, reject});
      if (requests.length === 4) this.waitingSearches.delete(key);
    });
  }

  public async resolveGrepSearch(
    req: GrepSearchRequest,
    isSpeculativePrefetch: boolean = false
  ): Promise<ResolvedToolEnvelope<GrepSearchResult>> {
    const t0 = performance.now();
    const resolvedDir = this.pathGuard.resolve(req.path ?? '');
    const contextLines = req.contextLines ?? 0;
    if (!Number.isSafeInteger(contextLines) || contextLines < 0 || contextLines > 12) {
      throw new Error('contextLines must be an integer between 0 and 12');
    }
    const normOp: NormalizedGrepOp = {
      ...(contextLines ? {contextLines} : {}),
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

    return this.resolveScan(
      normOp, isSpeculativePrefetch, t0, this.inFlightGreps,
      (op, result) => subsumesGrep(op, result ?? {
        pattern: op.pattern, path: op.canonicalDir, isRegex: op.isRegex,
        caseSensitive: op.caseSensitive, includeGlob: op.includeGlob,
        matches: [], totalMatches: 0, isTruncated: false,
      }, normOp),
      (_, result) => projectGrepSearch(result, normOp),
      () => this.search(normOp),
      entry => {
        if (entry.op.contextLines) return;
        this.grepCache.push(entry);
        if (this.grepCache.length > 64) this.grepCache.shift();
      }
    );
  }

  /** Share equal scopes. Only a foreground strict descendant starts a second scan. */
  private async resolveScan<
    Op extends NormalizedListDirOp | NormalizedGrepOp,
    Result extends ListDirResult | GrepSearchResult
  >(
    op: Op,
    prefetch: boolean,
    started: number,
    tasks: Map<number, InFlightTask<Op, Result>>,
    covers: (wide: Op, actual?: Result) => boolean,
    project: (wide: Op, actual: Result) => Result,
    execute: () => Promise<Result>,
    remember: (entry: { generation: number; op: Op; result: Result; executionDurationMs: number }) => void
  ): Promise<ResolvedToolEnvelope<Result>> {
    for (;;) {
      const generation = this.workspaceGeneration;
      let wide: InFlightTask<Op, Result> | undefined;
      for (const task of tasks.values()) {
        if (task.invalidated || task.generationAtStart !== generation || !covers(task.op)) continue;
        wide = task;
        // Prefer a sibling caller's narrow scan to racing the same ancestor twice.
        if (task.op.canonicalDir === op.canonicalDir) break;
      }

      // Ownership of the cache write and cleanup stays with the scan, not the winner.
      const direct = () => {
        const id = this.nextTaskId++;
        const startedAtMs = performance.now();
        const task: InFlightTask<Op, Result> = {
          id, op, startedAtMs, generationAtStart: generation, invalidated: false, executionDurationMs: 0,
          promise: Promise.resolve().then(async () => {
            if (this.hooks.onUnderlyingExecution) {
              await this.hooks.onUnderlyingExecution(op.kind, op.kind === 'list_dir' ? op.canonicalDir : op.pattern);
            }
            const result = await execute();
            task.executionDurationMs = performance.now() - startedAtMs;
            if (this.retainScans && !task.invalidated && generation === this.workspaceGeneration) {
              remember({ generation, op, result, executionDurationMs: task.executionDurationMs });
            }
            return result;
          }).finally(() => tasks.delete(id)),
        };
        tasks.set(id, task);
        return task.promise.then(result => ({ result, coalesced: false }));
      };

      let winner: { result: Result; coalesced: boolean };
      if (!wide) {
        winner = await direct();
      } else if (prefetch || wide.op.canonicalDir === op.canonicalDir) {
        const actual = await wide.promise;
        if (wide.invalidated || generation !== this.workspaceGeneration) continue;
        winner = covers(wide.op, actual)
          ? { result: project(wide.op, actual), coalesced: true }
          : await direct();
      } else {
        const candidate = wide;
        const projected = candidate.promise.then(actual => {
          if (candidate.invalidated || generation !== this.workspaceGeneration || !covers(candidate.op, actual)) {
            throw new Error('In-flight scan cannot supply this projection');
          }
          return { result: project(candidate.op, actual), coalesced: true };
        });
        try {
          winner = await Promise.any([direct(), projected]);
        } catch (error) {
          if (generation !== this.workspaceGeneration) continue;
          // Both failed. Report the requested operation's error, not a speculative miss.
          throw error instanceof AggregateError ? error.errors[0] : error;
        }
      }

      // Mutation can happen after either promise resolves but before our continuation.
      if (generation !== this.workspaceGeneration) continue;
      const waitMs = performance.now() - started;
      const saved = winner.coalesced && wide ? Math.max(0, wide.executionDurationMs - waitMs) : 0;
      if (!prefetch) {
        if (winner.coalesced) this.coalescedHits++;
        else this.directExecutions++;
        this.totalSavedMs += saved;
      }
      return {
        result: winner.result,
        source: winner.coalesced ? 'swan_inflight_coalesced' : 'direct_execution',
        waitMs, savedMsEstimate: saved, generation,
      };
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
  private async verifyReadMaterialFreshness(material: ReadMaterial): Promise<boolean> {
    try {
      const stat = await fs.promises.stat(material.absPath);
      if (stat.size !== material.size || ('offsets' in material &&
          (stat.dev !== material.dev || stat.ino !== material.ino))) {
        return false;
      }
      // Trust matching size, mtime and ctime outside the 50 ms window.
      // Otherwise verify the bytes, including when an editor restores the old mtime.
      const outsideRacyWindow = Math.abs(Date.now() - stat.mtimeMs) > 50;
      if (outsideRacyWindow && stat.mtimeMs === material.mtimeMs && stat.ctimeMs === material.ctimeMs) {
        return true;
      }
      const buf = await fs.promises.readFile(material.absPath);
      const currentSha = crypto.createHash('sha256').update(buf).digest('hex');
      if (currentSha === material.sha256) {
        material.mtimeMs = stat.mtimeMs;
        material.ctimeMs = stat.ctimeMs;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
}
