import { StringDecoder } from 'node:string_decoder';
import { ReasoningDeltaEvent, ReasoningFormat } from '../types.js';

export type SseFrameObserver = (frame: Record<string, unknown> | '[DONE]') => void;

const OPEN_THINK = '<think>';
const CLOSE_THINK = '</think>';

function longestSuffixMatchingPrefix(candidate: string, target: string): string {
  const maxLen = Math.min(candidate.length, target.length - 1);
  for (let len = maxLen; len >= 1; len--) {
    const suffix = candidate.slice(candidate.length - len);
    if (target.startsWith(suffix)) {
      return suffix;
    }
  }
  return '';
}

/**
 * Split-safe KMP prefix Finite-State Automaton for `<think>...</think>` inline reasoning tags.
 * Handles tags split across arbitrary 1-byte chunk boundaries without leaking tag fragments
 * or dropping interior `<` characters.
 */
class InlineThinkTagAutomaton {
  private insideThink = false;
  private tagBuffer = '';

  public process(text: string): string {
    if (text.length === 0) {
      return '';
    }

    let emitted = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const candidate = this.tagBuffer + ch;

      if (!this.insideThink) {
        if (candidate === OPEN_THINK) {
          this.insideThink = true;
          this.tagBuffer = '';
        } else if (OPEN_THINK.startsWith(candidate)) {
          this.tagBuffer = candidate;
        } else {
          this.tagBuffer = longestSuffixMatchingPrefix(candidate, OPEN_THINK);
        }
      } else {
        if (candidate === CLOSE_THINK) {
          this.insideThink = false;
          this.tagBuffer = '';
        } else if (CLOSE_THINK.startsWith(candidate)) {
          this.tagBuffer = candidate;
        } else {
          const nextPrefix = longestSuffixMatchingPrefix(candidate, CLOSE_THINK);
          emitted += candidate.slice(0, candidate.length - nextPrefix.length);
          this.tagBuffer = nextPrefix;
        }
      }
    }

    return emitted;
  }

  public flush(): string {
    if (this.insideThink && this.tagBuffer.length > 0) {
      const leftover = this.tagBuffer;
      this.tagBuffer = '';
      return leftover;
    }
    this.tagBuffer = '';
    return '';
  }

  public isInsideThink(): boolean {
    return this.insideThink;
  }

  public reset(): void {
    this.insideThink = false;
    this.tagBuffer = '';
  }
}

/**
 * Multi-format live SSE & inline reasoning token parser supporting all 4 major 2026 formats:
 * 1. DeepSeek / OpenAI-compatible `choices[].delta.reasoning_content` (and `delta.reasoning`)
 * 2. Open-weights inline `<think>...</think>` streaming tags (in SSE `delta.content` or raw text)
 * 3. Anthropic `content_block_delta` (`delta.type === "thinking_delta"`)
 * 4. OpenAI Responses API reasoning deltas (`response.reasoning_summary_text.delta` / `response.reasoning_text.delta`)
 */
export class ReasoningStreamParser {
  private decoder = new StringDecoder('utf8');
  private mode: 'auto' | 'sse' | 'inline' = 'auto';
  private autoProbeBuffer = '';
  private sseLineBuffer = '';
  private inlineAutomaton = new InlineThinkTagAutomaton();

  constructor(
    initialMode: 'auto' | 'sse' | 'inline' = 'auto',
    private readonly observeFrame?: SseFrameObserver
  ) {
    this.mode = initialMode;
  }

  public feed(chunk: string | Buffer): ReasoningDeltaEvent[] {
    const text =
      typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    if (text.length === 0) {
      return [];
    }

    if (this.mode === 'sse') {
      return this.processSseText(text);
    }
    if (this.mode === 'inline') {
      return this.processRawInlineText(text);
    }

    // Auto-detect SSE vs raw inline text even on 1-byte chunks
    this.autoProbeBuffer += text;
    const probeTrimmed = this.autoProbeBuffer.replace(/^[\r\n]+/, '');
    if (probeTrimmed.length === 0) {
      return [];
    }

    const ssePrefixes = ['data:', 'event:', ':', 'id:', 'retry:'];
    const confirmedSse = ssePrefixes.some((p) => probeTrimmed.startsWith(p));
    if (confirmedSse) {
      this.mode = 'sse';
      const buffered = this.autoProbeBuffer;
      this.autoProbeBuffer = '';
      return this.processSseText(buffered);
    }

    const couldStillBeSse = ssePrefixes.some((p) => p.startsWith(probeTrimmed));
    if (couldStillBeSse) {
      return [];
    }

    this.mode = 'inline';
    const buffered = this.autoProbeBuffer;
    this.autoProbeBuffer = '';
    return this.processRawInlineText(buffered);
  }

  public feedSseChunk(chunk: string | Buffer): ReasoningDeltaEvent[] {
    this.mode = 'sse';
    const text =
      typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    return this.processSseText(text);
  }

  public feedInlineChunk(chunk: string | Buffer): ReasoningDeltaEvent[] {
    this.mode = 'inline';
    const text =
      typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    return this.processRawInlineText(text);
  }

