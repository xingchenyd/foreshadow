'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { keywords, replay, measure } = require('./eval.cjs');

const pair = (question, answer) => [{ role: 'user', content: question }, { role: 'assistant', content: answer }];

test('only a query supplies keywords, with a six-read ceiling', () => {
  assert.deepEqual(keywords('What did the visitor mention about visitor permits?'), ['visitor', 'permits']);
  assert.equal(keywords('cat dog apple scooter screen seagrass pear').length, 6);
});

test('retrieval tracks partial evidence independently of full-message coverage', () => {
  const sessions = [pair('please explain', 'x '.repeat(1500) + 'seagrass'), ...Array.from({ length: 6 }, () => pair('u', 'a'))];
  const result = replay('Where was the seagrass?', sessions);
  assert.equal(result.lookups, 1);
  assert.equal(result.hot.has('0/1'), false);
  assert.equal(result.recall.has('0/1'), true);
  assert.equal(result.complete.has('0/1'), false);
  assert.equal(result.topic.has('0/1'), true);
  assert.equal(result.top1.has('0/1'), false);
  assert.equal(result.topicComplete.has('0/1'), false);
});

test('topic retrieval exposes nested budgets with distinct messages and no hidden tail', () => {
  const sessions = Array.from({ length: 12 }, (_, i) => pair('Rare canoe ' + i, 'ok'));
  const r = replay('What do you recall about the rare canoe?', sessions);
  assert.equal(r.hot.size, 12);
  assert.equal(r.top1.size, 13);
  assert.equal(r.top3.size, 15);
  assert.equal(r.topicComplete.size, 18);
  assert.equal(r.usage.top1Calls, 1);
  assert.equal(r.usage.top3Calls, 3);
  assert.equal(r.topicLookups, 6);
  assert.ok(r.usage.top1Chars < r.usage.top3Chars && r.usage.top3Chars < r.topicChars);
  assert.ok(r.top1.isSubsetOf(r.top3) && r.top3.isSubsetOf(r.topicComplete));
});

test('cross-session fragments are never paired and unused labels are never read', () => {
  const score = measure();
  score.add({
    question: 'Is there a canoe?', question_id: 'example',
    get answer() { throw new Error('reference answer exposed'); },
    get answer_session_ids() { throw new Error('reference session exposed'); },
    haystack_sessions: [[{ role: 'user', content: 'canoe', has_answer: true }],
      [{ role: 'assistant', content: 'unrelated' }], pair('q', 'a')],
  });
  assert.equal(score.counts.paired, 1);
  assert.equal(score.strategies.retained.messages, 0);
  assert.equal(score.strategies.complete.messages, 0);
});
