import * as fs from 'node:fs';
import * as path from 'node:path';
import { LatticeHooks, SwanContainmentLattice } from './containment/lattice-cache.js';
import { computeWorkspaceManifest } from './shadow/merkle-manifest.js';
import { classifyCommandStatic } from './shadow/risk-classifier.js';
import {
  CommitShadowOptions,
  ShadowEngine,
  ShadowExecOptions,
} from './shadow/shadow-engine.js';
import { MarkovPredictor } from './speculator/markov-predictor.js';
import { ThinkingSpeculator } from './speculator/speculator.js';
import { WorkspaceTrie } from './speculator/workspace-trie.js';
import {
  BlastRadiusReceipt,
  CommitShadowResult,
  ForeshadowMetrics,
  GrepSearchRequest,
  GrepSearchResult,
  ListDirResult,
  PrefetchPolicy,
  ReadFileResult,
  ReasoningDeltaEvent,
  ResolvedToolEnvelope,
} from './types.js';
import { PathGuard } from './utils/path-guard.js';

export interface ForeshadowRuntimeOptions {
  workspaceRoot: string;
  /** Skip workspace enumeration when the caller relies on tool results only. */
  indexOnStart?: boolean;
  prefetch?: PrefetchPolicy;
  maxConcurrentSpeculations?: number;
  defaultVerifyCommand?: string;
  latticeHooks?: LatticeHooks;
}

export interface WriteFileResult {
  path: string;
  bytesWritten: number;
  newGeneration: number;
}

/**
 * Unified Foreshadow Runtime orchestrating:
 * - Workspace-Grounded Thinking-Token Speculator (Trie + Markov + 4-Format Stream Parser)
 * - Formal SWAN Containment Lattice & In-Flight Promise Coalescer
 * - Hybrid Copy-on-Write Shadow Workspace & 5-Dimension Blast-Radius Engine
 */
export class ForeshadowRuntime {
  public readonly workspaceRoot: string;
  public readonly pathGuard: PathGuard;
  public readonly trie: WorkspaceTrie;
  public readonly markov: MarkovPredictor;
  public readonly lattice: SwanContainmentLattice;
  public readonly shadow: ShadowEngine;
  public readonly speculator: ThinkingSpeculator;

  private totalToolRequests = 0;

  constructor(options: ForeshadowRuntimeOptions) {
    this.pathGuard = new PathGuard(options.workspaceRoot);
    this.workspaceRoot = this.pathGuard.rootAbs;
    this.trie = new WorkspaceTrie(this.workspaceRoot, { indexOnStart: options.indexOnStart });
    this.markov = new MarkovPredictor();
    this.lattice = new SwanContainmentLattice(
      this.pathGuard,
      options.latticeHooks
    );

    this.shadow = new ShadowEngine(this.pathGuard, (touchedPaths) => {
      this.lattice.invalidateOnMutation(touchedPaths);
      this.speculator.onGenerationAdvanced();
      for (const rel of touchedPaths) {
        const abs = this.pathGuard.resolve(rel).absPath;
        if (fs.existsSync(abs)) {
          this.trie.upsertFile(rel);
        } else {
          this.trie.removeFile(rel);
        }
      }
    });

    this.speculator = new ThinkingSpeculator(
      this.trie,
      this.markov,
      {
        onPrefetchReadFile: async (canonicalPath) => {
          await this.lattice.prefetchWideRead(canonicalPath);
        },
        onPrefetchListDir: async (canonicalDir) => {
          await this.lattice.prefetchWideListDir(canonicalDir, 8);
        },
        onPrefetchGrep: async (pattern, canonicalDir) => {
          await this.lattice.prefetchWideGrep(pattern, canonicalDir, 5000);
        },
        onPrefetchVerifyCmd: async (command) => {
          const manifest = await this.shadow.computeHostManifest();
          await this.lattice.resolveVerifyCmd(
            {
              kind: 'verify_cmd',
              command,
              cwd: '',
              workspaceManifestHash: manifest.rootMerkleHash,
            },
            () =>
              this.shadow.executeInShadow({
                command,
                cwd: '',
                keepAlive: false,
                precomputedBaseManifest: manifest,
              }),
            true
          );
        },
      },
      {
        prefetch: options.prefetch,
        maxConcurrentSpeculations: options.maxConcurrentSpeculations,
        defaultVerifyCommand: options.defaultVerifyCommand,
      }
    );
  }

  public ingestReasoningChunk(
    streamId: string,
    chunk: string | Buffer,
    mode: 'auto' | 'sse' | 'inline' = 'auto'
  ): ReasoningDeltaEvent[] {
    return this.speculator.ingestChunk(streamId, chunk, mode);
  }

  public flushReasoningStream(streamId: string): ReasoningDeltaEvent[] {
    return this.speculator.flushStream(streamId);
  }

  public async readFile(
    inputPath: string,
    startLine?: number,
    endLine?: number
  ): Promise<ResolvedToolEnvelope<ReadFileResult>> {
    this.totalToolRequests++;
    this.markov.observe('read_file');
    return this.lattice.resolveReadFile({
      kind: 'read_file',
      path: inputPath,
      startLine,
      endLine,
    });
  }

  public async listDir(
    inputPath: string = '',
    maxDepth: number = 2
  ): Promise<ResolvedToolEnvelope<ListDirResult>> {
    this.totalToolRequests++;
    this.markov.observe('list_dir');
    return this.lattice.resolveListDir({
      kind: 'list_dir',
      path: inputPath,
      maxDepth,
    });
  }

