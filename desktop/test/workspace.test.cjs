'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { Workspace } = require('../workspace.cjs');
const { validateApi } = require('../api.cjs');

const runtimeDir = path.resolve(__dirname, '../../dist');
const ask = { provider: 'codex', model: '', mode: 'read-only', prefetch: 'balanced', text: '查看项目' };
const api = { ...ask, provider: 'api' };
const config = {
  endpoint: 'https://example.invalid/v1/chat/completions',
  apiKey: 'fixture-secret-not-a-credential',
  model: 'fixture-api',
};
const finish = text => ({ status: 'completed', text });

// No login, network or provider process. Keep the real controller, disk writes and demo.
async function fixture(t, hooks = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-controller-'));
  const project = path.join(root, '示例 project');
  await fs.mkdir(project);
  const historyFile = path.join(root, 'profile', 'history.json');
  const states = [], codex = [], remote = [], controllers = [];
  function engine(emit, provider) {
    const instance = {
      provider, emit, starts: [], prompts: [], stops: 0, closes: 0,
      async connect() {
        if (hooks.connect) return hooks.connect(instance);
        return { ready: true, auth: 'chatgpt', version: '0.177.1', models: [{ id: 'fixture', name: 'Fixture' }] };
      },
      async start(options) {
        instance.starts.push(options);
        if (hooks.start) return hooks.start(instance);
        return { model: provider === 'api' ? config.model : 'fixture' };
      },
      async send(text) {
        instance.prompts.push(text);
        return hooks.send ? hooks.send(instance, text) : finish('已完成');
      },
      async stop() { instance.stops++; await hooks.stop?.(instance); },
      async close() { instance.closes++; await hooks.close?.(instance); },
    };
    (provider === 'api' ? remote : codex).push(instance);
    return instance;
  }
  const open = () => {
    const workspace = new Workspace({
      historyFile, runtimeDir, validateApi,
      update: state => states.push(structuredClone(state)),
      createCodex: emit => engine(emit, 'codex'),
      createApi: (settings, emit) => {
        assert.deepEqual(settings, config);
        return engine(emit, 'api');
      },
    });
    controllers.push(workspace);
    return workspace;
  };
  t.after(async () => {
    for (const controller of controllers) await controller.close();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  });
  const history = async () => JSON.parse(await fs.readFile(historyFile, 'utf8'));
  return { workspace: open(), open, project: await fs.realpath(project), historyFile, history, states, codex, remote };
}

async function run(workspace, request = ask) {
  workspace.run(request);
  await workspace.pending?.done;
  return workspace.getState();
}

test('adaptive applies to both providers, stays fixed through follow-ups and restores without Git history', async t => {
  const { workspace, project, codex, remote, open } = await fixture(t);
  await workspace.selectProject(project);
  await workspace.reconnect();
  const adaptive = await run(workspace, { ...ask, prefetch: undefined });
  assert.equal(adaptive.sessions[0].prefetch, 'adaptive');
  assert.deepEqual(codex[0].starts[0], {
    cwd: project, model: '', mode: 'read-only', prefetch: 'adaptive', taskType: 'auto', gitHistory: false
  });
  workspace.newTask();
  await workspace.configureApi(config);
  const initial = await run(workspace, { ...api, prefetch: 'adaptive', taskType: 'edit', gitHistory: true });
  const followUp = await run(workspace, { ...api, text: '继续', prefetch: 'off' });
  assert.equal(followUp.activeId, initial.activeId);
  assert.equal(followUp.sessions[0].prefetch, 'adaptive');
  assert.equal(followUp.sessions[0].gitHistory, true);
  assert.deepEqual(remote[0].starts, [{
    cwd: project, model: config.model, mode: 'read-only', prefetch: 'adaptive', taskType: 'edit', gitHistory: true
  }]);
  const reopened = open();
  await reopened.configureApi(config);
  reopened.openTask(initial.activeId);
  reopened.resumeTask();
  const draft = reopened.getState().sessions[0];
  assert.equal(draft.prefetch, 'adaptive');
  assert.equal(draft.taskType, 'edit');
  assert.equal(draft.gitHistory, false);
  await run(reopened, { text: 'next' });
  assert.equal(remote[1].starts[0].prefetch, 'adaptive');
  assert.equal(remote[1].starts[0].gitHistory, false);
});

