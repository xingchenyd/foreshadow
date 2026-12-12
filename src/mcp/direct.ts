import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { ForeshadowRuntime } from '../runtime.js';
import type { GrepSearchRequest, GrepSearchResult, ReadFileResult } from '../types.js';
import { ForeshadowMcpServer } from './mcp-server.js';

const MAX_FILE = 128 * 1024;
const MAX_READS = 64;
const MAX_PROBES = 4;
const SOURCE = /\.(?:[cm]?[jt]sx?|py|rs|go|java|cs|c|cc|cpp|h|hpp)$/i;
const SKIP_DIR = /^(?:\.|node_modules$|vendor$|dist$|dist-test$|coverage$|build$|__pycache__$|venv$)/i;

export interface DirectMcpOptions {
  workspaceRoot: string;
  prefetch?: 'balanced' | 'off';
  /** Local numeric diagnostics only. Never appended to an MCP tool result. */
  onStats?: (stats: DirectStats) => void;
}

export interface DirectStats {
  event: 'prefetch' | 'summary';
  attempted: number;
  completed: number;
  failed: number;
  admittedBytes: number;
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

/** Explicit tool results are the only predictor input. No SSE or eager symbol index. */
class DirectRuntime extends ForeshadowRuntime {
  private active?: Promise<void>;
  private readonly attemptedFiles = new Set<string>();
  private readonly recentlyRead = new Set<string>();
  private completed = 0;
  private failed = 0;
  private admittedBytes = 0;
  private stopping = false;

  constructor(private readonly settings: DirectMcpOptions) {
    super({ workspaceRoot: settings.workspaceRoot, prefetch: 'off', indexOnStart: false });
    this.lattice.disableCompletedScanCache();
    if (settings.prefetch !== undefined && !['balanced', 'off'].includes(settings.prefetch)) {
      throw new Error('direct requires balanced or off prefetch');
    }
  }

  public override async readFile(inputPath: string, startLine?: number, endLine?: number) {
    const response = await super.readFile(inputPath, startLine, endLine);
    if (this.settings.prefetch !== 'off') {
      this.recentlyRead.add(response.result.path);
      if (this.recentlyRead.size > 64) this.recentlyRead.delete(this.recentlyRead.values().next().value!);
      this.predict(() => references(response.result));
    }
    return response;
  }

  public override async grepSearch(req: Omit<GrepSearchRequest, 'kind'>) {
    const response = await super.grepSearch(req);
    this.predict(() => searchTarget(response.result));
    return response;
  }

  private predict(candidates: () => string[]): void {
    if (this.stopping || this.active || this.settings.prefetch === 'off' ||
        this.attemptedFiles.size >= MAX_READS) return;
    const paths = candidates();
    if (paths.length === 0) return;
    // No backlog, and no recursive prediction on a speculative read.
    this.active = this.warmOne(paths)
      .catch(() => { /* Diagnostics must never affect a foreground tool response. */ })
      .finally(() => { this.active = undefined; });
  }

  private async warmOne(paths: string[]): Promise<void> {
    await nextTurn();
    for (const candidate of paths) {
      if (this.stopping || !SOURCE.test(candidate) || candidate.split('/').some(part => SKIP_DIR.test(part))) continue;
      try {
        const { canonicalRel, absPath } = this.pathGuard.resolve(candidate);
        if (this.attemptedFiles.has(canonicalRel) || this.recentlyRead.has(canonicalRel)) continue;
        const stat = await fs.lstat(absPath);
        if (!stat.isFile() || stat.size > MAX_FILE) continue;
        const actual = await fs.realpath(absPath);
        if (path.relative(this.pathGuard.rootReal, actual).split(path.sep).join('/') !== canonicalRel) continue;
        if (this.stopping || this.recentlyRead.has(canonicalRel)) return;
        this.attemptedFiles.add(canonicalRel);
        this.admittedBytes += stat.size;
        try {
          await this.lattice.prefetchWideRead(canonicalRel, stat.size);
          this.completed++;
        } catch {
          this.failed++;
        }
      } catch {
        // An unresolved import is a missed hint, never a user-visible tool error.
        continue;
      }
      this.report('prefetch');
      return;
    }
  }

  private report(event: DirectStats['event']): void {
    if (!this.settings.onStats) return;
    const metrics = this.lattice.getMetrics();
    this.settings.onStats({
      event,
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

/** A three-tool stdio session. The caller owns the stdio handle and closes the session at EOF. */
export function createDirectMcp(options: DirectMcpOptions) {
  const runtime = new DirectRuntime(options);
  return {
    server: new ForeshadowMcpServer(runtime, { tools: 'read-only', output: 'compact' }),
    close: () => runtime.close(),
  };
}