  public flush(): ReasoningDeltaEvent[] {
    const events: ReasoningDeltaEvent[] = [];
    const remainingUtf8 = this.decoder.end();
    if (remainingUtf8.length > 0) {
      events.push(...this.feed(remainingUtf8));
    }

    if (this.autoProbeBuffer.length > 0) {
      const pending = this.autoProbeBuffer;
      this.autoProbeBuffer = '';
      events.push(...this.processRawInlineText(pending));
    }

    if (this.mode === 'sse' && this.sseLineBuffer.trim().length > 0) {
      const trailingLine = this.sseLineBuffer;
      this.sseLineBuffer = '';
      this.parseSseLine(trailingLine, events);
    }

    const leftoverThink = this.inlineAutomaton.flush();
    if (leftoverThink.length > 0) {
      events.push({
        format: 'inline_think_tag',
        delta: leftoverThink,
        timestampMs: Date.now(),
      });
    }

    return events;
  }

  public reset(mode: 'auto' | 'sse' | 'inline' = 'auto'): void {
    this.decoder = new StringDecoder('utf8');
    this.mode = mode;
    this.autoProbeBuffer = '';
    this.sseLineBuffer = '';
    this.inlineAutomaton.reset();
  }

  private processRawInlineText(text: string): ReasoningDeltaEvent[] {
    const extracted = this.inlineAutomaton.process(text);
    if (extracted.length === 0) {
      return [];
    }
    return [
      {
        format: 'inline_think_tag',
        delta: extracted,
        timestampMs: Date.now(),
      },
    ];
  }

  private processSseText(text: string): ReasoningDeltaEvent[] {
    this.sseLineBuffer += text;
    const events: ReasoningDeltaEvent[] = [];

    let newlineIdx = this.sseLineBuffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const rawLine = this.sseLineBuffer.slice(0, newlineIdx).replace(/\r$/, '');
      this.sseLineBuffer = this.sseLineBuffer.slice(newlineIdx + 1);
      this.parseSseLine(rawLine, events);
      newlineIdx = this.sseLineBuffer.indexOf('\n');
    }

    return events;
  }

  private parseSseLine(line: string, outEvents: ReasoningDeltaEvent[]): void {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) {
      return;
    }
    const payloadStr = trimmed.slice(5).trim();
    if (payloadStr === '') return;
    if (payloadStr === '[DONE]') {
      this.observeFrame?.('[DONE]');
      return;
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadStr) as Record<string, unknown>;
    } catch {
      return;
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
    // The proxy observer inspects this already-decoded frame synchronously.
    this.observeFrame?.(payload);
    const now = Date.now();

    // Format 1 & 2: OpenAI / DeepSeek Chat Completions (`choices[].delta`)
    if (Array.isArray(payload.choices)) {
      for (const choice of payload.choices) {
        if (!choice || typeof choice !== 'object') continue;
        const delta = (choice as Record<string, unknown>).delta;
        if (!delta || typeof delta !== 'object') continue;
        const deltaObj = delta as Record<string, unknown>;

        const reasoningContent =
          typeof deltaObj.reasoning_content === 'string'
            ? deltaObj.reasoning_content
            : typeof deltaObj.reasoning === 'string'
              ? deltaObj.reasoning
              : null;

        if (reasoningContent && reasoningContent.length > 0) {
          outEvents.push({
            format: 'openai_reasoning_content',
            delta: reasoningContent,
            timestampMs: now,
          });
        }

        if (typeof deltaObj.content === 'string' && deltaObj.content.length > 0) {
          const inlineExtracted = this.inlineAutomaton.process(deltaObj.content);
          if (inlineExtracted.length > 0) {
            outEvents.push({
              format: 'inline_think_tag',
              delta: inlineExtracted,
              timestampMs: now,
            });
          }
        }
      }
    }

    // Format 3: Anthropic `content_block_delta` -> `thinking_delta`
    if (
      payload.type === 'content_block_delta' &&
      payload.delta &&
      typeof payload.delta === 'object'
    ) {
      const deltaObj = payload.delta as Record<string, unknown>;
      if (
        deltaObj.type === 'thinking_delta' &&
        typeof deltaObj.thinking === 'string' &&
        deltaObj.thinking.length > 0
      ) {
        outEvents.push({
          format: 'anthropic_thinking_delta',
          delta: deltaObj.thinking,
          timestampMs: now,
        });
      } else if (
        deltaObj.type === 'text_delta' &&
        typeof deltaObj.text === 'string' &&
        deltaObj.text.length > 0
      ) {
        const inlineExtracted = this.inlineAutomaton.process(deltaObj.text);
        if (inlineExtracted.length > 0) {
          outEvents.push({
            format: 'inline_think_tag',
            delta: inlineExtracted,
            timestampMs: now,
          });
        }
      }
    }

    // Format 4: OpenAI Responses API reasoning summary / reasoning text deltas
    if (
      (payload.type === 'response.reasoning_summary_text.delta' ||
        payload.type === 'response.reasoning_text.delta') &&
      typeof payload.delta === 'string' &&
      payload.delta.length > 0
    ) {
      outEvents.push({
        format: 'openai_responses_summary',
        delta: payload.delta,
        timestampMs: now,
      });
    }
  }
}

export function detectFormatLabel(format: ReasoningFormat): string {
  return format;
}