test('real local demo keeps the selected project intact, reads through direct MCP and calls no engine', async t => {
  const { workspace, project, history, codex, remote } = await fixture(t);
  await workspace.selectProject(project);
  workspace.demo();
  await workspace.pending.done;
  const state = workspace.getState();
  assert.equal(state.busy, false);
  assert.equal(state.cwd, project);
  assert.equal(state.canContinue, false);
  assert.equal(state.usage, null);
  assert.deepEqual([codex.length, remote.length], [0, 0]);
  assert.deepEqual(await fs.readdir(project), []);
  const tools = state.messages.filter(m => m.role === 'tool');
  assert.deepEqual(tools.map(m => [m.detail, m.status, m.source]), [
    ['cart.ts', 'done', 'direct_execution'], ['price.ts', 'done', 'swan_completed_hit'],
  ]);
  assert(tools.every(m => Number.isFinite(m.waitMs)));
  assert.equal(tools[0].prediction, undefined);
  assert.ok(tools[1].prediction?.reasons.includes('import'));
  assert.match(state.messages.at(-1).text, /price = 42/);
  assert.equal((await history()).tasks[0].status, 'completed');
});

test('one live thread handles follow-ups, deduplicates streamed text, scopes tool IDs and sums each turn', async t => {
  const { workspace, project, history, codex } = await fixture(t, {
    send({ emit, prompts }) {
      const tool = { type: 'tool', name: 'read_file', detail: 'price.ts', id: 'reused' };
      emit({ ...tool, status: 'running' });
      emit({ ...tool, status: 'done', waitMs: 0.25, source: 'swan_completed_hit' });
      if (prompts.length === 1) {
        emit({ type: 'usage', input: 20, output: 8, cached: 2 });
        emit({ type: 'usage', input: 35, output: 14, cached: 7 });
        emit({ type: 'delta', text: '第一段' });
        emit({ type: 'delta', text: '\n\n第二段' });
        return finish('第一段\n\n第二段');
      }
      if (prompts.length === 2) emit({ type: 'usage', input: 5, output: 2 });
      if (prompts.length === 3) emit({ type: 'usage', input: 3, output: 0, cached: 0 });
      return finish('追问回答');
    },
  });
  await workspace.selectProject(project);
  await workspace.reconnect();
  const first = await run(workspace);
  assert(first.canContinue);
  assert.deepEqual(first.usage, { input: 55, output: 22, cached: 9 });
  assert.deepEqual(first.messages.map(m => m.role), ['user', 'tool', 'assistant']);
  assert.equal(first.messages.at(-1).text, '第一段\n\n第二段');
  const second = await run(workspace, { text: '继续', provider: 'api', mode: 'workspace-write' });
  assert.equal(first.activeId, second.activeId);
  assert.deepEqual(second.usage, { input: 5, output: 2 });
  assert.equal(second.sessions[0].provider, 'codex');
  assert.equal(second.sessions[0].model, 'fixture');
  assert.equal(second.sessions[0].mode, 'read-only');
  assert.deepEqual((await run(workspace, { text: '第三问' })).usage, { input: 3, output: 0, cached: 0 });
  assert.equal((await run(workspace, { text: '无用量上报' })).usage, null);
  const task = (await history()).tasks[0];
  assert.equal(task.usage, null);
  assert.deepEqual(codex[0].starts, [{ cwd: project, model: '', mode: 'read-only', prefetch: 'balanced' }]);
  assert.deepEqual(codex[0].prompts, [ask.text, '继续', '第三问', '无用量上报']);
  const tools = task.messages.filter(m => m.role === 'tool');
  assert.equal(new Set(tools.map(m => m.id)).size, 4);
  assert(tools.every(m => m.status === 'done' && m.waitMs === 0.25));
});

