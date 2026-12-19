'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const { setImmediate: defer } = require('node:timers/promises');
const { Workspace } = require('../workspace.cjs');
const { CodexSession } = require('../codex.cjs');
const { validateApi } = require('../api.cjs');
const { parseFile, prepareTurn, materialTool, newFolder, artifactPath, makeFile } = require('../deliverables.cjs');

const ask = { provider: 'api', mode: 'read-only', text: '阅读材料' };
const write = { ...ask, mode: 'workspace-write' };
const secret = 'fixture-key-not-in-use';
const material = { name: '调研.txt', text: 'SOURCE_MARKER_' + '内容'.repeat(7000) + 'UNCOPIED_END' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

function temporary(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-turn-materials-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 4 }));
  return base;
}

// Exercise the real workspace and file review. No login, child process or model.
async function fixture(t, hooks = {}) {
  const base = temporary(t);
  const cwd = newFolder(base);
  const historyFile = path.join(base, 'history.json');
  const starts = [], turns = [], approvals = [], commands = [];
  const engine = () => ({
    async connect() { return { ready: true, models: [] }; },
    async start(options) { starts.push(options); },
    async send(text, options) {
      turns.push({ text, options });
      return hooks.send ? hooks.send(cwd, text, options) : { status: 'completed', text: '已完成' };
    },
    async close() {},
  });
  const workspace = new Workspace({
    historyFile, validateApi, update() {}, createCodex: engine, createApi: engine,
    approveApiWrite(project, host) { approvals.push({ project, host }); return hooks.approve; },
    async runApproved(task, command, signal) {
      commands.push({ task: task.id, command, signal });
      return 'done';
    },
    exportFile: (...args) => makeFile(base, ...args),
  });
  t.after(() => workspace.close());
  await workspace.selectProject(cwd);
  await workspace.reconnect();
  await workspace.configureApi({ endpoint: 'https://example.invalid/v1/chat/completions', apiKey: secret, model: 'fixture' });
  async function run(request) {
    workspace.run(request);
    await workspace.pending?.done;
    return workspace.getState();
  }
  return { workspace, run, cwd, base, turns, starts, commands, approvals,
    history: () => fs.readFileSync(historyFile, 'utf8') };
}

test('read-only API ignores command opt-in and follow-ups cannot upgrade a live task', async t => {
  const { run, starts, turns, approvals } = await fixture(t);
  await run({ ...ask, commandApproval: true });
  const state = await run({ ...write, commandApproval: true });
  assert.equal(state.sessions[0].mode, 'read-only');
  assert.equal(starts.length, 1);
  assert.equal(approvals.length, 0);
  assert.ok(turns.every(turn => turn.options.runApproved === undefined));
});

test('API write permission refusal leaves no task, model call or approval for an invalid request', async t => {
  const { workspace, starts, turns, approvals, cwd } = await fixture(t, { approve: false });
  assert.throws(() => workspace.run({ ...write, format: 'unknown' }));
  assert.throws(() => workspace.run({ ...write, text: 'a'.repeat(12000), materials: [material] }));
  assert.equal(approvals.length, 0);
  assert.throws(() => workspace.run(write), /授权|只读/);
  assert.deepEqual(approvals, [{ project: cwd, host: 'https://example.invalid' }]);
  assert.equal(starts.length + turns.length, 0);
  assert.equal(workspace.getState().sessions.length, 0);
  workspace.approveApiWrite = () => Promise.resolve(false);
  assert.throws(() => workspace.run(write), /授权|只读/);
  assert.equal(starts.length, 0);
});

