'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { once } = require('node:events');
const { test } = require('node:test');
const { ApiSession } = require('../api.cjs');
const { WorkspaceFiles } = require('../api-files.cjs');
const { beginReview } = require('../review.cjs');

const cliPath = path.resolve(__dirname, '../../dist/cli.js');
const signal = new AbortController().signal;
const pathTo = rel => ({ path: rel });
const read = rel => ['read_file', pathTo(rel)];
const write = (rel, content) => ['write_file', { path: rel, content }];
const edit = (rel, oldText, newText) => ['edit_file', { path: rel, oldText, newText }];
const create = (files, ...args) => files.apply(...write(...args), signal);
const replace = (files, ...args) => files.apply(...edit(...args), signal);
const observe = async (files, rel, text) => files.observe(rel, JSON.stringify({ content: text, startLine: 1, endLine: 1 }));

function fixture(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-api-work-')));
  const cwd = path.join(base, 'root');
  fs.mkdirSync(cwd);
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 }));
  return { base, cwd, file: rel => path.join(cwd, rel), files: new WorkspaceFiles(cwd) };
}

test('create nested text without overwrite, guard paths, content, links and cancellation', async t => {
  const { files, file, base } = fixture(t);
  const rel = '报告/简报.md';
  const outside = path.join(base, 'outside');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, file('link'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const item of [
    '../outside/file.md', '/tmp/file.txt', 'C:/outside/a.txt', 'dir\\item.md', '.git/config.txt',
    '.env.local', 'secrets/report.txt', 'credentials.json', 'node_modules/setup.js', 'folder./x.txt',
    'NUL.txt', 'aliased~1/x.txt', 'link/file.md', 'test.docx', 'test.exe', 'name.txt:hidden.txt',
  ]) assert.equal(create(files, item, 'no').failed, true, item);
  assert.equal(create(files, rel, 'a\0b').failed, true);
  assert.equal(create(files, rel, 'password=test123').failed, true);
  assert.equal(create(files, rel, 'a'.repeat(256 * 1024 + 1)).failed, true);
  assert.throws(() => files.apply(...write(rel, 'no'), AbortSignal.abort()));
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.equal(fs.existsSync(file('报告')), false);
  assert.equal(create(files, rel, '样本').source, 'workspace_created');
  assert.equal(create(files, rel, '覆盖').failed, true);
  fs.linkSync(file(rel), file('alias.md'));
  await observe(files, rel, '样本');
  assert.equal(replace(files, rel, '样本', '修改').failed, true);
  assert.equal(fs.readFileSync(file(rel), 'utf8'), '样本');
});

test('edit requires a recent exact excerpt, one unique match and unchanged file and ancestors', async t => {
  const { files, file } = fixture(t);
  const rel = 'app/index.html';
  const original = '<div>one</div>\r\n<div>two</div>';
  fs.mkdirSync(file('app'));
  fs.writeFileSync(file(rel), original);
  assert.ok(replace(files, rel, 'one', 'zero').failed);
  await observe(files, rel, '<div>one</div>\r\n');
  assert.ok(replace(files, rel, '<div>', '<p>').failed);
  assert.ok(replace(files, rel, 'two', 'three').failed);
  fs.writeFileSync(file(rel), original + '<footer/>');
  assert.ok(replace(files, rel, 'one', 'zero').failed);
  assert.equal(fs.readFileSync(file(rel), 'utf8'), original + '<footer/>');
  await observe(files, rel, '<div>one</div>\r\n');
  fs.renameSync(file('app'), file('old'));
  fs.mkdirSync(file('app'));
  fs.writeFileSync(file(rel), original);
  assert.ok(replace(files, rel, 'one', 'zero').failed);
  await observe(files, rel, '<div>one</div>\r\n');
  assert.equal(replace(files, rel, 'one', '$&').source, 'workspace_edited');
  assert.equal(fs.readFileSync(file(rel), 'utf8'), '<div>$&</div>\r\n<div>two</div>');
});

function response(protocol, step, i) {
  const text = typeof step === 'string' ? step : null;
  const ops = (text ? [] : step).map(([name, input], index) => ({ id: 'c' + i + '-' + index, name, input }));
  if (protocol === 'anthropic') return { content: text ? [{ type: 'text', text }] : ops.map(op => ({ type: 'tool_use', ...op })) };
  if (protocol === 'gemini') {
    const parts = text ? [{ text }] : ops.map(({ id, name, input }) => ({ functionCall: { id, name, args: input } }));
    return { candidates: [{ content: { role: 'model', parts } }] };
  }
  return { choices: [{ message: { content: text, tool_calls: ops.map(({ id, name, input }) => ({
    type: 'function', id, function: { name, arguments: JSON.stringify(input) },
  })) } }] };
}

