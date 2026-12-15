'use strict';

// A retrieval experiment only. No API requests, no provider credentials and no
// hidden labels passed to the history buffer or the keyword selection routine.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createReadStream, readFileSync } = require('node:fs');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');
const { SessionHistory } = require('../../desktop/context.cjs');

const revision = '98d7416c24c778c2fee6e6f3006e7a073259d48f';
const datasets = {
  oracle: ['longmemeval_oracle.json', 15388478, '821a2034d219ab45846873dd14c14f12cfe7776e73527a483f9dac095d38620c'],
  s: ['longmemeval_s_cleaned.json', 277383467, 'd6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442'],
};

// A deliberately simple proxy for a model choosing lookup arguments. Use
// ONLY the latest question, with no corpus statistics, tuning or extra retries.
const stop = new Set(('the and for with from you your that this was were are had have has does did can could ' +
  'would should how what where why when which who whose whom than there here they their any some all ' +
  'not one two about into between before after tell remember recall think mention mentioned said asked ' +
  'conversation conversations previous earlier last first recently most more many much often long ago').split(' '));
function keywords(question) {
  const words = question.match(/[\p{L}\p{N}]+/gu) || [];
  const terms = [...new Set(words.filter(s => s.length <= 128 && (/\d/.test(s) ||
    (s.length >= 3 && !stop.has(s.toLowerCase())))))];
  return terms.sort((a, b) => b.length - a.length).slice(0, 6);
}

// Session boundaries are preserved while pairing. The resulting pairs are
// replayed as a single synthetic API task. Never stitch two speakers across
// separate sessions. Message positions are only used to score after replay.
function replay(question, sessions, legacy = false) {
  const history = new SessionHistory(legacy ? { maxPairs: 48, maxChars: 128000 } : {}), pairs = [], retained = [];
  const pieces = new Map();
  const position = (session, index) => session + '/' + index;
  for (const [sid, session] of sessions.entries()) {
    for (let k = 0; k + 1 < session.length; k++) {
      const user = session[k], assistant = session[k + 1];
      if (user.role !== 'user' || assistant.role !== 'assistant') continue;
      const pair = [position(sid, k), position(sid, k + 1)];
      const { evicted, oversized } = history.remember(history.live, user.content, assistant.content);
      pairs.push(pair);
      if (!oversized) {
        retained.push(pair);
        retained.splice(0, evicted);
      }
      k++;
    }
  }
  assert.equal(retained.length, history.count);
  const visible = history.live.length;
  const hot = new Set(retained.slice(retained.length - visible).flat());
  const terms = history.archived ? keywords(question) : [];
  let fetched = 0, chars = 0;
  for (const query of terms) {
    const result = history.recall(visible, { query });
    if (!result) continue;
    fetched++;
    chars += result.content.length;
    const key = pairs[result.turn - 1][result.part === 'answer' ? 1 : 0];
    assert(!hot.has(key));
    // Multiple keywords may retrieve the same utterance. Mark that utterance
    // complete only if one actual lookup returned its full text.
    pieces.set(key, pieces.get(key) || (result.offset === 0 && result.content.length === result.totalChars));
  }
  const ranked = new Map(), usage = { top1Chars: 0, top3Chars: 0, top1Calls: 0, top3Calls: 0 };
  let topicLookups = 0, topicChars = 0;
  const topic = question.slice(0, 512).replace(/[\uD800-\uDBFF]$/, '');
  for (let rank = 1; history.archived && rank <= 6; rank++) {
    topicLookups++;
    if (rank === 1) usage.top1Calls++;
    if (rank <= 3) usage.top3Calls++;
    const result = history.recall(visible, { topic, rank });
    if (!result) break;
    const key = pairs[result.turn - 1][result.part === 'answer' ? 1 : 0];
    assert(!hot.has(key) && !ranked.has(key));
    ranked.set(key, result.offset === 0 && result.content.length === result.totalChars);
    topicChars += result.content.length;
    if (rank === 1) usage.top1Chars += result.content.length;
    if (rank <= 3) usage.top3Chars += result.content.length;
  }
  const full = k => new Set([...hot, ...[...ranked].slice(0, k).filter(([, complete]) => complete).map(([key]) => key)]);
  return {
    paired: pairs.length, lookups: terms.length, fetched, chars,
    topicLookups, topicFetched: ranked.size, topicChars, usage,
    last6: new Set(pairs.slice(-6).flat()), hot,
    recall: new Set([...hot, ...pieces.keys()]),
    complete: new Set([...hot, ...[...pieces].filter(([, full]) => full).map(([key]) => key)]),
    topic: new Set([...hot, ...ranked.keys()]),
    top1: full(1), top3: full(3), topicComplete: full(6),
    retained: new Set(retained.flat()),
  };
}

