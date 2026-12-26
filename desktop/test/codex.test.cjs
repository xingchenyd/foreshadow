'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const readline = require('node:readline');
const { once, EventEmitter } = require('node:events');
const { CodexSession } = require('../codex.cjs');

const marker = 'PRIVATE_VALUE_NEVER_DISPLAY';
const names = ['read_file', 'list_dir', 'grep_search'];
const workspace = __dirname;

function fakeServer(scenario) {
  const write = frame => process.stdout.write(JSON.stringify(frame) + '\n');
  let threadId, turnId, waiting, turnCount = 0, threadCount = 0;
  const approvals = new Map();
  const notify = (method, data) => write({ method, params: { threadId, turnId, ...data } });
  const complete = (status, items = []) => notify('turn/completed', {
    turn: { id: turnId, status, items, ...(status === 'failed' ? { error: { message: marker } } : {}) },
  });
  readline.createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params: p, result } = JSON.parse(line);
    const reply = value => write({ id, result: value });
    if (!method) {
      assert.deepEqual(result, approvals.get(id));
      approvals.delete(id);
      if (!approvals.size) complete('completed');
      return;
    }
    switch (method) {
      case 'initialize':
        assert.equal(p.capabilities.experimentalApi, true);
        return reply({ userAgent: 'foreshadow_agent/0.177.1 (test)', codexHome: marker });
      case 'initialized': return;
      case 'windowsSandbox/readiness': return reply({ status: scenario === 'needs-update' ? 'updateRequired' : 'ready' });
      case 'account/read':
        assert.deepEqual(p, { refreshToken: false });
        return reply({ account: scenario === 'signed-out' ? null : { type: 'chatgpt', email: marker }, userId: marker });
      case 'model/list':
        if (scenario === 'catalog-error') return write({ id, error: { code: -1, message: marker } });
        return reply({ data: [
          { id: 'display', model: 'example', displayName: 'Example', description: marker },
          { id: marker, hidden: true },
        ] });
      case 'thread/start': {
        assert.equal(p.cwd, workspace);
        assert.equal(p.approvalPolicy, 'never');
        assert.equal(p.ephemeral, true);
        assert(!('baseInstructions' in p));
        assert.match(p.developerInstructions, /foreshadow.*read_file.*list_dir.*grep_search/);
        const writeMode = p.sandbox === 'workspace-write';
        assert.equal(p.model, writeMode ? 'example' : undefined);
        const expected = scenario === 'profiles' ? [
          ['adaptive', '--task-type', 'debug', '--git-history'],
          ['smart', '--task-type', 'test', '--git-history'],
          ['balanced'],
          ['off'],
        ][threadCount] : writeMode ? ['off'] : ['adaptive', '--task-type', 'auto'];
        assert.deepEqual(p.config, { features: { apps: false, plugins: false }, mcp_servers: { foreshadow: {
          command: process.execPath,
          args: [__filename, 'direct', '--workspace', workspace, '--prefetch', ...expected],
          env: { ELECTRON_RUN_AS_NODE: '1' }, enabled: true, required: true, startup_timeout_sec: 20,
          enabled_tools: names,
          tools: Object.fromEntries(names.map(name => [name, { approval_mode: 'approve' }])),
        } } });
        threadId = 'th-' + (++threadCount);
        return reply({ thread: { id: threadId, turns: [{ text: marker }] }, model: 'example',
          approvalPolicy: 'never', sandbox: { type: writeMode && scenario !== 'downgrade' ? 'workspaceWrite' : 'readOnly' } });
      }
      case 'thread/unsubscribe':
        assert.equal(p.threadId, threadId);
        return reply({ status: 'unsubscribed' });
      case 'mcpServerStatus/list':
        assert.deepEqual(p, { serverName: 'foreshadow', threadId });
        return reply({ data: [{ name: 'foreshadow', tools: scenario === 'missing' ? {} :
          Object.fromEntries(names.map(key => [key, {}])) }] });
      case 'turn/interrupt':
        assert.equal(waiting, true);
        assert.deepEqual(p, { threadId, turnId });
        reply({});
        return complete('interrupted');
      case 'turn/start': {
        assert.equal(p.threadId, threadId);
        assert.equal(p.approvalPolicy, 'never');
        assert.equal(p.sandboxPolicy.networkAccess, false);
        assert.equal(p.cwd, workspace);
        assert.equal(p.serviceTierForTurn, 'default');
        if (p.sandboxPolicy.type === 'workspaceWrite') assert.deepEqual(p.sandboxPolicy.writableRoots, [workspace]);
        const text = p.input[0].text;
        if (text === 'crash') return process.exit(7);
        if (text === 'no-ack') return;
        if (text === 'rpc-error') return write({ id, error: { code: -32001, message: marker, data: { hidden: marker } } });
        turnId = 'turn-' + (++turnCount);
        waiting = text === 'wait';
        if (text === 'before') notify('item/agentMessage/delta', { itemId: 'msg', delta: '早' });
        reply({ turn: { id: turnId, status: 'inProgress' } });
        if (waiting || text === 'timeout') return;
        if (text === 'fail') return complete('failed');
        if (text === 'paragraphs') {
          const a = { type: 'agentMessage', id: 'a', text: '第一段' };
          const b = { type: 'agentMessage', id: 'b', text: '第二段' };
          for (const [inputTokens, outputTokens, cachedInputTokens] of [[20, 8, 2], [20, 8, 2], [55, 22, 9]]) {
            notify('thread/tokenUsage/updated', { tokenUsage: { total: { inputTokens, outputTokens, cachedInputTokens } } });
          }
          notify('item/agentMessage/delta', { itemId: 'a', delta: '第一' });
          notify('item/completed', { item: a });
          notify('item/completed', { item: b });
          return complete('completed', [a, b]);
        }
        if (text === 'approval') {
          const requests = [
            ['item/commandExecution/requestApproval', { decision: 'decline' }],
            ['item/fileChange/requestApproval', { decision: 'decline' }],
            ['item/permissions/requestApproval', { permissions: {}, scope: 'turn' }],
            ['mcpServer/elicitation/request', { action: 'decline' }],
          ];
          for (const [key, response] of requests) {
            approvals.set(key, response);
            write({ id: key, method: key, params: { threadId, turnId, command: marker } });
          }
          return;
        }
        notify('item/agentMessage/delta', { threadId: 'other', itemId: 'msg', delta: marker });
        notify('item/agentMessage/delta', { turnId: 'old', itemId: 'msg', delta: marker });
        notify('item/reasoning/textDelta', { itemId: 'secret', delta: marker });
        notify('item/completed', { item: { type: 'reasoning', text: marker } });
        notify('item/completed', { item: { type: 'commandExecution', id: 'cmd', command: marker, aggregatedOutput: marker } });
        const tool = { type: 'mcpToolCall', server: 'foreshadow', id: 'tool-' + turnCount, tool: 'read_file',
          arguments: { path: 'price.ts', other: marker } };
        notify('item/started', { item: tool });
        notify('item/completed', { item: { ...tool, result: { content: [{ text: marker }],
          structuredContent: { waitMs: 0.31, source: 'swan_completed_hit', result: { content: marker } } } } });
        notify('thread/tokenUsage/updated', { tokenUsage: { total: {
          inputTokens: turnCount * 80, outputTokens: turnCount * 4, cachedInputTokens: turnCount * 30,
        } } });
        notify('item/agentMessage/delta', { itemId: 'msg', delta: '答' });
        const msg = { id: 'msg', type: 'agentMessage', text: (text === 'before' ? '早' : '') + '答' + turnCount };
        notify('item/completed', { item: msg });
        return complete('completed', [msg]);
      }
      default: throw new Error('Unexpected client method');
    }
  });
}