test('allowed API task reviews changes, asks once per session and only exposes commands on explicit opt-in', async t => {
  const { workspace, cwd, run, commands, turns, approvals } = await fixture(t, {
    approve: true,
    async send(dir, _, options) {
      if (options.runApproved) await options.runApproved('npm test');
      if (!fs.existsSync(path.join(dir, 'index.html'))) fs.writeFileSync(path.join(dir, 'index.html'), 'demo');
      return { status: 'completed', text: '生成应用' };
    },
  });
  const state = await run({ ...write, commandApproval: true });
  assert.deepEqual(state.sessions[0].outputs, ['index.html']);
  assert.equal(state.review.files[0].path, 'index.html');
  assert.ok(state.review.files[0].canUndo);
  await workspace.resolveChange({ id: state.review.files[0].id, action: 'keep' });
  await run({ text: '继续' });
  assert.equal(approvals.length, 1);
  assert.equal(commands.length, 2);
  assert.ok(commands.every(c => c.task === state.activeId && c.signal instanceof AbortSignal));
  workspace.newTask();
  await run(write);
  assert.equal(approvals.length, 2);
  assert.equal(turns.at(-1).options.runApproved, undefined);
  assert.equal(fs.readFileSync(path.join(cwd, 'index.html'), 'utf8'), 'demo');
});

test('material excerpts and image bytes stay out of task history and subsequent prompts', async t => {
  const { run, history, turns, workspace } = await fixture(t);
  const image = await parseFile({ name: '样图.png', bytes: png });
  const state = await run({ ...ask, provider: 'codex', materials: [image, material] });
  const { text, options } = turns[0];
  assert.match(text, /SOURCE_MARKER/);
  assert.doesNotMatch(text, /UNCOPIED_END/);
  assert.deepEqual(options.pictures, [image.image]);
  const ref = state.messages[0].attachments.find(item => item.id);
  const tail = JSON.parse(options.readMaterial({ id: ref.id, offset: material.text.length - 12 }));
  assert.equal(tail.text, 'UNCOPIED_END');
  assert.equal(tail.next, null);
  assert.match(history(), /调研\.txt|样图\.png/);
  assert.doesNotMatch(history(), /SOURCE_MARKER|UNCOPIED_END|base64|iVBORw0/);
  await run({ text: '补充' });
  assert.equal(turns[1].options.readMaterial, undefined);
  assert.deepEqual(turns[1].options.pictures, []);
  workspace.resumeTask();
  await run({ text: '恢复' });
  assert.doesNotMatch(turns[2].text, /SOURCE_MARKER|UNCOPIED_END|base64/);
});

test('only final content is exported and the project remains untouched in read-only mode', async t => {
  const { run, base, cwd, turns } = await fixture(t, {
    send() { return { status: 'completed', text: '工作进度\n# 交付报告', finalText: '# 交付报告\n\n正文' }; },
  });
  const state = await run({ ...ask, provider: 'codex', format: 'md', materials: [material] });
  const file = state.messages.find(m => m.role === 'artifact');
  assert.equal(turns[0].options.finalOnly, true);
  assert.match(turns[0].text, /MD export/);
  assert.equal(fs.readFileSync(artifactPath(base, file.text), 'utf8'), '# 交付报告\n\n正文');
  assert.deepEqual(fs.readdirSync(cwd), []);
});

test('interrupted tasks and incomplete file conversions never advertise a missing artifact', async t => {
  const { run, base } = await fixture(t, {
    send: (_, text) => text.startsWith('中断') ? { status: 'interrupted', text: '部分内容' }
      : { status: 'completed', text: '没有表头或数据行' },
  });
  const stopped = await run({ ...ask, text: '中断', format: 'docx' });
  assert.equal(stopped.sessions[0].status, 'interrupted');
  const failed = await run({ text: '无效表格', format: 'xlsx' });
  assert.ok(failed.messages.some(m => m.role === 'error' && /导出/.test(m.text)));
  assert.ok(failed.messages.every(m => m.role !== 'artifact'));
  assert.deepEqual(fs.readdirSync(path.dirname(artifactPath(base, 'example.xlsx'))), []);
});