test('duplicate requests and navigation are blocked, repeated stop only interrupts once and ignores late events',
  { timeout: 8000 }, async t => {
    const started = Promise.withResolvers(), held = Promise.withResolvers();
    const { workspace, project, codex, history } = await fixture(t, {
      send({ emit }) {
        emit({ type: 'tool', id: 'one', name: 'read_file', detail: 'pending.ts', status: 'running' });
        started.resolve();
        return held.promise;
      },
      stop({ emit }) {
        emit({ type: 'delta', text: 'discarded-after-stop' });
        held.resolve(finish('discarded-after-stop'));
      },
    });
    await workspace.selectProject(project);
    await workspace.reconnect();
    workspace.run(ask);
    const done = workspace.pending.done;
    await started.promise;
    assert(workspace.getState().busy);
    assert.throws(() => workspace.run(ask));
    assert.throws(() => workspace.newTask());
    assert.throws(() => workspace.deleteTask(workspace.getState().activeId));
    await assert.rejects(workspace.reconnect());
    await assert.rejects(workspace.configureApi(config));
    await Promise.all([workspace.stop(), workspace.stop(), done]);
    assert.equal(codex[0].stops, 1);
    assert.equal(codex[0].prompts.length, 1);
    assert.equal(workspace.getState().busy, false);
    const record = (await history()).tasks[0];
    assert.equal(record.status, 'interrupted');
    assert.equal(record.messages.find(m => m.role === 'tool').status, 'error');
    assert(!JSON.stringify(record).includes('discarded-after-stop'));
  });

test('cancelling while the engine starts never sends the prompt or leaves a resumable session', async t => {
  const gate = Promise.withResolvers();
  const { workspace, project, codex } = await fixture(t, {
    start: () => gate.promise,
    stop: () => gate.resolve({ model: 'fixture' }),
  });
  await workspace.selectProject(project);
  await workspace.reconnect();
  workspace.run(ask);
  const done = workspace.pending.done;
  await workspace.stop();
  await done;
  assert.equal(codex[0].prompts.length, 0);
  assert(!workspace.getState().canContinue);
  assert.equal(workspace.getState().sessions[0].status, 'interrupted');
});

test('concurrent reconnects share one engine and events from a replaced engine do not enter the new task', async t => {
  const { workspace, codex, project } = await fixture(t, {
    send({ emit }) {
      if (codex.length > 1) codex[0].emit({ type: 'delta', text: 'discarded-old-client' });
      emit({ type: 'delta', text: 'current' });
      return finish('current');
    },
  });
  await workspace.selectProject(project);
  await Promise.all([workspace.reconnect(), workspace.reconnect()]);
  assert.equal(codex.length, 1);
  await run(workspace);
  await workspace.reconnect();
  assert.equal(codex.length, 2);
  assert.equal(codex[0].closes, 1);
  assert(!workspace.getState().canContinue);
  assert.throws(() => workspace.run({ text: 'old' }));
  workspace.newTask();
  const state = await run(workspace);
  assert.equal(state.messages.at(-1).text, 'current');
  codex[1].emit({ type: 'fatal', text: '服务退出' });
  assert(!workspace.getState().connection.ready);
  assert(!workspace.getState().canContinue);
});

test('API profile defaults to read-only without consent and enforces prompt bounds and redaction', async t => {
  const { workspace, open, project, history, states, remote } = await fixture(t, {
    send({ emit, prompts }) {
      if (prompts.length > 1) throw new Error('Provider ' + config.apiKey);
      emit({ type: 'notice', text: 'Note ' + config.apiKey });
      emit({ type: 'tool', name: 'read_file', id: 't', detail: config.apiKey, status: 'done' });
      emit({ type: 'delta', text: config.apiKey.slice(0, 8) });
      emit({ type: 'delta', text: config.apiKey.slice(8) });
      return finish(config.apiKey);
    },
  });
  await workspace.selectProject(project);
  await workspace.configureApi(config);
  assert.throws(() => workspace.run({ ...api, mode: 'workspace-write' }));
  assert.throws(() => workspace.run({ ...api, text: 'x'.repeat(12001) }));
  assert.throws(() => workspace.run({ ...api, text: 'do not send ' + config.apiKey }));
  assert.equal(workspace.getState().sessions.length, 0);
  assert.equal((await run(workspace, { ...api, text: 'x'.repeat(12000) })).sessions[0].status, 'completed');
  const state = await run(workspace, { text: 'error' });
  assert.equal(state.sessions[0].status, 'error');
  assert(!JSON.stringify(states).includes(config.apiKey));
  assert(!JSON.stringify(await history()).includes(config.apiKey));
  await workspace.configureApi(null);
  assert.equal(remote[0].closes, 1);
  assert(!workspace.getState().api.ready);
  const reopened = open();
  assert(!reopened.getState().api.ready);
  assert(!reopened.getState().canContinue);
});

