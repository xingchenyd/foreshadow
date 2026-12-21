import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { taskCandidates, eligible as taskSource, type TaskFileHint } from './task-hints.js';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { ForeshadowRuntime } from '../runtime.js';
import type { GrepSearchRequest, GrepSearchResult, ReadFileResult } from '../types.js';
import { ForeshadowMcpServer } from './mcp-server.js';
import {
  AdaptiveAdmission, MAX_UNUSED_BYTES, type AdaptiveStats, SmartPredictor, SOURCE, SKIP_DIR, taskTypes, type PredictionInfo, type RankedCandidate, type TaskType,
} from './prediction.js';
export type { AdaptiveStats, PredictionInfo, RankedCandidate, TaskType } from './prediction.js';

const MAX_FILE = 128 * 1024;
const MAX_READS = 64;
const SESSION_BYTES = MAX_READS * MAX_FILE;
const MAX_PROBES = 4;

export interface DirectMcpOptions {
  workspaceRoot: string;
  prefetch?: 'balanced' | 'off' | 'smart' | 'adaptive';
  taskType?: TaskType;
  /** Only in smart or adaptive mode, and only for local repositories rooted at the workspace. */
  gitHistory?: boolean;
  /** Optional, bounded hints derived from the user's initial request. Adaptive only. */
  taskPaths?: readonly TaskFileHint[];
  /** Offer explicitly requested neighboring lines in search results. Default true. Each query still defaults to zero. */
  searchContext?: boolean;
  /** Explicit local observer. Contains relative paths; never sent over MCP. */
  onPrediction?: (candidates: readonly RankedCandidate[]) => void;
  /** Path-free local diagnostics, never appended to the tool text. */
  onStats?: (stats: DirectStats) => void;
}

export interface DirectStats {
  event: 'prefetch' | 'summary';
  prediction?: PredictionInfo;
  /** Smart and adaptive modes. Counts at most the first reuse per admitted file. */
  predictionHits?: number;
  adaptive?: AdaptiveStats;
  gitHistory?: 'ready' | 'unavailable';
  attempted: number;
  completed: number;
  failed: number;
  admittedBytes: number;
  /** Absent literal sequences in unchanged files. Never a prediction hit. */
  skippedFileReads?: number;
  /** Explicit single-file searches on unchanged, already requested source text. */
  reusedSearchInputs?: number;
  /** In-memory retention is separate from actual speculative file reads. */
  retainedSearchSources?: number;
  retainedSearchBytes?: number;
  reusedFileViews?: number;
  completedHits: number;
  inFlightHits: number;
  directExecutions: number;
}

