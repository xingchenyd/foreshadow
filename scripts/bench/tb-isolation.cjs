'use strict'

// Explicit integration check. No model calls. Use a real cache outside the checkout.
const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { prepare, cleanup, grade } = require('./tb-run.cjs')
const execute = promisify(execFile)

async function checkIsolation(root) {
  const sessions = []
  const docker = async (...args) => (await execute('docker', args, { windowsHide: true, timeout: 20000 })).stdout.trim()
  try {
    const create = () => prepare('regex-log', 'same-logical-id', { root })
    const first = await create()
    sessions.push(first)
    const second = await create()
    sessions.push(second)
    assert.notEqual(first.container, second.container)
    for (const h of sessions) {
      const inspect = JSON.parse(await docker('inspect', h.container))[0]
      assert.equal(inspect.HostConfig.NetworkMode, 'none')
      assert.deepEqual(inspect.Mounts, [])
      await docker('exec', h.container, 'bash', '-c',
        'test ! -e /tests && test ! -e /logs/verifier && test ! -e /opt/tb-env')
    }
    await docker('exec', first.container, 'touch', '/app/checkpoint')
    await docker('exec', second.container, 'test', '!', '-e', '/app/checkpoint')
    await docker('exec', '-d', first.container, 'bash', '-c',
      'touch /app/writer-started; while ! test -d /tests; do sleep .05; done; touch /app/stale-write')
    await docker('exec', first.container, 'timeout', '5', 'bash', '-c',
      'until test -e /app/writer-started; do sleep .05; done')
    const score = await grade(first)
    assert.equal(score.reward, 0)
    await assert.rejects(grade(first), /already graded/)
    await docker('exec', first.container, 'bash', '-c',
      'test -e /app/checkpoint && test -d /tests && test ! -e /app/stale-write')
    await docker('exec', second.container, 'test', '!', '-d', '/tests')
    return { independent: true, privateTests: true, staleWriterStopped: true, checkpointSurvived: true, doubleGradeRejected: true }
  } finally {
    await Promise.all(sessions.map(cleanup))
  }
}
if (require.main === module) {
  checkIsolation(process.argv[2]).then(x => console.log(JSON.stringify(x))).catch(e => {
    console.error(e.message)
    process.exitCode = 1
  })
}
module.exports = { checkIsolation }