test('history reopens as snapshots, recovers an interrupted run, and supports selecting and deleting tasks', async t => {
  const { workspace, project, history, historyFile, open } = await fixture(t);
  await workspace.selectProject(project);
  await workspace.reconnect();
  const { activeId } = await run(workspace);
  await workspace.close();
  const disk = await history();
  disk.tasks[0].status = 'running';
  disk.tasks[0].messages.push({ role: 'tool', status: 'running', name: 'list_dir', id: 'test' });
  await fs.writeFile(historyFile, JSON.stringify(disk), 'utf8');
  const reopened = open();
  assert.equal(reopened.getState().activeId, null);
  reopened.openTask(activeId);
  const state = reopened.getState();
  assert.equal(state.sessions[0].status, 'interrupted');
  assert.equal(state.messages.at(-1).status, 'error');
  assert(!state.canContinue);
  assert.throws(() => reopened.run(ask));
  reopened.deleteTask(activeId);
  assert.equal(reopened.getState().activeId, null);
  assert.throws(() => reopened.openTask(activeId));
  assert.equal((await history()).tasks.length, 0);
  await fs.writeFile(historyFile, '{"tasks":[{}]}', 'utf8');
  assert.throws(() => open(), /记录/);
});

test('invalid requests never create records, and repeated close releases each engine once', async t => {
  const { workspace, codex, remote, project, history } = await fixture(t);
  assert.throws(() => workspace.run(ask));
  await workspace.selectProject(project);
  assert.throws(() => workspace.run(ask));
  await workspace.reconnect();
  for (const invalid of [{ model: 'missing' }, { mode: 'invalid' }, { prefetch: 'invalid' }, { text: '   ' }]) {
    assert.throws(() => workspace.run({ ...ask, ...invalid }));
  }
  assert.deepEqual((await history()).tasks, []);
  await workspace.configureApi(config);
  await run(workspace, api);
  await workspace.close();
  await workspace.close();
  assert.deepEqual([codex[0].closes, remote[0].closes], [1, 1]);
  assert.throws(() => workspace.run(ask));
});

const edit = { ...ask, mode: 'workspace-write', text: '调整购物车计价' };

test('failed write turns retain an undoable in-memory review without saving file contents or diffs', async t => {
  const { workspace, project, history, open } = await fixture(t, {
    async send() {
      await fs.writeFile(file, 'export const afterReviewOnly = 42;\n');
      throw new Error('模拟写入后任务失败');
    },
  });
  const file = path.join(project, 'cart.ts');
  const original = 'export const beforeReviewOnly = 35;\r\n';
  await fs.writeFile(file, original);
  await workspace.selectProject(project);
  await workspace.reconnect();
  const state = await run(workspace, edit);
  assert.equal(state.sessions[0].status, 'error');
  assert.equal(state.reviewPending, state.activeId);
  assert.equal(state.review.files.length, 1);
  const [change] = state.review.files;
  assert.equal(change.kind, 'modified');
  assert.equal(change.status, 'pending');
  assert(change.canUndo);
  assert.match(change.diff, /beforeReviewOnly/);
  assert.match(change.diff, /afterReviewOnly/);
  const disk = JSON.stringify(await history());
  assert.doesNotMatch(disk, /beforeReviewOnly|afterReviewOnly|"(?:review|diff|snapshot)"\s*:/);
  assert(!disk.includes(change.id));
  const reopened = open();
  reopened.openTask(state.activeId);
  assert.equal(reopened.getState().review, null);
  await assert.rejects(reopened.resolveChange({ id: change.id, action: 'undo' }));
  await workspace.resolveChange({ id: change.id, action: 'undo' });
  assert.equal(await fs.readFile(file, 'utf8'), original);
  assert.equal(workspace.getState().review.files[0].status, 'undone');
  assert.equal(workspace.getState().reviewPending, null);
  assert.doesNotMatch(JSON.stringify(await history()), /beforeReviewOnly|afterReviewOnly/);
});

