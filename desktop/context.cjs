'use strict';

const { DEFAULT_BUDGET, format } = require('./providers.cjs');
const MAX_RESULT = 12000;
const MAX_LINES = 160;
const OMITTED = '{"notice":"Truncated. Request a narrower range."}';

// Preserve JSON structure, including the line numbers of the part actually sent.
function largestPrefix(size, limit, render) {
  let low = 1, high = size, best;
  while (low <= high) {
    const n = Math.floor((low + high) / 2);
    const candidate = JSON.stringify(render(n));
    if (candidate.length > limit) high = n - 1;
    else { best = candidate; low = n + 1; }
  }
  return best;
}

function clip(text, limit = MAX_RESULT) {
  if (limit <= OMITTED.length) return OMITTED;
  let result;
  try { result = JSON.parse(text); } catch { return text.length > limit ? OMITTED : text; }
  if (typeof result?.content === 'string' && result.startLine > 0) {
    if (text.length <= limit && result.endLine - result.startLine < MAX_LINES) return text;
    const body = result.content;
    const offsets = [];
    let index = 0;
    while (index < body.length && offsets.length < MAX_LINES) {
      const end = body.indexOf('\n', index);
      index = end < 0 ? body.length : end + 1;
      offsets.push(index);
    }
    const render = (content, lines, partialLine) => ({
      ...result, content, byteLength: Buffer.byteLength(content), endLine: result.startLine + lines - 1,
      isTruncated: true, partialLine, nextStartLine: partialLine ? result.startLine : result.startLine + lines,
      notice: partialLine ? 'Truncated inside a long line.' : 'Truncated. Continue with nextStartLine.',
    });
    const whole = largestPrefix(offsets.length, limit, n =>
      render(body.slice(0, offsets[n - 1]), n, result.partialLine === true));
    if (whole) return whole;
    // Extremely long lines have no line boundary inside the budget. Keep code points intact.
    const chars = Array.from(body.slice(0, limit + 1));
    return largestPrefix(chars.length, limit, n => render(chars.slice(0, n).join(''), 1, true)) || OMITTED;
  }
  if (text.length <= limit) return text;
  const field = Array.isArray(result?.matches) ? 'matches' : 'entries';
  if (!Array.isArray(result?.[field])) return OMITTED;
  const rows = result[field];
  return largestPrefix(rows.length, limit, n => ({ ...result, [field]: rows.slice(0, n),
    isTruncated: true, notice: 'Truncated. Narrow the search or directory.' })) || OMITTED;
}

function normalizeArgs(name, raw) {
  let args;
  try { args = JSON.parse(raw); } catch { return; }
  if (!args || typeof args !== 'object' || Array.isArray(args)) return;
  if (args.path !== undefined && typeof args.path !== 'string') return;
  if (name === 'read_file') {
    if (!args.path) return;
    const { startLine = 1, endLine } = args;
    if (!Number.isSafeInteger(startLine) || startLine < 1 ||
        (endLine !== undefined && (!Number.isSafeInteger(endLine) || endLine < startLine))) return;
    args.startLine = startLine;
  }
  // Tool arguments are flat. Order is irrelevant to the same-batch identity.
  return Object.fromEntries(Object.keys(args).sort().map(k => [k, args[k]]));
}

class TurnContext {
  constructor(settings, system, history, user) {
    this.settings = settings;
    this.system = { role: 'system', content: system };
    this.history = history.slice();
    this.current = [user];
    this.latest = new Map();
    this.rawChars = 0;
    this.start = performance.now();
    this.stats = { type: 'context', requests: 0, payloadBytes: 0, peakChars: 0,
      historyDropped: 0, deduplicated: 0, cacheHits: 0 };
  }

  result(id, key, { text, failed, source }) {
    const prior = !failed && this.latest.get(key);
    if (prior) {
      if (prior.text === text) {
        prior.message.content = '{"notice":"Duplicate. See latest result."}';
        this.stats.deduplicated++;
      } else prior.message.content = '{"notice":"Superseded. Use latest result."}';
    } else if (failed && this.latest.has(key)) {
      this.latest.get(key).message.content = '{"notice":"Superseded. Latest read failed."}';
      this.latest.delete(key);
    }
    if (source === 'swan_completed_hit' || source === 'swan_inflight_coalesced') this.stats.cacheHits++;
    const message = { role: 'tool', tool_call_id: id, content: clip(text), failed };
    this.rawChars += text.length;
    this.current.push(message);
    if (!failed) this.latest.set(key, { text, message });
  }

  // Serialize the actual native request, including schemas and JSON escaping.
  // Never split an assistant call from its responses or truncate the user's prompt.
  payload(tools) {
    const limit = this.settings.contextBudget ?? DEFAULT_BUDGET;
    const serialize = () => JSON.stringify(format(this.settings, [
      this.system, ...this.history.flat(), ...this.current,
    ], tools));
    let body = serialize();
    while (body.length > limit && this.history.length) {
      this.history.shift();
      this.stats.historyDropped++;
      body = serialize();
    }
    for (const m of this.current) {
      if (body.length <= limit) break;
      if (m.role !== 'tool' || m.failed || m.content.length <= OMITTED.length) continue;
      m.content = clip(m.content, m.content.length - (body.length - limit));
      body = serialize();
    }
    if (body.length > limit) throw new Error('当前请求超过上下文预算，请缩短提问或提高预算。');
    this.stats.requests++;
    this.stats.payloadBytes += Buffer.byteLength(body);
    this.stats.peakChars = Math.max(body.length, this.stats.peakChars);
    return body;
  }

  summary() {
    const toolChars = this.current.reduce((n, m) => n + (m.role === 'tool' ? m.content.length : 0), 0);
    return { ...this.stats, elapsedMs: Math.round(performance.now() - this.start),
      toolChars, trimmedChars: Math.max(0, this.rawChars - toolChars) };
  }
}

module.exports = { TurnContext, clip, normalizeArgs };