/** Look at the returned window only. No parsing of files the user did not request. */
function references(result: ReadFileResult): string[] {
  if (!SOURCE.test(result.path)) return [];
  const dir = path.posix.dirname(result.path);
  const candidates = new Set<string>();
  const add = (target: string) => {
    const rel = path.posix.join(dir, target);
    if (rel !== result.path && candidates.size < MAX_PROBES) candidates.add(rel);
  };
  const python = result.path.endsWith('.py');
  if (!python && !/\.[cm]?[jt]sx?$/i.test(result.path)) return [];
  for (const line of result.content.slice(0, 8192).split('\n', 64)) {
    if (candidates.size === MAX_PROBES) break;
    if (line.length > 512) continue;
    if (python) {
      const mod = /^\s*from\s+(\.+)([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s+import\s+/.exec(line);
      if (mod) add('../'.repeat(mod[1].length - 1) + mod[2].replaceAll('.', '/') + '.py');
      continue;
    }
    const ref = /^\s*(?:(?:import|export)\s+(?:[^'"\n]*?\bfrom\s+)?|(?:const|let|var)\s+[^=]+=\s*require\(\s*)['"](\.{1,2}\/[\w./-]{1,240})['"]/.exec(line);
    if (!ref) continue;
    const target = ref[1];
    if (SOURCE.test(target)) {
      add(target);
      if (/\.tsx?$/i.test(result.path) && target.endsWith('.js')) add(target.slice(0, -3) + '.ts');
    } else if (!path.posix.extname(target)) {
      const suffixes = /\.tsx?$/i.test(result.path) ? ['.ts', '.tsx', '.js', '.jsx'] : ['.js', '.jsx', '.ts', '.tsx'];
      for (const suffix of suffixes) add(target + suffix);
    }
  }
  return [...candidates];
}

function searchTarget(result: GrepSearchResult): string[] {
  const { matches } = result;
  if (result.isTruncated || matches.length === 0 || matches.length > 16) return [];
  const file = matches[0].file;
  return matches.every(match => match.file === file) ? [file] : [];
}

/** No SSE or eager index. Smart mode optionally adds one bounded local Git query. */
type Hint = string | RankedCandidate;
type Hints = () => Hint[] | Promise<Hint[]>;

class DirectRuntime extends ForeshadowRuntime {
  private active?: Promise<void>;
  private readonly smart?: SmartPredictor;
  private readonly pending = new Map<string, { prediction: PredictionInfo; actual: Promise<boolean> }>();
  private readonly adaptive?: AdaptiveAdmission;
  private predictionHits = 0;
  private readonly attemptedFiles = new Set<string>();
  private readonly recentlyRead = new Set<string>();
  // Negative hints are local to speculative probes. Foreground access
  // always checks the real filesystem, even just after an editor creates a file.
  private readonly misses = new Map<string, number>();
  private previousWindow?: string;
  private completed = 0;
  private failed = 0;
  private admittedBytes = 0;
  private stopping = false;

  constructor(private readonly settings: DirectMcpOptions) {
    super({ workspaceRoot: settings.workspaceRoot, prefetch: 'off', indexOnStart: false });
    this.lattice.disableCompletedScanCache();
    this.lattice.enableExpandedReadWindows();
    if (settings.prefetch !== undefined && !['balanced', 'off', 'smart', 'adaptive'].includes(settings.prefetch)) {
      throw new Error('direct requires balanced, smart, adaptive or off prefetch');
    }
    if (settings.taskType !== undefined && !taskTypes.includes(settings.taskType)) {
      throw new Error('Invalid direct task type');
    }
    if (settings.prefetch === 'adaptive') {
      this.adaptive = new AdaptiveAdmission();
      this.lattice.enableSearchFilter();
      this.lattice.enableSearchReuse(file => taskSource(file) && !this.pending.has(file));
    }
    if (settings.prefetch === 'smart' || this.adaptive) {
      this.smart = new SmartPredictor(this.pathGuard.rootReal, settings.taskType ?? 'auto', settings.gitHistory === true, !!this.adaptive);
    }
    if (this.adaptive && settings.taskPaths?.length) {
      const candidates = taskCandidates(settings.taskPaths, settings.taskType ?? 'auto');
      if (candidates.length) this.predict(() => candidates);
    }
  }

  public override async readFile(inputPath: string, startLine?: number, endLine?: number) {
    const response = await super.readFile(inputPath, startLine, endLine);
    // Attribute the first successful reuse only. Repeated explicit reads also hit
    // the lattice, but those ordinary cache hits are not prediction wins.
    const file = response.result.path;
    const pending = this.pending.get(file);
    this.pending.delete(file);
    const prediction = pending && response.source !== 'direct_execution' && await pending.actual
      ? pending.prediction : undefined;
    this.adaptive?.observe(file, !!prediction);
    if (this.settings.prefetch !== 'off') {
      this.recentlyRead.add(response.result.path);
      if (this.recentlyRead.size > 64) this.recentlyRead.delete(this.recentlyRead.values().next().value!);
      // Reopening the exact same cached window adds no evidence. An actual
      // reread after a file changed, a different range or a search can.
      const key = JSON.stringify([file, response.result.startLine, response.result.endLine]);
      if (!this.adaptive || key !== this.previousWindow || response.source !== 'swan_completed_hit') {
        this.predict(() => this.smart ? this.smart.read(response.result) : references(response.result));
      }
      this.previousWindow = key;
    }
    if (prediction) {
      this.predictionHits++;
      return { ...response, prediction };
    }
    return response;
  }

  public override async listDir(inputPath = '', maxDepth = 2) {
    const response = await super.listDir(inputPath, maxDepth);
    this.previousWindow = undefined;
    this.misses.clear();
    this.smart?.list(response.result);
    return response;
  }

  public override async grepSearch(req: Omit<GrepSearchRequest, 'kind'>) {
    const response = await super.grepSearch(req);
    this.previousWindow = undefined;
    this.misses.clear();
    if (this.adaptive && this.lattice.keptFromSearch(response.result.path)) {
      this.smart?.search(response.result);
    } else this.predict(() => this.smart ? this.smart.search(response.result) : searchTarget(response.result));
    return response;
  }

  private predict(candidates: Hints): void {
    if (this.stopping || this.active || this.settings.prefetch === 'off' ||
        this.attemptedFiles.size >= MAX_READS) return;
    // Preserve the balanced fast path: an empty result must not occupy the single slot.
    const paths = this.smart ? undefined : candidates() as string[];
    if (paths && !paths.length) return;
    // No backlog, and no recursive prediction on a speculative read.
    this.active = this.warmOne(paths ? () => paths : candidates)
      .catch(() => { /* Diagnostics must never affect a foreground tool response. */ })
      .finally(() => { this.active = undefined; });
  }

  public async waitForPrefetch(): Promise<void> {
    await this.active;
  }

  private async warmOne(candidates: Hints): Promise<void> {
    await nextTurn();
    if (this.stopping) return;
    const choices = (await candidates()).filter(item => typeof item === 'string' ||
      (!this.attemptedFiles.has(item.path) && !this.recentlyRead.has(item.path)));
    const paths = choices.slice(0, MAX_PROBES).map((item, i) => typeof item === 'string' ? item :
      { ...item, rank: i + 1, candidates: choices.length });
    if (this.stopping) return;
    if (this.smart && this.settings.onPrediction) {
      try { this.settings.onPrediction(structuredClone(paths as RankedCandidate[])); } catch { /* Optional observer. */ }
    }
    for (const hint of paths) {
      const candidate = typeof hint === 'string' ? hint : hint.path;
      const prediction = typeof hint === 'string' ? undefined : publicPrediction(hint);
      if (this.adaptive && (this.misses.get(candidate) ?? 0) > performance.now()) continue;
      // No ranking can gain more than four points at admission. Avoid
      // resolving paths whose score cannot reach the lowest threshold.
      if (this.adaptive && prediction && prediction.score < 44) {
        this.adaptive.stats.weak++;
        break;
      }
      if (this.stopping || !SOURCE.test(candidate) || candidate.split('/').some(part => SKIP_DIR.test(part))) continue;
      try {
        const { canonicalRel, absPath } = await this.pathGuard.resolveExistingUnaliased(candidate);
        if (this.stopping) return;
        if (this.attemptedFiles.has(canonicalRel) || this.recentlyRead.has(canonicalRel)) continue;
        const stat = await fs.lstat(absPath);
        // Only an explicit path at session start may spend the existing
        // unused-work budget at once. Never extend the lifetime byte cap.
        const explicit = prediction?.reasons.includes('task-path') && !this.attemptedFiles.size;
        if (!stat.isFile() || stat.size > (explicit ? MAX_UNUSED_BYTES : MAX_FILE) ||
            (this.smart && stat.nlink !== 1)) continue;
        if (this.admittedBytes + stat.size > SESSION_BYTES) {
          if (this.adaptive) this.adaptive.stats.budget++;
          return;
        }
        if (this.stopping || this.recentlyRead.has(canonicalRel)) return;
        if (this.adaptive && prediction) {
          const decline = this.adaptive.reason(prediction, choices as RankedCandidate[], stat.size);
          if (decline) {
            this.adaptive.stats[decline]++;
            return;
          }
        }
        this.attemptedFiles.add(canonicalRel);
        this.admittedBytes += stat.size;
        try {
          if (prediction) {
            // A speculative call that merely joined a foreground read or reused
            // an old foreground cache entry cannot be credited with a later hit.
            const read = this.lattice.resolveReadFile({
              kind: 'read_file', path: canonicalRel, startLine: 1, endLine: Infinity,
            }, true, stat.size);
            const actual = read.then(r => r.source === 'direct_execution', () => false);
            this.pending.set(canonicalRel, { prediction, actual });
            this.adaptive?.admit(canonicalRel, prediction.taskType, stat.size);
            await read;
            if (!await actual) {
              this.pending.delete(canonicalRel);
              this.adaptive?.cancel(canonicalRel);
            }
          } else await this.lattice.prefetchWideRead(canonicalRel, stat.size);
          this.completed++;
        } catch {
          this.pending.delete(canonicalRel);
          this.adaptive?.cancel(canonicalRel);
          this.failed++;
        }
      } catch (err) {
        if (this.adaptive && ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException)?.code ?? '')) {
          this.misses.set(candidate, performance.now() + 2000);
          if (this.misses.size > 128) this.misses.delete(this.misses.keys().next().value!);
        }
        // An unresolved import is a missed hint, never a user-visible tool error.
        continue;
      }
      this.report('prefetch', prediction);
      return;
    }
    if (this.adaptive && paths.length && !this.stopping) this.adaptive.stats.unavailable++;
  }

  private report(event: DirectStats['event'], prediction?: PredictionInfo): void {
    if (!this.settings.onStats) return;
    const metrics = this.lattice.getMetrics();
    this.settings.onStats({
      event,
      ...(this.adaptive ? { adaptive: { ...this.adaptive.stats }, skippedFileReads: this.lattice.skippedFileReads() } : {}),
      ...(this.smart ? { predictionHits: this.predictionHits } : {}),
      ...this.lattice.searchReuse(),
      ...(prediction ? { prediction: structuredClone(prediction) } : {}),
      ...(this.smart?.historyState ? { gitHistory: this.smart.historyState } : {}),
      attempted: this.attemptedFiles.size,
      completed: this.completed,
      failed: this.failed,
      admittedBytes: this.admittedBytes,
      completedHits: metrics.swanCompletedHits,
      inFlightHits: metrics.swanInFlightCoalescedHits,
      directExecutions: metrics.directExecutions,
    });
  }

  public override async close(): Promise<void> {
    this.stopping = true;
    await this.active;
    await super.close();
    this.report('summary');
  }
}

function publicPrediction({ taskType, score, reasons, rank, candidates }: RankedCandidate): PredictionInfo {
  return { taskType, score, reasons, rank, candidates };
}

/** A three-tool stdio session. The caller owns the stdio handle and closes the session at EOF. */
export function createDirectMcp(options: DirectMcpOptions) {
  const runtime = new DirectRuntime(options);
  return {
    server: new ForeshadowMcpServer(runtime, { tools: 'read-only', output: 'compact', searchContext: options.searchContext !== false }),
    /** Optional evaluation barrier. Foreground requests never await this. */
    waitForPrefetch: () => runtime.waitForPrefetch(),
    close: () => runtime.close(),
  };
}
