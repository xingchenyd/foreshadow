'use strict';
// Project-local retrieval replay. No model, simulated cost, timing or corpus-wide training.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const digest = value => createHash('sha256').update(value).digest('hex');
const sizes = [3500, 5600];
const baseline = '917577ff942c0f02220de9d2bae9335ded9b5e8c';
const fields = ['all', 'any', 'highlight', 'chars', 'bytes', 'paragraphs'];
const report = path.resolve(__dirname, '../../docs/grounding.json');

function columns() {
  return ['queries', 'highlighted', ...sizes.flatMap(b =>
    ['window', 'current'].flatMap(v => fields.map(f => [b, v, f].join('.'))))];
}

function evaluate({documents, turns}, module, budget) {
  const perFile = Math.floor(budget / documents.length);
  const indexes = documents.map(text => text.length >= 32000 ? module.buildIndex(text) : null);
  let all = 0, any = 0, highlight = 0, chars = 0, bytes = 0, paragraphs = 0;
  for (const {query, references, highlights} of turns) {
    const found = documents.map((text, doc) => {
      const entry = module.selectEvidence({query, text, budget: perFile}, indexes[doc]);
      let end = 0;
      for (const span of entry.spans) {
        assert(Number.isInteger(span.offset) && span.offset >= end && span.text.length > 0);
        end = span.offset + span.text.length;
        assert(end <= text.length);
        assert.equal(text.slice(span.offset, end), span.text);
      }
      assert.equal(entry.text, entry.spans.map(s => s.text).join('\n\n'));
      assert(entry.text.length <= perFile);
      chars += entry.text.length;
      bytes += Buffer.byteLength(JSON.stringify(entry.spans));
      return entry;
    });
    const hit = ([i, p]) => found[i].spans.some(span => span.text.includes(p));
    all += Number(references.some(set => set.every(hit)));
    any += Number(references.some(set => set.some(hit)));
    highlight += Number(highlights.some(p => hit([0, p])));
    paragraphs += Number(found.some(x => x.paragraphs));
  }
  return [all, any, highlight, chars, bytes, paragraphs];
}

function collect(data, before, after) {
  const out = {};
  for (const key of ['qasper', 'dialogues']) {
    const rows = {};
    for (const example of data[key]) {
      assert(!rows[example.key]);
      rows[example.key] = [example.turns.length, example.turns.filter(t => t.highlights.length).length,
        ...sizes.flatMap(size => [before, after].flatMap(mod => evaluate(example, mod, size)))];
    }
    out[key] = rows;
  }
  return out;
}

function recount(rows) {
  const result = {};
  for (const key of ['qasper', 'dialogues']) {
    const records = Object.entries(rows[key]);
    assert(records.length > 0);
    const totals = columns().map(() => 0);
    for (const [id, values] of records) {
      assert.match(id, /^[a-f0-9]{64}$/);
      assert.equal(values.length, totals.length);
      assert(values.every(n => Number.isSafeInteger(n) && n >= 0));
      const [n, h] = values;
      assert(n > 0 && h <= n && (key !== 'dialogues' || h === 0));
      for (let i = 2; i < values.length; i += fields.length) {
        const [all, any, high, chars, bytes, paragraphs] = values.slice(i);
        const size = sizes[Math.floor((i - 2) / (fields.length * 2))];
        assert(all <= any && any <= n && high <= h && chars <= size * n && bytes >= chars && paragraphs <= n);
        if ((i - 2) % (fields.length * 2) === 0) assert.equal(paragraphs, 0);
      }
      values.forEach((x, i) => { totals[i] += x; });
    }
    result[key] = {groups: records.length, ...Object.fromEntries(columns().map((f, i) => [f, totals[i]]))};
  }
  return result;
}

function decisions(totals) {
  const {qasper: q, dialogues: m} = totals;
  return sizes.map(n => {
    const diff = (table, f) => table[n + '.current.' + f] - table[n + '.window.' + f];
    return diff(q, 'all') > 0 && diff(q, 'highlight') > 0 && diff(m, 'all') * 100 >= -m.queries;
  });
}

function main([mode, file, previous, output]) {
  if (mode === '--check') {
    const test = JSON.parse(fs.readFileSync(report, 'utf8'));
    assert.equal(test.baseline, baseline);
    assert.deepEqual(test.columns, columns());
    assert.deepEqual(test.totals, recount(test.rows));
    assert.deepEqual(test.accepted, decisions(test.totals));
    console.log(test.totals, test.accepted);
    return;
  }
  assert(['--train', '--held'].includes(mode) && file && previous && (!output || mode === '--held'),
    'Use --check or --train|--held corpus.json baseline.cjs [output.json]');
  assert.equal(path.basename(file), mode === '--train' ? 'train.json' : 'held.json');
  const source = fs.readFileSync(path.resolve(previous), 'utf8').replaceAll('\r', '');
  assert.equal(digest(source), 'a18c802308c1b9d82bad5d0584ea5f2306a923c49860bc060720b3dee6f2d99b');
  const raw = fs.readFileSync(file);
  const rows = collect(JSON.parse(raw), require(path.resolve(previous)), require('../../desktop/context-policy.cjs'));
  const totals = recount(rows);
  const accepted = decisions(totals);
  const data = {baseline, sourceSHA256: digest(raw), columns: columns(), totals, accepted, rows};
  console.log(totals, accepted);
  if (output) fs.writeFileSync(output, JSON.stringify(data) + '\n', {flag: 'wx'});
}

if (require.main === module) main(process.argv.slice(2));
module.exports = {evaluate, collect, recount, decisions};