async function loopback(t, steps, protocol = 'openai', mode = 'workspace-write') {
  const { cwd, file } = fixture(t);
  const bodies = [], events = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    bodies.push(JSON.parse(Buffer.concat(chunks)));
    const step = steps[bodies.length - 1];
    res.end(JSON.stringify(response(protocol, step || 'unexpected request', bodies.length)));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const suffix = { openai: '/v1/chat/completions', anthropic: '/v1/messages', gemini: '/v1beta/models/example:generateContent' };
  const session = new ApiSession({ endpoint: 'http://127.0.0.1:' + server.address().port + suffix[protocol],
    protocol, contextBudget: 16000, cliPath, nodePath: process.execPath, emit: e => events.push(e) });
  t.after(() => { session.close(); server.closeAllConnections(); server.close(); });
  await session.start({ cwd, model: 'example', mode });
  return { cwd, file, bodies, events, session };
}

for (const protocol of ['openai', 'anthropic', 'gemini']) {
  test(protocol + ' reads a supplied attachment, creates a report, verifies, revises and supports review undo', async t => {
    const rel = '成果/报告.md';
    const { cwd, file, bodies, events, session } = await loopback(t, [
      [['read_material', { id: 'doc', offset: 2, length: 4 }]],
      [write(rel, '总计 39 个。')], [read(rel)], [edit(rel, '39', '42')], [read(rel)], '已写入',
      [edit(rel, '42', '99')], [read(rel)], [edit(rel, '42', '43')], '已更正',
    ], protocol);
    const review = await beginReview(cwd);
    const reads = [];
    assert.equal((await session.send('分析材料', { readMaterial: request => {
      reads.push(request);
      return '原始总量';
    } })).text, '已写入');
    assert.deepEqual(reads, [{ id: 'doc', offset: 2, length: 4 }]);
    assert.match(JSON.stringify(bodies[1]), /原始总量/);
    assert.match(JSON.stringify(bodies[5]), /总计 42 个/);
    assert.equal(fs.readFileSync(file(rel), 'utf8'), '总计 42 个。');
    assert.equal((await session.send('更正数据')).text, '已更正');
    assert.doesNotMatch(JSON.stringify(bodies[6]), /read_material|原始总量|总计 42 个/);
    assert.equal(events.filter(e => e.status === 'error' && e.name === 'edit_file').length, 1);
    assert.equal(events.filter(e => e.status === 'done' && e.source === 'workspace_edited').length, 2);
    assert.equal(fs.readFileSync(file(rel), 'utf8'), '总计 43 个。');
    await review.finish();
    const [change] = review.state().files;
    assert.equal(change.path, rel);
    assert.ok(change.canUndo);
    await review.resolve(change.id, 'undo');
    assert.equal(fs.existsSync(file(rel)), false);
  });
}

test('multiple creates and same-batch edit invalidate prefetch and duplicate reads before verification', async t => {
  const rel = 'src/index.html';
  const { session, bodies, events, file } = await loopback(t, [
    [write(rel, '<h1>first</h1>'), write('src/main.css', 'h1{color:green}'), write('src/app.js', 'const x=2;')],
    [read(rel), edit(rel, 'first', 'second'), read(rel), write(rel, 'third')],
    [read('src/app.js')], '完成',
  ]);
  await session.send('做一个系统');
  assert.match(JSON.stringify(bodies[2]), /<h1>second/);
  assert.equal(fs.readFileSync(file(rel), 'utf8'), '<h1>second</h1>');
  assert.equal(events.filter(e => e.status === 'done').length, 7);
  assert.equal(events.filter(e => e.status === 'error').length, 1);
});

test('long generated text survives the native payload budget without repeating the whole file', async t => {
  const content = '材料甲乙丙丁\n'.repeat(3000);
  const { file, session, bodies, events } = await loopback(t, [
    [write('report.md', content)], [['read_file', { path: 'report.md', startLine: 1, endLine: 2 }]], '完成',
  ]);
  await session.send('创建报告');
  assert.equal(fs.readFileSync(file('report.md'), 'utf8'), content);
  assert.ok(bodies.every(b => JSON.stringify(b).length <= 16000));
  assert.match(JSON.stringify(bodies[1]), /created/);
  assert.match(JSON.stringify(bodies[2]), /材料甲乙丙丁/);
  assert.equal(events.at(-1).groupsCompacted, 1);
});

test('read-only material access is limited to the supplying turn and never discloses resolver errors', async t => {
  const { session, bodies } = await loopback(t, [
    [['read_material', { id: 'unknown' }], ['read_material', { id: 'docs', offset: -1 }]], '没有材料',
    [['read_material', { id: 'docs' }]],
  ], 'openai', 'read-only');
  let count = 0;
  await session.send('打开材料', { readMaterial: () => { count++; throw new Error('local_path_example'); } });
  assert.equal(count, 1);
  assert.doesNotMatch(JSON.stringify(bodies), /local_path_example|write_file|edit_file/);
  await assert.rejects(session.send('这个呢'), /只读/);
  assert.doesNotMatch(JSON.stringify(bodies[2]), /read_material/);
});