test('local export refuses to follow a redirected export directory', async t => {
  const base = temporary(t);
  const outside = path.join(base, 'outside');
  fs.mkdirSync(path.join(base, 'Foreshadow'));
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(base, 'Foreshadow', 'Exports'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(makeFile(base, 'md', '正文', '报告'));
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('local document exports use unique destinations and reopen via the same attachment parser', async t => {
  const base = temporary(t);
  const text = {
    docx: '# 工作报告\n\n核验记录',
    pptx: '# 工作报告\n\n## 进展\n\n- 核验记录',
    xlsx: '| 名称 | 数量 |\n| --- | --- |\n| 核验记录 | 6 |',
    md: '# 工作报告\n\n核验记录',
  };
  for (const [format, content] of Object.entries(text)) {
    const file = await makeFile(base, format, content, '项目汇报');
    const target = artifactPath(base, file.name);
    assert.equal(path.dirname(target), path.join(base, 'Foreshadow', 'Exports'));
    assert.equal(path.extname(target), '.' + format);
    const bytes = fs.readFileSync(target);
    assert.equal(bytes.length, file.size);
    assert.match((await parseFile({ name: file.name, bytes })).text, /核验记录/);
    assert.notEqual(file.name, (await makeFile(base, format, content, '项目汇报')).name);
  }
  for (const name of ['../outside.md', 'C:\\anything.md', 'x.cmd', '.hidden.xlsx']) assert.throws(() => artifactPath(base, name));
  await assert.rejects(makeFile(base, 'md', 'a'.repeat(200001), '超长'));
  await assert.rejects(makeFile(base, 'pptx', ' ', '空白'));
});

test('attachment parsing, combined prompts, configured key and media types enforce input limits before sending', async t => {
  const { workspace, turns } = await fixture(t);
  const image = await parseFile({ name: '样图.png', bytes: png });
  await assert.rejects(parseFile({ name: '空.txt', bytes: Buffer.alloc(0) }));
  await assert.rejects(parseFile({ name: '大.txt', bytes: Buffer.alloc(16 * 1024 * 1024 + 1) }));
  await assert.rejects(parseFile({ name: '错.jpg', bytes: png }));
  await assert.rejects(parseFile({ name: '错.bin', bytes: Buffer.from('invalid') }));
  for (const materials of [[image], Array(7).fill(material), [{ ...material, text: secret }],
    [{ ...material, name: secret }], [{ ...material, text: 'a'.repeat(400001) }]]) {
    assert.throws(() => workspace.run({ ...ask, materials }));
  }
  assert.throws(() => workspace.run({ ...ask, provider: 'codex', materials: Array(4).fill(image) }));
  assert.throws(() => workspace.run({ ...ask, provider: 'codex', text: 'a'.repeat(64000), materials: [material] }));
  assert.equal(turns.length, 0);
  assert.equal(workspace.getState().sessions.length, 0);
});

test('attachment window rejects invalid IDs and offsets and enforces an independent read budget per turn', () => {
  const first = prepareTurn([material], '', 'api');
  const read = first.readMaterial;
  const id = first.attachments[0].id;
  assert.equal(first.attachments[0].included, 4000);
  for (const bad of [{ id: 'M9' }, { id, offset: -1 }, { id, offset: 1.5 }, { id, offset: material.text.length },
    { id, length: 0 }, { id, length: 3001 }]) assert.throws(() => read(bad));
  for (let i = 0; i < 60; i++) assert.equal(JSON.parse(read({ id, offset: 4000, length: 5 })).next, 4005);
  assert.throws(() => read({ id }));
  assert.equal(JSON.parse(prepareTurn([material], '', 'api').readMaterial({ id })).next, 3000);
});

test('Codex dynamic reads are isolated by thread, confirmed turn, cancellation and attachment range', async t => {
  const session = new CodexSession({ codexPath: process.execPath, cliPath: __filename, nodePath: process.execPath,
    spawnImpl: () => assert.fail('No real process expected') });
  t.after(() => session.close());
  session.ready = true;
  const replies = [], turns = [];
  session._write = frame => replies.push(frame);
  session._rpc = async (method, params) => {
    if (method === 'thread/start') {
      assert.deepEqual(params.dynamicTools, [materialTool,require('../browser.cjs').browserTool]);
      return { thread: { id: 'thread' }, approvalPolicy: 'never', sandbox: { type: 'readOnly' } };
    }
    if (method === 'mcpServerStatus/list') return { data: [{ name: 'foreshadow', tools: {
      read_file: {}, list_dir: {}, grep_search: {},
    } }] };
    if (method === 'turn/start') {
      turns.push(params.input);
      return { turn: { id: 'turn' + turns.length, status: 'inProgress' } };
    }
    if (method === 'turn/interrupt') return {};
    assert.fail(method);
  };
  await session.start({ cwd: __dirname });
  const image = await parseFile({ name: 'picture.png', bytes: png });
  const inputs = prepareTurn([material, image], 'docx', 'codex');
  const read = (overrides = {}) => {
    session._frame({ method: 'item/tool/call', id: 1 + replies.length, params: {
      threadId: 'thread', turnId: 'turn1', callId: 'read1', tool: 'read_material',
      arguments: { id: 'M1', offset: 0, length: 13 }, ...overrides,
    } });
    return replies.at(-1).result;
  };
  const response = session.send('总结', { ...inputs, finalOnly: true });
  const unconfirmed = read({ turnId: undefined });
  await defer();
  assert.deepEqual(turns[0], [{ type: 'text', text: '总结' }, { type: 'image', url: image.image }]);
  for (const bad of [{ threadId: 'other' }, { turnId: 'other' }, { arguments: { id: 'M1', offset: -1 } },
    { arguments: { id: 'M1', length: 3001 } }, { arguments: { id: 'M2' } }]) {
    const rejected = read(bad);
    assert.equal(rejected.success, false);
    assert.doesNotMatch(JSON.stringify(rejected), /SOURCE_MARKER/);
  }
  assert.match(read().contentItems[0].text, /SOURCE_MARKER/);
  session._frame({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn1', status: 'completed',
    items: [{ type: 'agentMessage', id: 'a', text: '整理中' }, { type: 'agentMessage', id: 'b', text: '结果' }] } } });
  assert.equal((await response).finalText, '结果');
  assert.equal(read().success, false);
  const next = session.send('继续', inputs);
  await defer();
  assert.equal(read().success, false);
  await session.stop();
  assert.equal(read({ turnId: 'turn2' }).success, false);
  session._frame({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn2', status: 'interrupted' } } });
  assert.equal((await next).status, 'interrupted');
  assert.equal(unconfirmed.success, false, 'An unconfirmed turn cannot share attachment text');
});

test('plan events update one card per turn and do not leak the configured key', async t=>{
  const {workspace,run}=await fixture(t,{send(){
    const update=steps=>workspace.event('api',{type:'plan',steps});
    update([{step:'A',status:'inProgress'}]);
    update([{step:'A',status:'completed'},{step:'B '+secret,status:'inProgress'},{step:'C',status:'invalid'}]);
    return {status:'completed',text:'done'};
  }});
  const state=await run(ask);
  const plans=state.messages.filter(m=>m.role==='plan');
  assert.equal(plans.length,1);
  assert.deepEqual(plans[0].steps.map(s=>s.status),['completed','inProgress']);
  assert(!JSON.stringify(plans).includes(secret));
});

test('literal jumps stay inside the current attachment, count against the read cap and preserve UTF-16',()=>{
  const text='📚'.repeat(16000)+'a.*bc📚'.repeat(2)+'y'.repeat(130)+'a.*bc';
  const {readMaterial}=prepareTurn([{name:'story.txt',text}],'','codex');
  const first=JSON.parse(readMaterial({id:'M1',find:'a.*bc',length:35}));
  assert.equal(first.match,32000);
  assert.equal(first.text,text.slice(first.offset,first.next));
  assert(first.text.isWellFormed());
  const later=JSON.parse(readMaterial({id:'M1',find:'a.*bc',length:20,offset:32140}));
  assert(later.offset>=32140);assert.equal(later.next,null);
  assert.equal(JSON.parse(readMaterial({id:'M1',find:'a.+bc'})).match,null);
  assert.throws(()=>readMaterial({id:'M2',find:'a.*bc'}));
  for(const find of ['',null,128,'x'.repeat(161),'\uD800'])assert.throws(()=>readMaterial({id:'M1',find}));
  for(let i=3;i<60;i++)readMaterial({id:'M1',find:'absent'});
  assert.throws(()=>readMaterial({id:'M1'}),/budget/);
});

for(const tabular of [true,false]){
  test('Codex binds '+(tabular?'initial':'deferred')+' tables to the exact namespace, turn and attachment',async t=>{
    const calls=[],replies=[],events=[];
    const client=new CodexSession({codexPath:process.execPath,cliPath:__filename,nodePath:process.execPath,
      emit:e=>events.push(e),spawnImpl:()=>assert.fail('No real process')});
    t.after(()=>client.close());client.ready=true;client.lazyTables=true;
    const namespace=tabular?null:'foreshadow_tables';
    client._write=frame=>replies.push(frame);
    client._rpc=async(method,args)=>{
      if(method==='thread/start'){
        const table=args.dynamicTools[2];
        if(tabular)assert.equal(table.name,'query_table');
        else{
          assert.equal(table.type,'namespace');
          assert.equal(table.name,namespace);
          assert.equal(table.tools[0].name,'query_table');
          assert.equal(table.tools[0].deferLoading,true);
        }
        return {thread:{id:'a'},approvalPolicy:'never',sandbox:{type:'readOnly'}};
      }
      if(method==='mcpServerStatus/list')return {data:[{name:'foreshadow',tools:{read_file:{},list_dir:{},grep_search:{}}}]};
      if(method==='turn/start'){
        calls.push(args.input);
        return {turn:{id:'t'+calls.length,status:'inProgress'}};
      }
      if(method==='turn/interrupt')return {};
      assert.fail(method);
    };
    const ask=(extra={})=>{
      client._frame({method:'item/tool/call',id:1,params:{threadId:'a',turnId:'t1',tool:'query_table',
        namespace,callId:'c1',arguments:{id:'M1',action:'sum',column:'qty'},...extra}});
      return replies.at(-1).result;
    };
    await client.start({cwd:__dirname,tabular});
    const inputs=prepareTurn([{name:'report.csv',text:'region,qty\nEast,2121\nWest,1212'}],'','codex');
    const turn=client.send('Check sales',inputs);
    assert.equal(ask().success,false);
    await defer();
    for(const extra of [{namespace:'unknown'},{threadId:'b'},{turnId:'t2'},{arguments:{id:'M2',action:'rows'}}]){
      const response=ask(extra);
      assert.equal(response.success,false);
      assert.doesNotMatch(JSON.stringify(response),/2121|3333|1212/);
    }
    const reply=ask();
    assert.equal(reply.success,true);
    assert.match(reply.contentItems[0].text,/3333/);
    assert.doesNotMatch(JSON.stringify(events),/2121|3333|1212/);
    await client.stop();
    assert.equal(ask().success,false);
    client._frame({method:'turn/completed',params:{threadId:'a',turn:{id:'t1',status:'interrupted'}}});
    await turn;
    const next=client.send('Next question');
    await defer();
    assert.equal(ask({turnId:'t2'}).success,false);
    client._frame({method:'turn/completed',params:{threadId:'a',turn:{id:'t2',status:'completed',
      items:[{type:'agentMessage',id:'ans',text:'ok'}]}}});
    assert.equal((await next).text,'ok');
  });
}
