'use strict'

// Read only the private controller receipts and the independent verifier counters.
// No model transcript or benchmark content is exported.
const fs = require('node:fs')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const lock = require('./tb-lock.json')
const { controls } = require('./tb-controls.json')
const backends = Object.freeze({ codex: 'gpt-6.3-astra', agy: 'gemini-4-neon-xhigh' })
const int = n => Number.isSafeInteger(n) && n >= 0
const name = t => ['tb', t.id, t.rep, t.provider, t.arm].join('.')
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)

function verifyReceipt(t, controller, execution, grade, result) {
  const spec = lock.tasks[t.id]
  const reference = controls.find(c => c.task === t.id && c.mode === 'oracle')
  if (!spec || !reference || !Object.hasOwn(backends, t.provider) || !['base', 'guard'].includes(t.arm)
      || t.suite !== 'tb' || !int(t.rep) || t.rep < 1 || !digest(controller)
      || !['id', 'suite', 'provider', 'arm', 'rep'].every(k => execution[k] === t[k])
      || execution.goalHash !== spec.files['instruction.md'] || execution.model !== backends[t.provider]
      || execution.controller !== controller || execution.budget !== spec.agentSeconds * 1000
      || execution.maxTurns !== 24 || !int(execution.ms)) throw Error('Controller mismatch for ' + name(t))
  const counts = [grade.passed, grade.failed, grade.other, grade.pending, grade.skipped]
  if (grade.tests !== reference.tests || !counts.every(int)
      || counts.reduce((x, y) => x + y) !== grade.tests
      || ![0, 1].includes(grade.reward) || grade.pass !== (grade.reward === 1)
      || grade.pass !== (grade.passed === grade.tests) || !int(grade.ms)
      || !digest(grade.reportHash)) throw Error('Verifier mismatch for ' + name(t))
  if (!isDeepStrictEqual(result, { ...execution, gradeMs: grade.ms, pass: grade.pass })) {
    throw Error('Combined receipt mismatch for ' + name(t))
  }
}
function audit(root, partial = false) {
  if (!root || !path.isAbsolute(root)) throw Error('Expected a private root with plan.json')
  const load = file => JSON.parse(fs.readFileSync(file, 'utf8'))
  const plan = load(path.join(root, 'plan.json'))
  const todo = plan.tasks.filter(t => t.suite === 'tb')
  const ids = new Set()
  const reports = new Set()
  const counts = { revision: lock.revision, expected: todo.length, verified: 0, pending: 0, infra: 0, checks: 0, checksPassed: 0 }
  if (!todo.length) throw Error('Empty Terminal-Bench plan')
  for (const t of todo) {
    if (!Object.hasOwn(lock.tasks, t.id) || !Object.hasOwn(backends, t.provider)
        || !['base', 'guard'].includes(t.arm) || !int(t.rep) || t.rep < 1 || ids.has(name(t))) {
      throw Error('Invalid or duplicate trial')
    }
    ids.add(name(t))
    const dir = path.join(root, 'private', name(t))
    if (fs.existsSync(path.join(dir, 'infra.txt'))) { counts.infra++; continue }
    if (!fs.existsSync(path.join(dir, 'result.json'))) { counts.pending++; continue }
    const [execution, grade, result] = ['execution', 'grade', 'result'].map(f => load(path.join(dir, f + '.json')))
    verifyReceipt(t, plan.controller, execution, grade, result)
    if (reports.has(grade.reportHash)) throw Error('Duplicate CTRF receipt for ' + name(t))
    reports.add(grade.reportHash)
    counts.checks += grade.tests
    counts.checksPassed += grade.passed
    counts.verified++
  }
  for (const t of todo) {
    if (!ids.has(name({ ...t, arm: t.arm === 'base' ? 'guard' : 'base' }))) throw Error('Missing planned partner')
  }
  if (!partial && (counts.infra || counts.pending)) throw Error('Unfinished Terminal-Bench plan: ' + JSON.stringify(counts))
  return counts
}
module.exports = { verifyReceipt, audit }
if (require.main === module) console.log(JSON.stringify(audit(process.argv[2], process.argv[3] === '--partial')))
