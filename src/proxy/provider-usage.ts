import type { SseFrameObserver } from '../speculator/stream-parser.js';

/** Counts for SSE responses observed by one proxy. null means no count was reported. */
export interface ProviderUsage {
  activeStreams: number;
  completedStreams: number;
  reportedStreams: number;
  missingUsageStreams: number;
  interruptedStreams: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cachedInputReportedStreams: number;
}

interface Counts {
  input: number;
  output: number;
  cached: number | null;
}

function tokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function counts(raw: unknown, format: 'chat' | 'responses'): Counts | null {
  if (!raw || typeof raw !== 'object') return null;
  const usage = raw as Record<string, unknown>;
  const chat = format === 'chat';
  const input = chat ? usage.prompt_tokens : usage.input_tokens;
  const output = chat ? usage.completion_tokens : usage.output_tokens;
  if (!tokenCount(input) || !tokenCount(output)) return null;
  const details = chat ? usage.prompt_tokens_details : usage.input_tokens_details;
  const cached = (details as { cached_tokens?: unknown } | undefined)?.cached_tokens;
  return { input, output, cached: tokenCount(cached) && cached <= input ? cached : null };
}

/**
 * One short-lived observer per forwarded SSE response. It holds numeric totals
 * only. Repeated cumulative usage chunks replace the candidate, never add to it.
 */
export class ProviderUsageMeter {
  private readonly totals: ProviderUsage = {
    activeStreams: 0, completedStreams: 0, reportedStreams: 0, missingUsageStreams: 0,
    interruptedStreams: 0, inputTokens: null, outputTokens: null,
    cachedInputTokens: null, cachedInputReportedStreams: 0,
  };

  public snapshot(): ProviderUsage {
    return { ...this.totals };
  }

  public begin(): { observe: SseFrameObserver; finish: (complete: boolean) => void } {
    const totals = this.totals;
    totals.activeStreams++;
    let terminal = false;
    let failed = false;
    let settled = false;
    let candidate: Counts | null = null;
    const observe: SseFrameObserver = frame => {
      if (settled || terminal || failed) return;
      if (frame === '[DONE]') {
        terminal = true;
      } else if (frame.type === 'response.completed') {
        const response = frame.response as { usage?: unknown; status?: unknown } | undefined;
        candidate = counts(response?.usage, 'responses');
        failed = response?.status !== undefined && response.status !== 'completed';
        terminal = true;
      } else if (frame.type === 'response.failed' || frame.type === 'response.incomplete' ||
                 frame.type === 'error' || frame.error) {
        failed = true;
      } else if (Array.isArray(frame.choices) || frame.usage !== undefined) {
        candidate = counts(frame.usage, 'chat');
      }
    };
    const finish = (complete: boolean): void => {
      if (settled) return;
      settled = true;
      totals.activeStreams--;
      if (!complete || failed || !terminal) {
        totals.interruptedStreams++;
        return;
      }
      totals.completedStreams++;
      if (!candidate) {
        totals.missingUsageStreams++;
        return;
      }
      totals.reportedStreams++;
      totals.inputTokens = (totals.inputTokens ?? 0) + candidate.input;
      totals.outputTokens = (totals.outputTokens ?? 0) + candidate.output;
      if (candidate.cached !== null) {
        totals.cachedInputReportedStreams++;
        totals.cachedInputTokens = (totals.cachedInputTokens ?? 0) + candidate.cached;
      }
    };
    return { observe, finish };
  }
}