test('an interrupted write is reviewed after the engine stops and a new file can be undone',
  { timeout: 8000 }, async t => {
    const wrote = Promise.withResolvers(), held = Promise.withResolvers();
    const { workspace, project } = await fixture(t, {
      async send() {
        await fs.writeFile(file, 'export const count = 2;\n');
        wrote.resolve();
        return held.promise;
      },
      stop() { held.resolve({ status: 'interrupted', text: '' }); },
    });
    const file = path.join(project, 'new.ts');
    await workspace.selectProject(project);
    await workspace.reconnect();
    workspace.run(edit);
    const done = workspace.pending.done;
    await wrote.promise;
    assert.equal(workspace.getState().review, null);
    await workspace.stop();
    await done;
    const state = workspace.getState();
    assert.equal(state.sessions[0].status, 'interrupted');
    assert.equal(state.reviewPending, state.activeId);
    const [change] = state.review.files;
    assert.equal(change.kind, 'added');
    await workspace.resolveChange({ id: change.id, action: 'undo' });
    await assert.rejects(fs.stat(file), { code: 'ENOENT' });
    assert.equal(workspace.getState().reviewPending, null);
  });

test('review actions belong to the selected task and a pending file can only be resolved once', async t => {
  const { workspace, project } = await fixture(t, {
    async send(_, text) {
      if (text === edit.text) await fs.writeFile(file, 'keep me\n');
      return finish('已完成');
    },
  });
  const file = path.join(project, 'keep.ts');
  await workspace.selectProject(project);
  await workspace.reconnect();
  const prior = await run(workspace);
  workspace.newTask();
  const current = await run(workspace, edit);
  const { id } = current.review.files[0];
  workspace.openTask(prior.activeId);
  assert.equal(workspace.getState().review, null);
  assert.equal(workspace.getState().reviewPending, current.activeId);
  await assert.rejects(workspace.resolveChange({ id, action: 'undo' }));
  workspace.openTask(current.activeId);
  await assert.rejects(workspace.resolveChange({ id: prior.activeId, action: 'undo' }));
  await assert.rejects(workspace.resolveChange({ id, action: 'ignore' }));
  const keeping = workspace.resolveChange({ id, action: 'keep' });
  assert(workspace.getState().resolving);
  await assert.rejects(workspace.resolveChange({ id, action: 'undo' }));
  await keeping;
  assert.equal(workspace.getState().review.files[0].status, 'kept');
  assert.equal(workspace.getState().reviewPending, null);
  await assert.rejects(workspace.resolveChange({ id, action: 'undo' }));
  assert.equal(await fs.readFile(file, 'utf8'), 'keep me\n');
});

test('each new turn clears the previous snapshot and read-only tasks never offer a review', async t => {
  const { workspace, project } = await fixture(t, {
    async send(_, text) {
      if (text === edit.text) await fs.writeFile(file, 'first turn\n');
      return finish('完成');
    },
  });
  const file = path.join(project, 'first.ts');
  await workspace.selectProject(project);
  await workspace.reconnect();
  const first = await run(workspace, edit);
  const { id } = first.review.files[0];
  workspace.run({ text: '继续' });
  assert.equal(workspace.getState().review, null);
  assert.equal(workspace.getState().reviewPending, null);
  await workspace.pending.done;
  assert.deepEqual(workspace.getState().review.files, []);
  await assert.rejects(workspace.resolveChange({ id, action: 'undo' }));
  assert.equal(await fs.readFile(file, 'utf8'), 'first turn\n');
  workspace.newTask();
  const read = await run(workspace);
  assert.equal(read.review, null);
  assert.equal(read.reviewPending, null);
  workspace.openTask(first.activeId);
  assert.equal(workspace.getState().review, null);
  await assert.rejects(workspace.resolveChange({ id, action: 'undo' }));
});

test('a Codex discovery finishing after quit cannot open a new provider process',async t=>{
  const {workspace}=await fixture(t);
  const started=Promise.withResolvers(),late=Promise.withResolvers();
  let closes=0,connects=0;
  workspace.createCodex=async()=>{started.resolve();return late.promise;};
  const connecting=workspace.reconnect();
  await started.promise;
  assert.equal(workspace.connection.checking,true);
  await workspace.close();
  late.resolve({close(){closes++;},connect(){connects++;}});
  await connecting;
  assert.equal(closes,1);
  assert.equal(connects,0);
  assert.equal(workspace.codex,null);
});