if (process.argv[2] === 'fake-codex') fakeServer(process.argv[3]);
else {
  const { test } = require('node:test');
  const { findCodex }=require('../codex.cjs');
  test('asynchronous Codex discovery respects explicit paths and PATH order without launching a subprocess', async t=>{
    const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'fs-lookup-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
    const bin=path.join(root,process.platform==='win32'?'codex.exe':'codex');
    fs.writeFileSync(bin,'test file',{mode:0o700});
    const env={PATH:['.',path.join(root,'absent'),root].join(path.delimiter)};
    const skip=()=>assert.fail('unexpected package query');
    assert.equal(await findCodex(env,skip),bin);
    assert.equal(await findCodex({...env,FORESHADOW_CODEX_PATH:process.execPath},skip),process.execPath);
    await assert.rejects(findCodex({...env,FORESHADOW_CODEX_PATH:'codex'},skip), /FORESHADOW_CODEX_PATH/);
    if(process.platform==='win32'){
      const directory=path.join(root,'app','resources');
      fs.mkdirSync(directory,{recursive:true});
      const candidate=path.join(directory,'codex.exe');
      fs.writeFileSync(candidate,'test');
      assert.equal(await findCodex({},async(program,args,options)=>{
        assert.equal(options.windowsHide,true);
        assert.match(program,/powershell\.exe$/);
        assert.ok(args.includes('-NonInteractive'));
        return {stdout:root+'\r\n'};
      }),candidate);
    }
  });
  function fixture(t, scenario = '', settings = {}) {
    const events = [], emitter = new EventEmitter();
    let neutral;
    const session = new CodexSession({
      codexPath: process.execPath, nodePath: process.execPath, cliPath: __filename,
      nodeEnv: { ELECTRON_RUN_AS_NODE: '1' }, ...settings,
      emit: e => { events.push(e); emitter.emit(e.type, e); },
      probeWindows: async () => scenario === 'mxc',
      spawnImpl: (command, args, options) => {
        const prefix = scenario === 'mxc' ? ['-c', 'windows.sandbox=mxc'] : [];
        assert.deepEqual(args, [...prefix, 'app-server', '--listen', 'stdio://']);
        assert.equal(options.shell, false);
        assert.equal(options.windowsHide, true);
        neutral = options.cwd;
        assert.notEqual(neutral, workspace);
        assert.deepEqual(fs.readdirSync(neutral), []);
        return spawn(command, [__filename, 'fake-codex', scenario], { ...options, env: {} });
      },
    });
    t.after(async () => {
      await session.close();
      assert(!fs.existsSync(neutral));
      assert(!JSON.stringify(events).includes(marker));
    });
    return { session, events, emitter };
  }

  test('Codex thread starts forward task and Git options only for adaptive and smart profiles', async t => {
    const { session } = fixture(t, 'profiles');
    await session.connect();
    await assert.rejects(session.start({ cwd: workspace, prefetch: 'adaptive', gitHistory: 'yes' }), /无效/);
    for (const prefetch of ['adaptive', 'smart', 'balanced', 'off']) {
      await session.start({ cwd: workspace, prefetch, taskType: prefetch === 'smart' ? 'test' : 'debug', gitHistory: true });
    }
  });

  test('official transport contract, anonymous UI identity, read-only and write sessions, two isolated turns', async t => {
    const { session, events } = fixture(t);
    assert.deepEqual(await session.connect(), {
      ready: true, auth: 'chatgpt', version: '0.177.1', models: [{ id: 'example', name: 'Example' }],
    });
    assert.deepEqual(await session.start({ cwd: workspace }), { model: 'example', mode: 'read-only', tools: names });
    assert.deepEqual(await session.send('before'), { text: '早答1', status: 'completed' });
    assert.deepEqual(await session.send('again'), { text: '答2', status: 'completed' });
    assert.equal(events.filter(e => e.type === 'delta').map(e => e.text).join(''), '早答1答2');
    assert.deepEqual(events.filter(e => e.type === 'usage'), Array(2).fill({ type: 'usage', input: 80, output: 4, cached: 30 }));
    const read=events.find(e=>e.type==='tool'&&e.status==='done'&&e.name==='read_file');
    assert.match(read.resultKey,/^[a-f0-9]{64}$/);
    assert(!JSON.stringify(read).includes(read.resultKey));
    assert.deepEqual(events.find(e => e.type === 'tool' && e.status === 'done' && e.name === 'read_file'),
      { type: 'tool', name: 'read_file', id: 'tool-1', detail: 'price.ts', status: 'done', source: 'swan_completed_hit', waitMs: 0.31 });
    await session.start({ cwd: workspace, mode: 'workspace-write', model: 'example', prefetch: 'off' });
    await session.send('approval');
    assert.equal(events.filter(e => e.type === 'notice').length, 4);
  });

  test('adjacent token deltas and paragraph separators are consistent with final output', async t => {
    const { session, events } = fixture(t);
    await session.connect();
    await session.start({ cwd: workspace });
    const answer = await session.send('paragraphs');
    assert.equal(answer.text, '第一段\n\n第二段');
    assert.equal(answer.text, events.filter(e => e.type === 'delta').map(e => e.text).join(''));
    assert.deepEqual(events.filter(e => e.type === 'usage'), [
      { type: 'usage', input: 20, output: 8, cached: 2 },
      { type: 'usage', input: 35, output: 14, cached: 7 },
    ]);
  });

  test('early interrupt, overlapping turn rejection, reuse and explicit close', async t => {
    const { session, events } = fixture(t);
    await session.connect();
    await session.start({ cwd: workspace });
    const turn = session.send('wait');
    await assert.rejects(session.send('again'), /仍在运行/);
    await session.stop();
    assert.equal((await turn).status, 'interrupted');
    const later = session.send('wait');
    await session.close();
    assert.equal((await later).status, 'interrupted');
    assert(!events.some(e => e.type === 'fatal'));
  });

  test('signed out returns no user information or model catalog', async t => {
    const { session } = fixture(t, 'signed-out');
    assert.deepEqual(await session.connect(), { ready: false, auth: '', models: [], version: '0.177.1' });
    await assert.rejects(session.start({ cwd: workspace }), /登录/);
  });

  test('fallback model catalog and provider failures do not return raw error text', async t => {
    const { session } = fixture(t, 'catalog-error');
    assert.deepEqual((await session.connect()).models, []);
    await session.start({ cwd: workspace });
    await assert.rejects(session.send('rpc-error'), e => e.message.includes('-32001') && !e.message.includes(marker));
    await assert.rejects(session.send('fail'), e => !e.message.includes(marker));
  });

  test('uses the verified Windows sandbox for this process only', async t => {
    const { session } = fixture(t,'mxc');
    await session.connect();
    const result = await session.start({ cwd: workspace, mode: 'workspace-write', model: 'example', prefetch: 'off' });
    assert.equal(result.mode, 'workspace-write');
  });

  test('blocks writing if the Windows runtime is not ready and still supports reads', async t => {
    const { session } = fixture(t,'needs-update');
    await session.connect();
    await assert.rejects(session.start({ cwd: workspace, mode:'workspace-write' }),/Windows/);
    assert.equal((await session.start({ cwd: workspace })).mode,'read-only');
  });

  for (const scenario of ['downgrade', 'missing']) {
    test('rejects an unconfirmed ' + scenario + ' session before opening a turn', async t => {
      const { session } = fixture(t, scenario);
      await session.connect();
      await assert.rejects(session.start({ cwd: workspace, mode: 'workspace-write', model: 'example', prefetch: 'off' }),
        scenario === 'downgrade' ? /权限/ : /只读工具/);
      await assert.rejects(session.send('x'), /打开项目/);
    });
  }

  for (const text of ['crash', 'timeout', 'no-ack']) {
    test('unexpected server failure rejects pending work once: ' + text, { timeout: 8_000 }, async t => {
      const { session, emitter, events } = fixture(t, '', { turnTimeout: 1500, requestTimeout: 3000 });
      await session.connect();
      await session.start({ cwd: workspace });
      if (text === 'no-ack') session.requestTimeout = 100;
      if (text === 'timeout') session.turnTimeout = 100;
      const fatal = once(emitter, 'fatal');
      await assert.rejects(session.send(text));
      await fatal;
      assert.equal(events.filter(e => e.type === 'fatal').length, 1);
    });
  }
}
