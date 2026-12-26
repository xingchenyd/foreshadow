'use strict'

// Narrow, offline Docker adapter for the pinned Terminal-Bench 2.1 subset.
// The caller never gets host-shell access. Only argv is sent to the Docker CLI.
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const lock = require('./tb-lock.json')

const sessions = new WeakMap()
const tasks = Object.freeze(Object.keys(lock.tasks))
const sha = b => createHash('sha256').update(b).digest('hex')
function taskSpec(task) {
  if (!tasks.includes(task)) throw new Error('Unknown or excluded Terminal-Bench task')
  return lock.tasks[task]
}
function readFiles(root, task) {
  const spec = taskSpec(task)
  const directory = path.resolve(root, 'source', 'tasks', task)
  const files = [...fs.readdirSync(path.join(directory, 'tests'), { recursive: true })
    .map(x => 'tests/' + x.replaceAll('\\', '/')).filter(x => {
      const stat = fs.lstatSync(path.join(directory, x))
      if (stat.isSymbolicLink()) throw new Error('Symlink in verifier tree')
      return !stat.isDirectory()
    }), 'instruction.md', 'solution/solve.sh', 'task.toml'].sort()
  if (JSON.stringify(files) !== JSON.stringify(Object.keys(spec.files).sort())) throw new Error('Unexpected verifier files')
  for (const file of files) {
    const source = path.join(directory, file)
    if (!fs.lstatSync(source).isFile() || sha(fs.readFileSync(source)) !== spec.files[file]) {
      throw new Error('Pinned source mismatch in ' + file)
    }
  }
  return directory
}
function docker(args, input, timeout = 120000) {
  return new Promise((resolve, reject) => {
    const p = spawn('docker', args, { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] })
    const timer = setTimeout(() => { p.kill(); reject(new Error('Docker ' + args[0] + ' timed out')) }, timeout)
    let out = '', err = ''
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8')
    p.stdout.on('data', x => { out += x; if (out.length > 1024 * 1024) p.kill() })
    p.stderr.on('data', x => { err = (err + x).slice(-2048) })
    p.stdin.on('error', () => {}) // Child exit code still checked on close.
    p.once('error', e => { clearTimeout(timer); reject(e) })
    p.once('close', code => {
      clearTimeout(timer)
      if (code === 0) resolve(out.trim())
      else reject(new Error('Docker ' + args[0] + ' failed (' + code + '): ' + err.trim()))
    })
    p.stdin.end(input)
  })
}
async function prepare(task, runId, { root = process.env.FORESHADOW_TB_ROOT } = {}) {
  const spec = taskSpec(task)
  if (!root || !path.isAbsolute(root)) throw new Error('An absolute private cache root is required')
  if (typeof runId !== 'string' || !runId.length || runId.length > 256) throw new Error('Expected a bounded run ID')
  const directory = readFiles(root, task)
  const name = 'fs-tb-' + randomUUID()
  const container = await docker(['run', '-d', '--pull', 'never', '--name', name, '--network', 'none',
    '--platform', 'linux/amd64', '--pids-limit', '384', '--cpus', String(spec.cpus),
    '--memory', spec.memoryMb + 'm', '--security-opt', 'no-new-privileges',
    '--label', 'foreshadow.tb.revision=' + lock.revision,
    '--entrypoint', '/bin/sleep', spec.image, 'infinity'])
  if (!/^[a-f0-9]{64}$/.test(container)) throw new Error('Unexpected Docker container ID')
  try {
    const workdir = await docker(['exec', container, '/bin/bash', '-c', 'command -v timeout >/dev/null && pwd'])
    if (workdir !== spec.workdir) throw new Error('Unexpected working directory')
    const handle = Object.freeze({ task, runId, container, workdir, image: spec.image,
      instruction: fs.readFileSync(path.join(directory, 'instruction.md'), 'utf8'),
      agentSeconds: spec.agentSeconds, verifierSeconds: spec.verifierSeconds })
    sessions.set(handle, { root, directory, phase: 'agent' })
    return handle
  } catch (e) {
    await docker(['rm', '-f', container])
    throw e
  }
}
function verifierScript(source, extra) {
  const marker = 'source $HOME/.local/bin/env'
  const parts = source.split(marker)
  if (parts.length !== 2 || !parts[0].includes('/uv/0.9.5/') || !parts[1].includes('/logs/verifier/reward.txt')) {
    throw new Error('Unexpected verifier bootstrap')
  }
  // Only replace package installation. Everything after the installer is upstream.
  return [
    'set -e',
    'tar -xzf /opt/tb-env/py.tar.gz -C /opt/tb-env',
    'tar -xzf /opt/tb-env/uv.tar.gz -C /opt/tb-env',
    'export PATH=/opt/tb-env/uv-x86_64-unknown-linux-gnu:/opt/tb-env/python/bin:$PATH',
    'export UV_OFFLINE=1 UV_NO_INDEX=1 UV_PYTHON_DOWNLOADS=never',
    ...(extra ? ['mv /opt/tb-env/extra/*.whl /opt/tb-env/wheels/'] : []),
    'export UV_FIND_LINKS=/opt/tb-env/wheels',
    'set +e',
    parts[1]
  ].join('\n')
}
function parseResult(rewardText, report) {
  if (!/^[01]$/.test(rewardText)) throw new Error('Missing or malformed reward')
  const results = JSON.parse(report).results
  const { tests, passed, failed, skipped, pending, other } = results.summary
  const counts = [passed, failed, skipped, pending, other]
  if (!Number.isSafeInteger(tests) || tests < 1 || !counts.every(n => Number.isSafeInteger(n) && n >= 0)
    || counts.reduce((a, b) => a + b) !== tests || results.tests?.length !== tests
    || results.tool?.name !== 'pytest' || results.tool?.version !== '8.4.1'
    || (rewardText === '1' && (failed || other || pending || !passed))) {
    throw new Error('Inconsistent CTRF and reward')
  }
  return { pass: rewardText === '1', reward: Number(rewardText), tests, passed, failed, skipped, pending, other }
}
async function grade(handle) {
  const state = sessions.get(handle)
  if (state?.phase !== 'agent') throw new Error('Missing or already graded session')
  state.phase = 'verifying'
  const { container, verifierSeconds, task } = handle
  const start = performance.now()
  const run = (cmd, ms) => docker(['exec', '-i', container, '/bin/bash', '-s'], cmd, ms)
  // Stop the complete agent process tree, including background processes, before injecting tests.
  await docker(['restart', '--timeout', '0', container])
  const directory = readFiles(state.root, task)
  const cache = path.resolve(state.root, 'cache')
  const extra = task === 'multi-source-data-merger'
  const script = verifierScript(fs.readFileSync(path.join(directory, 'tests/test.sh'), 'utf8'), extra)
  await run('set -e\nmkdir /tests /opt/tb-env\nmkdir -p /logs\nmkdir /logs/verifier\n')
  for (const name of ['uv.tar.gz', 'py.tar.gz', 'wheels', ...(extra ? ['extra'] : [])]) {
    const local = path.join(cache, name)
    const files = fs.lstatSync(local).isDirectory() ? fs.readdirSync(local).map(f => name + '/' + f) : [name]
    const expected = Object.keys(lock.cache).filter(f => f === name || f.startsWith(name + '/'))
    if (files.length !== expected.length || files.some(f => !expected.includes(f) || !fs.lstatSync(path.join(cache, f)).isFile()
        || sha(fs.readFileSync(path.join(cache, f))) !== lock.cache[f])) throw new Error('Cache checksum mismatch: ' + name)
    await docker(['cp', local, container + ':/opt/tb-env/'])
  }
  await docker(['cp', path.join(directory, 'tests') + path.sep + '.', container + ':/tests/'])
  await run('exec > /logs/verifier/run.log 2>&1\n' + script, verifierSeconds * 1000)
  const reward = await docker(['exec', container, '/bin/cat', '/logs/verifier/reward.txt'])
  const ctrf = await docker(['exec', container, '/bin/cat', '/logs/verifier/ctrf.json'])
  state.phase = 'scored'
  return { ...parseResult(reward, ctrf), ms: Math.round(performance.now() - start), reportHash: sha(ctrf) }
}
async function cleanup(handle) {
  if (!sessions.has(handle)) return
  await docker(['rm', '-f', handle.container])
  sessions.delete(handle)
}
async function control(task, root, mode = 'oracle') {
  if (!['oracle', 'blank'].includes(mode)) throw new Error('Use oracle or blank')
  const h = await prepare(task, 'control-' + mode, { root })
  try {
    if (mode === 'oracle') {
      const dir = sessions.get(h).directory
      const source = fs.readFileSync(path.join(dir, 'solution/solve.sh'), 'utf8')
      const script = task === 'log-summary-date-ranges'
        ? source.replace('apt-get update && apt-get install -y grep coreutils', 'command -v grep && command -v date') : source
      await docker(['exec', '-i', h.container, '/bin/bash', '-s'], script, h.agentSeconds * 1000)
    }
    return { task, mode, ...await grade(h) }
  } finally {
    await cleanup(h)
  }
}
module.exports = { tasks, prepare, grade, cleanup, control, verifierScript, parseResult }
if (require.main === module) {
  const [mode, task, root] = process.argv.slice(2)
  control(task, root, mode).then(x => console.log(JSON.stringify(x))).catch(e => { console.error(e.message); process.exitCode = 1 })
}
