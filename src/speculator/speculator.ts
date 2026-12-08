import { GroundedEntity, ReasoningDeltaEvent } from '../types.js';
import { MarkovPredictor } from './markov-predictor.js';
import { ReasoningStreamParser } from './stream-parser.js';
import { WorkspaceTrie } from './workspace-trie.js';

export interface SpeculativeCallbacks {
  onPrefetchReadFile: (canonicalPath: string, reason: string) => Promise<void>;
  onPrefetchListDir: (canonicalDir: string, reason: string) => Promise<void>;
  onPrefetchGrep: (pattern: string, canonicalDir: string, reason: string) => Promise<void>;
  onPrefetchVerifyCmd?: (command: string, reason: string) => Promise<void>;
}

export interface ThinkingSpeculatorOptions {
  maxConcurrentSpeculations?: number;
  defaultVerifyCommand?: string;
}

const BOUNDARY_CHARS = /[\s`'",.;:!?()[\]{}<>]/;

/**
 * Workspace-Grounded Streaming Thinking-Token Speculator.
 * Debounces live reasoning deltas onto token boundaries, grounds file & symbol entities
 * against `WorkspaceTrie`, consults `MarkovPredictor`, and schedules wide SWAN prefetches
 * within a bounded concurrency budget.
 */
export class ThinkingSpeculator {
  public readonly trie: WorkspaceTrie;
  public readonly markov: MarkovPredictor;
  private readonly callbacks: SpeculativeCallbacks;
  private readonly maxConcurrent: number;
  private defaultVerifyCommand?: string;

  private readonly parsers = new Map<string, ReasoningStreamParser>();
  private readonly streamWindows = new Map<string, string>();
  private activeTasks = 0;
  private readonly pendingQueue: Array<() => Promise<void>> = [];
  private dispatchedKeys = new Set<string>();

  private chunksIngested = 0;
  private reasoningCharsParsed = 0;
  private speculationsDispatched = 0;

  constructor(
    trie: WorkspaceTrie,
    markov: MarkovPredictor,
    callbacks: SpeculativeCallbacks,
    options: ThinkingSpeculatorOptions = {}
  ) {
    this.trie = trie;
    this.markov = markov;
    this.callbacks = callbacks;
    this.maxConcurrent = options.maxConcurrentSpeculations ?? 4;
    this.defaultVerifyCommand = options.defaultVerifyCommand;
  }

  public setDefaultVerifyCommand(cmd: string | undefined): void {
    this.defaultVerifyCommand = cmd;
  }

  /**
   * Resets deduplication keys whenever `workspaceGeneration` advances so updated files
   * can be re-prefetched cleanly at the new generation.
   */
  public onGenerationAdvanced(): void {
    this.dispatchedKeys.clear();
  }

  public getStats(): {
    chunksIngested: number;
    reasoningCharsParsed: number;
    speculationsDispatched: number;
    bogusEnoentPrevented: number;
  } {
    return {
      chunksIngested: this.chunksIngested,
      reasoningCharsParsed: this.reasoningCharsParsed,
      speculationsDispatched: this.speculationsDispatched,
      bogusEnoentPrevented: this.trie.getBogusPreventedCount(),
    };
  }

  /**
   * Ingests a raw SSE or inline `<think>` chunk for a given stream session.
   */
  public ingestChunk(
    streamId: string,
    chunk: string | Buffer,
    mode: 'auto' | 'sse' | 'inline' = 'auto'
  ): ReasoningDeltaEvent[] {
    this.chunksIngested++;
    let parser = this.parsers.get(streamId);
    if (!parser) {
      parser = new ReasoningStreamParser(mode);
      this.parsers.set(streamId, parser);
    }

    const events =
      mode === 'sse'
        ? parser.feedSseChunk(chunk)
        : mode === 'inline'
          ? parser.feedInlineChunk(chunk)
          : parser.feed(chunk);

    if (events.length > 0) {
      let combinedDelta = '';
      for (const ev of events) {
        combinedDelta += ev.delta;
      }
      this.reasoningCharsParsed += combinedDelta.length;
      this.processReasoningDelta(streamId, combinedDelta, false);
    }

    return events;
  }

  public flushStream(streamId: string): ReasoningDeltaEvent[] {
    const parser = this.parsers.get(streamId);
    const events = parser ? parser.flush() : [];
    let combined = '';
    for (const ev of events) {
      combined += ev.delta;
    }
    this.reasoningCharsParsed += combined.length;
    this.processReasoningDelta(streamId, combined, true);
    this.parsers.delete(streamId);
    this.streamWindows.delete(streamId);
    return events;
  }

  /**
   * Triggered after a real `grep_search` completes: uses Markov posterior P(read_file | grep_search)
   * to prefetch full wide buffers of top matched files.
   */
  public onGrepCompleted(topMatchedFiles: string[]): void {
    const readProb = this.markov.probability('grep_search', 'read_file');
    if (readProb < 0.25) return;

    for (const relPath of topMatchedFiles.slice(0, 3)) {
      this.scheduleOnce(`read:${relPath}`, () =>
        this.callbacks.onPrefetchReadFile(relPath, 'markov:grep->read_file')
      );
    }
  }

  private processReasoningDelta(
    streamId: string,
    delta: string,
    isFlush: boolean
  ): void {
    const prev = this.streamWindows.get(streamId) ?? '';
    const updated = prev + delta;

    // Keep sliding window bounded to last 600 chars while only analyzing up to last token boundary
    let analyzable = updated;
    let remainder = '';
    if (!isFlush && updated.length > 0) {
      let splitIdx = -1;
      for (let i = updated.length - 1; i >= 0; i--) {
        if (BOUNDARY_CHARS.test(updated[i])) {
          splitIdx = i + 1;
          break;
        }
      }
      if (splitIdx === -1) {
        this.streamWindows.set(streamId, updated.slice(-600));
        return;
      }
      analyzable = updated.slice(0, splitIdx);
      remainder = updated.slice(Math.max(0, splitIdx - 120));
    }

    this.streamWindows.set(streamId, remainder.slice(-600));
    if (analyzable.trim().length === 0) {
      return;
    }

    // 1. Ground mentioned workspace files & exported symbols -> dispatch Wide Read & Parent Dir Listing
    const entities: GroundedEntity[] = this.trie.extractEntitiesFromText(analyzable);
    for (const entity of entities) {
      this.scheduleOnce(`read:${entity.canonicalPath}`, () =>
        this.callbacks.onPrefetchReadFile(
          entity.canonicalPath,
          `speculator:${entity.matchKind}(${entity.rawToken})`
        )
      );

      // Also prefetch wide workspace directory tree if Markov predicts directory exploration
      if (
        this.markov.probability(this.markov.getCurrentState(), 'list_dir') >= 0.15
      ) {
        this.scheduleOnce('listdir:', () =>
          this.callbacks.onPrefetchListDir('', 'speculator:wide_workspace_tree')
        );
      }

      // If an exported symbol was mentioned, also prefetch a wide untruncated grep on that symbol stem!
      if (entity.symbolName && entity.symbolName.length >= 4) {
        const stem = entity.symbolName.slice(0, Math.min(entity.symbolName.length, 8));
        this.scheduleOnce(`grep:${stem.toLowerCase()}`, () =>
          this.callbacks.onPrefetchGrep(stem, '', `speculator:symbol_grep(${stem})`)
        );
      }
    }

    // 2. Detect explicit directory exploration intent ("inspect project structure", "list files in src")
    if (/\b(?:directory|structure|layout|list files|explore|folder)\b/i.test(analyzable)) {
      this.scheduleOnce('listdir:', () =>
        this.callbacks.onPrefetchListDir('', 'speculator:dir_intent')
      );
    }

    // 3. Detect explicit search/grep intent ("search for `foo`" / "grep verify")
    const grepIntent =
      /\b(?:grep|search(?:\s+for)?|find\s+usages?\s+of|look\s+for)\s+[`"']([A-Za-z0-9_.-]{3,40})[`"']/i.exec(
        analyzable
      );
    if (grepIntent) {
      const term = grepIntent[1];
      this.scheduleOnce(`grep:${term.toLowerCase()}`, () =>
        this.callbacks.onPrefetchGrep(term, '', `speculator:grep_intent(${term})`)
      );
    }

    // 4. Detect verification/test command intent in reasoning stream + Markov write->verify prior
    if (this.callbacks.onPrefetchVerifyCmd) {
      const explicitCmdMatch =
        /`((?:npm\s+test|npm\s+run\s+test|node\s+--test[^\r\n`]*|npx\s+tsc[^\r\n`]*|pytest[^\r\n`]*))`/i.exec(
          analyzable
        );
      const mentionsTestIntent =
        /\b(?:run\s+(?:the\s+)?tests?|verify\s+(?:the\s+)?(?:fix|patch)|execute\s+test\s+suite|npm\s+test|node\s+--test)\b/i.test(
          analyzable
        );

      const cmdToRun = explicitCmdMatch?.[1]?.trim() ?? (mentionsTestIntent ? this.defaultVerifyCommand : undefined);
      if (cmdToRun) {
        const verifyProb = this.markov.probability(
          this.markov.getCurrentState(),
          'verify_cmd'
        );
        if (explicitCmdMatch || verifyProb >= 0.08) {
          this.scheduleOnce(`verify:${cmdToRun}`, () =>
            this.callbacks.onPrefetchVerifyCmd!(
              cmdToRun,
              `speculator:verify_cmd(${cmdToRun})`
            )
          );
        }
      }
    }
  }

  private scheduleOnce(dedupKey: string, taskFactory: () => Promise<void>): void {
    if (this.dispatchedKeys.has(dedupKey)) {
      return;
    }
    this.dispatchedKeys.add(dedupKey);
    this.speculationsDispatched++;

    const run = async (): Promise<void> => {
      this.activeTasks++;
      try {
        await taskFactory();
      } catch {
        // Speculative failures are silent by design and never surface bogus errors to the agent
      } finally {
        this.activeTasks--;
        this.pumpQueue();
      }
    };

    if (this.activeTasks < this.maxConcurrent) {
      void run();
    } else {
      this.pendingQueue.push(run);
    }
  }

  private pumpQueue(): void {
    while (this.activeTasks < this.maxConcurrent && this.pendingQueue.length > 0) {
      const next = this.pendingQueue.shift()!;
      void next();
    }
  }
}