  public async grepSearch(
    req: Omit<GrepSearchRequest, 'kind'>
  ): Promise<ResolvedToolEnvelope<GrepSearchResult>> {
    this.totalToolRequests++;
    this.markov.observe('grep_search');
    const resolved = await this.lattice.resolveGrepSearch({
      kind: 'grep_search',
      ...req,
    });

    // Trigger Markov follow-up wide file prefetches for top matched files
    if (resolved.result.matches.length > 0) {
      const uniqueFiles: string[] = [];
      const seen = new Set<string>();
      for (const m of resolved.result.matches) {
        if (!seen.has(m.file)) {
          seen.add(m.file);
          uniqueFiles.push(m.file);
          if (uniqueFiles.length >= 3) break;
        }
      }
      this.speculator.onGrepCompleted(uniqueFiles);
    }

    return resolved;
  }

  public async writeFile(
    inputPath: string,
    content: string
  ): Promise<WriteFileResult> {
    this.totalToolRequests++;
    const resolved = this.pathGuard.resolve(inputPath);
    await fs.promises.mkdir(path.dirname(resolved.absPath), {
      recursive: true,
    });

    const buf = Buffer.from(content, 'utf8');
    const tmpPath = `${resolved.absPath}.foreshadow-write-${process.pid}-${Date.now()}`;
    await fs.promises.writeFile(tmpPath, buf);
    await fs.promises.rename(tmpPath, resolved.absPath);

    const newGen = this.lattice.invalidateOnMutation([resolved.canonicalRel]);
    this.shadow.invalidateHostManifestCache();
    this.speculator.onGenerationAdvanced();
    this.trie.upsertFile(resolved.canonicalRel, content);
    this.markov.observe('write_file');

    return {
      path: resolved.canonicalRel,
      bytesWritten: buf.byteLength,
      newGeneration: newGen,
    };
  }

  public async shadowExec(
    options: ShadowExecOptions
  ): Promise<ResolvedToolEnvelope<BlastRadiusReceipt>> {
    this.totalToolRequests++;
    this.markov.observe('verify_cmd');

    const staticRisk = classifyCommandStatic(options.command);
    const canCoalesceVerify =
      (staticRisk.tier === 'VERIFY_SAFE' || staticRisk.tier === 'READ_PURE') &&
      options.keepAlive === undefined;

    if (canCoalesceVerify) {
      const manifest = await this.shadow.computeHostManifest();
      return this.lattice.resolveVerifyCmd(
        {
          kind: 'verify_cmd',
          command: options.command,
          cwd: options.cwd ?? '',
          workspaceManifestHash: manifest.rootMerkleHash,
        },
        () =>
          this.shadow.executeInShadow({
            ...options,
            keepAlive: false,
            precomputedBaseManifest: manifest,
          }),
        false
      );
    }

    const t0 = performance.now();
    const receipt = await this.shadow.executeInShadow(options);
    return {
      result: receipt,
      source: 'direct_execution',
      waitMs: performance.now() - t0,
      savedMsEstimate: 0,
      generation: this.lattice.getGeneration(),
    };
  }

  public previewBlastRadius(shadowId: string): BlastRadiusReceipt {
    return this.shadow.previewBlastRadius(shadowId);
  }

  public async commitShadow(
    shadowId: string,
    options?: CommitShadowOptions
  ): Promise<CommitShadowResult> {
    const res = await this.shadow.commitShadow(shadowId, options);
    return {
      ...res,
      newGeneration: this.lattice.getGeneration(),
    };
  }

  public async rollbackShadow(
    shadowId: string
  ): Promise<{ shadowId: string; rolledBack: boolean }> {
    return this.shadow.rollbackShadow(shadowId);
  }

  public getMetrics(): ForeshadowMetrics {
    const lat = this.lattice.getMetrics();
    const spec = this.speculator.getStats();
    const shd = this.shadow.getStats();

    const cacheableTotal =
      lat.swanCompletedHits +
      lat.swanInFlightCoalescedHits +
      lat.directExecutions;
    const hitRate =
      cacheableTotal === 0
        ? 0
        : Number(
            (
              (lat.swanCompletedHits + lat.swanInFlightCoalescedHits) /
              cacheableTotal
            ).toFixed(4)
          );

    return {
      workspaceGeneration: lat.workspaceGeneration,
      indexedFiles: this.trie.getIndexedFileCount(),
      indexedSymbols: this.trie.getIndexedSymbolCount(),
      reasoningChunksIngested: spec.chunksIngested,
      reasoningCharsParsed: spec.reasoningCharsParsed,
      speculationsDispatched: spec.speculationsDispatched,
      prefetch: spec.prefetch,
      activeSpeculations: spec.activeSpeculations,
      queuedSpeculations: spec.queuedSpeculations,
      bogusEnoentPrevented: spec.bogusEnoentPrevented,
      totalToolRequests: this.totalToolRequests,
      swanCompletedHits: lat.swanCompletedHits,
      swanInFlightCoalescedHits: lat.swanInFlightCoalescedHits,
      directExecutions: lat.directExecutions,
      swanHitRate: hitRate,
      estimatedLatencySavedMs: lat.estimatedLatencySavedMs,
      shadowRunsExecuted: shd.shadowRunsExecuted,
      shadowCommitsSucceeded: shd.shadowCommitsSucceeded,
      shadowRollbacks: shd.shadowRollbacks,
      shadowConflictsPrevented: shd.shadowConflictsPrevented,
      destructiveCommandsIntercepted: shd.destructiveCommandsIntercepted,
      markovMatrix: this.markov.exportMatrix(),
    };
  }

  public async close(): Promise<void> {
    await this.speculator.close();
    await this.shadow.disposeAll();
  }
}
