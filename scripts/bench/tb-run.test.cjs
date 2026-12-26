'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { tasks, prepare, grade, cleanup, verifierScript, parseResult } = require('./tb-run.cjs')
const lock = require('./tb-lock.json')

const ctrf = (passed, failed, patch = {}) => JSON.stringify({ results: {
  tool: { name: 'pytest', version: '8.4.1' },
  summary: { tests: passed + failed, passed, failed, skipped: 0, pending: 0, other: 0, ...patch },
  tests: Array(passed + failed).fill({})
} })

test('offline Terminal-Bench allowlist pins task source, runtime and image digest', () => {
  assert.equal(tasks.length, 12)
  assert.match(lock.revision, /^[a-f0-9]{40}$/)
  for (const task of tasks) {
    const item = lock.tasks[task]
    assert.match(item.image, /^alexgshaw\/[a-z0-9-]+@sha256:[a-f0-9]{64}$/)
    assert.equal(item.image.split('@')[0], 'alexgshaw/' + task)
    assert.match(item.workdir, /^\/app(\/personal-site)?$/)
    assert(item.verifierSeconds > 0 && item.agentSeconds > 0 && item.cpus > 0 && item.memoryMb > 0)
    for (const file of ['instruction.md', 'solution/solve.sh', 'tests/test.sh', 'tests/test_outputs.py', 'task.toml']) {
      assert.match(item.files[file], /^[a-f0-9]{64}$/)
    }
  }
  for (const checksum of Object.values(lock.cache)) assert.match(checksum, /^[a-f0-9]{64}$/)
})

test('task traversal, relative cache and invented sessions fail before invoking Docker', async () => {
  await assert.rejects(prepare('../unknown', 'probe'), /excluded/)
  await assert.rejects(prepare('constructor', 'probe'), /excluded/)
  await assert.rejects(prepare(tasks[0], 'probe', { root: '.' }), /absolute/)
  await assert.rejects(prepare(tasks[0], '', { root: __dirname }), /run ID/)
  await assert.rejects(grade({ container: 'someone-else' }), /Missing/)
  await cleanup({ container: 'someone-else' })
})

test('offline bootstrap preserves the upstream verifier body and blocks accidental installer drift', () => {
  const tail = '\n# verifier steps\nuvx pytest\necho 1 > /logs/verifier/reward.txt\n'
  const script = 'curl /uv/0.9.5/install.sh | sh\nsource $HOME/.local/bin/env' + tail
  for (const extra of [true, false]) {
    const offline = verifierScript(script, extra)
    assert(offline.endsWith(tail))
    assert.match(offline, /UV_OFFLINE=1 UV_NO_INDEX=1/)
    assert.doesNotMatch(offline, /curl|apt-get/)
    assert.equal(offline.includes('extra/*.whl'), extra)
  }
  assert.throws(() => verifierScript(script.replace('0.9.5', '1.0.0')), /bootstrap/)
  assert.throws(() => verifierScript(script + script), /bootstrap/)
})

test('missing tests, invalid counts and contradictory success are infrastructure errors', () => {
  for (const [reward, report] of [['', ctrf(0, 1)], ['0.5', ctrf(1, 1)], ['0', ctrf(0, 0)],
    ['1', ctrf(1, 1)], ['1', ctrf(1, 0, { tests: 2 })], ['0', ctrf(1, 0, { skipped: -1 })],
    ['1', ctrf(1, 0).replace('8.4.1', '7.2.0')]]) {
    assert.throws(() => parseResult(reward, report))
  }
})

test('verifier reward distinguishes failed task with partial checks and complete success', () => {
  assert.equal(parseResult('1', ctrf(3, 0)).pass, true)
  assert.deepEqual(parseResult('0', ctrf(2, 1)),
    { pass: false, reward: 0, tests: 3, passed: 2, failed: 1, skipped: 0, pending: 0, other: 0 })
})

test('published oracle and blank controls cover identical checks for each pinned image', () => {
  const { revision, controls } = require('./tb-controls.json')
  assert.equal(revision, lock.revision)
  assert.equal(controls.length, tasks.length * 2)
  for (const task of tasks) {
    const [oracle, blank] = controls.filter(x => x.task === task)
    assert.equal(oracle.mode, 'oracle')
    assert.equal(blank.mode, 'blank')
    assert.equal(oracle.pass, true)
    assert.equal(oracle.reward, 1)
    assert.equal(oracle.passed, oracle.tests)
    assert.equal(blank.pass, false)
    assert.equal(blank.reward, 0)
    assert(blank.failed > 0)
    assert.equal(blank.tests, oracle.tests)
    for (const row of [oracle, blank]) {
      assert(row.ms > 0)
      assert.match(row.reportHash, /^[0-9a-f]{64}$/)
      assert.equal(row.passed + row.failed, row.tests)
    }
  }
  assert.equal(controls.filter(x => x.mode === 'oracle').reduce((n, x) => n + x.tests, 0), 31)
})

test('private receipt audit checks the task, budget and independent grading before accepting a result', () => {
  const { verifyReceipt } = require('./tb-audit.cjs')
  const t = { suite: 'tb', id: 'regex-log', rep: 1, provider: 'codex', arm: 'base' }
  const controller = '9'.repeat(64)
  const execution = { ...t, controller, model: 'gpt-6.3-astra', budget: 900000, maxTurns: 24,
    goalHash: lock.tasks[t.id].files['instruction.md'], ms: 43000 }
  const grade = require('./tb-controls.json').controls.find(x => x.task === t.id && x.mode === 'blank')
  const result = { ...execution, gradeMs: grade.ms, pass: false }
  verifyReceipt(t, controller, execution, grade, result)
  for (const patch of [{ budget: 800000 }, { goalHash: '0'.repeat(64) }, { model: 'changed-model' }]) {
    assert.throws(() => verifyReceipt(t, controller, { ...execution, ...patch }, grade, result), /Controller/)
  }
  assert.throws(() => verifyReceipt(t, controller, execution, { ...grade, tests: 9 }, result), /Verifier/)
  assert.throws(() => verifyReceipt(t, controller, execution, grade, { ...result, pass: true }), /Combined/)
})