function measure() {
  const counts = { total: 0, abstentions: 0, noLabels: 0, scored: 0, evidence: 0,
    messages: 0, paired: 0, lookups: 0, fetched: 0, chars: 0, topicLookups: 0, topicFetched: 0, topicChars: 0,
    top1Chars: 0, top3Chars: 0, top1Calls: 0, top3Calls: 0 };
  const strategies = Object.fromEntries(['last6', 'hot', 'recall', 'complete', 'topic', 'top1', 'top3', 'topicComplete', 'retained']
    .map(key => [key, { any: 0, all: 0, messages: 0 }]));
  return {
    add(row, legacy = false) {
      // Strip all fields except the query and ordered, role-tagged text.
      const sessions = row.haystack_sessions.map(s => s.map(({ role, content }) => ({ role, content })));
      const result = replay(row.question, sessions, legacy);
      counts.total++;
      // No annotations are referenced before the lookup plan is exhausted.
      if (row.question_id.endsWith('_abs')) { counts.abstentions++; return; }
      const marked = [];
      for (const [sid, s] of row.haystack_sessions.entries()) {
        for (const [index, m] of s.entries()) if (m.has_answer === true) marked.push(sid + '/' + index);
      }
      if (!marked.length) { counts.noLabels++; return; }
      counts.scored++;
      counts.evidence += marked.length;
      counts.messages += sessions.reduce((n, s) => n + s.length, 0);
      for (const k of ['paired', 'lookups', 'fetched', 'chars', 'topicLookups', 'topicFetched', 'topicChars']) counts[k] += result[k];
      for (const [k, n] of Object.entries(result.usage)) counts[k] += n;
      for (const [k, stats] of Object.entries(strategies)) {
        const n = marked.filter(pos => result[k].has(pos)).length;
        stats.messages += n;
        if (n) stats.any++;
        if (n === marked.length) stats.all++;
      }
    },
    counts, strategies,
  };
}

async function evaluate(split, input) {
  const [name, size, sha256] = datasets[split];
  const url = 'https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/' + revision + '/' + name;
  let response, done;
  if (input) response = createReadStream(input);
  else {
    const child = spawn(process.platform === 'win32' ? 'curl.exe' : 'curl',
      ['-fsSL', '--proto', '=https', '--max-time', '600', '--max-filesize', String(size), url],
      { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    response = child.stdout;
    done = new Promise(resolve => {
      child.on('error', () => resolve(-1));
      child.on('close', resolve);
    });
  }
  const hash = createHash('sha256');
  let bytes = 0;
  response.on('data', b => { hash.update(b); bytes += b.length; });
  // The two pinned JSON arrays put every row in a four-space-indented
  // top-level object. Stream one record at a time, even for the S split.
  const score = measure(), legacy = measure();
  let lines;
  const stream = createInterface({ input: response, crlfDelay: Infinity });
  for await (const line of stream) {
    if (line === '    {') lines = [];
    if (!lines) continue;
    if (line === '    },' || line === '    }') {
      lines.push('}');
      const row = JSON.parse(lines.join('\n'));
      score.add(row);
      legacy.add(row, true);
      lines = undefined;
    } else lines.push(line);
  }
  if (done) assert.equal(await done, 0, 'Official download failed. Retry or use --input with the pinned JSON file.');
  assert.equal(bytes, size);
  assert.equal(hash.digest('hex'), sha256);
  assert.equal(score.counts.total, 500);
  return { split, url, sha256, counts: score.counts, strategies: score.strategies,
    legacy48: { counts: legacy.counts, strategies: legacy.strategies } };
}

async function main() {
  const args = process.argv.slice(2);
  const split = args.includes('--s') ? 's' : 'oracle';
  const input = args.includes('--input') ? args[args.indexOf('--input') + 1] : undefined;
  const result = await evaluate(split, input);
  if (args.includes('--check')) {
    assert.deepEqual(result, JSON.parse(readFileSync(path.join(__dirname, split + '.json'), 'utf8')));
  }
  console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { keywords, replay, measure };