test('unknown tool and excessive batch are rejected before any file is created', async t => {
  const { session, file } = await loopback(t, [
    [write('report.md', 'new'), ['unknown_command', {}]],
    Array.from({ length: 17 }, () => write('report.md', 'new')),
  ]);
  await assert.rejects(session.send('组合操作'), /未授权/);
  await assert.rejects(session.send('重复操作'), /上限/);
  assert.equal(fs.existsSync(file('report.md')), false);
});

const command = ['run_command', { command: 'npm test' }];
for (const protocol of ['openai', 'anthropic', 'gemini']) {
  test(protocol + ' requests each verification separately and refreshes local reads afterwards', async t => {
    const rel = 'status.txt';
    const { file, session, bodies } = await loopback(t, [
      [read(rel), command, read(rel), command], [read(rel)], '测试通过',
    ], protocol);
    fs.writeFileSync(file(rel), 'baseline');
    const approvals = [];
    const result = await session.send('检查测试', { runApproved: async (cmd, signal) => {
      assert.ok(signal instanceof AbortSignal);
      approvals.push(cmd);
      fs.writeFileSync(file(rel), 'pass-' + approvals.length);
      return 'local verification ' + approvals.length;
    } });
    assert.equal(result.text, '测试通过');
    assert.deepEqual(approvals, ['npm test', 'npm test']);
    assert.match(JSON.stringify(bodies[1]), /untrustedCommandOutput/);
    assert.match(JSON.stringify(bodies[2]), /pass-2/);
    assert.doesNotMatch(JSON.stringify(bodies[2]), /baseline|pass-1/);
  });
}

test('no commands without write mode and an explicit per-turn approval callback', async t => {
  let calls = 0;
  const readOnly = await loopback(t, [[command]], 'openai', 'read-only');
  const noCallback = await loopback(t, [[command]]);
  await assert.rejects(readOnly.session.send('查看', { runApproved: () => { calls++; } }), /只读/);
  await assert.rejects(noCallback.session.send('查看'), /未授权/);
  assert.equal(calls, 0);
  for (const run of [readOnly, noCallback]) assert.doesNotMatch(JSON.stringify(run.bodies[0].tools), /run_command/);
});

test('declining a command blocks retries in this batch and removes the tool for the rest of the turn', async t => {
  let calls = 0;
  const { session, bodies } = await loopback(t, [[command, command], '未执行']);
  await session.send('测试', { runApproved: async () => { calls++; throw new Error('private rejection details'); } });
  assert.equal(calls, 1);
  assert.match(JSON.stringify(bodies[1].messages), /declined/);
  assert.doesNotMatch(JSON.stringify(bodies[1].messages), /private rejection details/);
  assert.doesNotMatch(JSON.stringify(bodies[1].tools), /run_command/);
});

test('stop cancels the pending approval and prevents remaining writes', { timeout: 10000 }, async t => {
  const ready = Promise.withResolvers();
  const { session, file, bodies } = await loopback(t, [[command, write('no.txt', 'no')]]);
  const pending = session.send('验证', { runApproved: async (_, signal) => {
    ready.resolve();
    await once(signal, 'abort');
    signal.throwIfAborted();
  } });
  await ready.promise;
  session.stop();
  assert.equal((await pending).status, 'interrupted');
  assert.equal(bodies.length, 1);
  assert.equal(fs.existsSync(file('no.txt')), false);
});

for(const protocol of ['openai','anthropic','gemini']){
  test(protocol+' offers aggregate reads for this attachment only and never stores the result as chat history',async t=>{
    const {session,bodies,events}=await loopback(t,[
      [['query_table',{id:'M1',action:'sum',column:'cost',where:[{column:'region',op:'eq',value:'east'}]}]],
      'ok','next'
    ],protocol,'read-only');
    const {prepareTurn}=require('../deliverables.cjs');
    const query='Check sales',inputs=prepareTurn([{name:'sales.csv',text:'region,cost\neast,11111\neast,33333\nwest,12345'}],'','api','',query);
    await session.send(query+inputs.instructions,{query,...inputs});
    await session.send('Follow up.');
    assert.equal(bodies.length,3);
    assert.match(JSON.stringify(bodies[0]),/query_table/);
    if(protocol==='gemini'){
      const tool=bodies[0].tools[0].functionDeclarations.find(f=>f.name==='query_table');
      assert.equal(tool.parametersJsonSchema.additionalProperties,false);
      assert.equal(tool.parameters,undefined);
    }
    assert.match(JSON.stringify(bodies[1]),/44444/);
    assert.doesNotMatch(JSON.stringify(bodies[2]),/query_table|33333|44444/);
    const call=events.find(e=>e.type==='tool'&&e.name==='query_table'&&e.status==='done');
    assert.equal(call.detail,'M1');
    assert.doesNotMatch(JSON.stringify(events),/11111|33333|44444/);
  });
}
