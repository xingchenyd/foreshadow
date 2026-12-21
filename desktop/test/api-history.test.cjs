'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { SessionHistory, clip } = require('../context.cjs');
const { ApiSession, validateApi } = require('../api.cjs');
const { Workspace } = require('../workspace.cjs');

test('recall reads a bounded omitted prefix and handles literal matches, UTF-16 and eviction', () => {
  const store = new SessionHistory({ maxPairs: 48, maxChars: 128000 });
  for (let n = 1; n <= 50; n++) {
    store.remember(store.live, 'Q' + n, 'A' + n + '🌎' + '字'.repeat(500) + '[note]');
  }
  assert.equal(store.count, 48);
  assert.equal(store.live.length, 6);
  assert.equal(store.archived, 42);
  const lookup = args => store.recall(store.live.length, args);
  assert.equal(lookup({ query: '[note]' }).turn, 44);
  assert.equal(lookup({ query: 'Q10' }).part, 'question');
  const first = lookup({ turn: 3, length: 3 });
  assert.equal(first.content, 'A3');
  assert.equal(first.nextOffset, 2);
  assert.equal(lookup({ turn: 3, offset: first.nextOffset, length: 2 }).content, '🌎');
  const long = lookup({ turn: 3 });
  const chunk = JSON.parse(clip(JSON.stringify(long), 180));
  assert.equal(chunk.content, long.content.slice(0, chunk.nextOffset));
  assert.ok(chunk.nextOffset < long.totalChars);
  for (const args of [
    {}, null, [], { turn: 1 }, { turn: 45 }, { query: 'Q49' }, { turn: 3, part: 'system' },
    { turn: 3, offset: 3 }, { turn: 3, offset: -1 }, { turn: 3, length: 2001 }, { turn: 3, path: 'anything' },
    { query: '  ' }, { query: 'p'.repeat(129) }, { turn: '4' }, { turn: 3.5 }, { turn: 3, taskId: 'other' },
  ]) assert.equal(lookup(args), undefined);
  assert.ok(store.remember(store.live, 'large', 'x'.repeat(128000)).oversized);
  assert.equal(store.live.length, 0);
  assert.equal(lookup({ turn: 50, part: 'question' }).content, 'Q50');
  for (let i = 0; i < 6; i++) store.remember(store.live, 'next', '"'.repeat(15000));
  assert.equal(store.count, 4); // JSON escaping counts towards the memory bound.
  assert.equal(store.live.length, 0);
  assert.equal(lookup({ turn: 50 }), undefined);
  assert.equal(lookup({ turn: 57 }).content.length, 2000);
});

test('cold history ranks rare terms, adjacent words and Chinese phrases without crossing the live boundary', () => {
  const store = new SessionHistory();
  for (const text of ['北京海淀区水位统计', 'eclipse orchid report', 'orchid and rainfall near eclipse', 'reports']) {
    store.remember(store.live, text, 'ok');
  }
  for (let i = 0; i < 80; i++) store.remember(store.live, 'report ' + i, i === 79 ? 'orchid eclipse' : 'ok');
  const recall = args => store.recall(store.live.length, args);
  assert.equal(recall({ topic: 'eclipse orchid report' }).turn, 2);
  assert.equal(recall({ topic: 'eclipse orchid report', rank: 2 }).turn, 3);
  assert.equal(recall({ topic: '北京的海淀区水位' }).turn, 1);
  assert.equal(recall({ topic: 'eclipse orchid', part: 'answer' }), undefined);
  assert.equal(recall({ topic: 'orchid', rank: 7 }), undefined);
  assert.equal(recall({ topic: 'orchid', query: 'report' }), undefined);
  assert.equal(recall({ rank: 1, turn: 1 }), undefined);
  assert.equal(recall({ topic: 'x'.repeat(513) }), undefined);
  for (let n = 0; n < 1500; n++) store.remember(store.live, 'note', 'ok');
  assert.equal(store.count, 1500);
  assert.equal(recall({ topic: 'eclipse orchid report' }), undefined);
  assert.equal(recall({ turn: 1 }), undefined);
});

// Synthetic endpoints, ephemeral working directory, real direct CLI. Never
// contact a configured provider or access the user's desktop transcript.
async function setup(t, protocol, respond) {
  // Resolve the runner's short TEMP path as Workspace.selectProject would.
  const cwd = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-recall-')));
  const requests = [], events = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const data of req) chunks.push(data);
    requests.push(JSON.parse(Buffer.concat(chunks)));
    const response = respond(requests.length);
    const calls = Array.isArray(response) && response.map((args, i) => ({
      id: 'history-' + i, name: 'recall_history', args,
    }));
    let body;
    if (protocol === 'anthropic') {
      body = { content: calls ? calls.map(({ id, name, args }) => ({ type: 'tool_use', id, name, input: args }))
        : [{ type: 'text', text: response }] };
    } else if (protocol === 'gemini') {
      const parts = calls ? calls.map(functionCall => ({ functionCall })) : [{ text: response }];
      body = { candidates: [{ content: { role: 'model', parts } }] };
    } else {
      const message = calls ? { tool_calls: calls.map(({ id, name, args }) => ({
        id, type: 'function', function: { name, arguments: JSON.stringify(args) },
      })) } : { content: response };
      body = { choices: [{ message: { role: 'assistant', ...message } }] };
    }
    res.end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const suffix = { anthropic: '/v1/messages', gemini: '/v1beta/models/sample:generateContent', openai: '/v1/chat/completions' };
  const options = { protocol, endpoint: 'http://127.0.0.1:' + server.address().port + suffix[protocol],
    model: 'sample', apiKey: 'fixture-key', contextBudget: 16000 };
  const session = new ApiSession({ ...options, nodePath: process.execPath,
    cliPath: path.resolve(__dirname, '../../dist/cli.js'), emit: e => events.push(e) });
  t.after(async () => {
    session.close();
    server.closeAllConnections();
    server.close();
    await fs.rm(cwd, { recursive: true, force: true });
  });
  return { session, requests, events, options, cwd };
}

for (const protocol of ['openai', 'anthropic', 'gemini']) {
  test(protocol + ' separates temporary material from bounded same-session recall', async t => {
    const { session, requests, events, cwd } = await setup(t, protocol, n => {
      if (n === 1) return '<think>internal-only</think>北区合计 417 fixture-key';
      if (n === 8) return [{ turn: 1, part: 'question' }, { topic: '北区合计' }, { query: 'temporary-data' }];
      return '完成 ' + n;
    });
    await session.start({ cwd, model: 'sample' });
    const query = '生成简报';
    const text = 'draft-only\n' + query + '\n' + 'temporary-data'.repeat(400) + '\nnotes-once';
    await session.send(text, { query, readMaterial: () => 'hidden' });
    assert.equal(events.at(-1).ephemeralChars, text.length - query.length);
    for (let n = 2; n <= 7; n++) await session.send('next ' + n);
    assert.equal(events.at(-1).historyPairs, 6);
    assert.equal(events.at(-1).archivedPairs, 1);
    await session.send('第一轮的结果是什么？');
    assert.equal(events.at(-1).recalledChars, query.length + '北区合计 417 [redacted]'.length);
    assert.equal(events.at(-1).requests, 2);
    await session.send('继续');
    const system = p => p.system || p.systemInstruction || p.messages[0];
    assert.deepEqual(system(requests[0]), system(requests[1]));
    assert.match(JSON.stringify(requests[0]), /temporary-data/);
    assert.match(JSON.stringify(requests[1]), /生成简报/);
    assert.doesNotMatch(JSON.stringify(requests.slice(0, 7)), /recall_history/);
    assert.match(JSON.stringify(requests[7].tools), /recall_history/);
    assert.doesNotMatch(JSON.stringify(requests[7]), /生成简报|417/);
    assert.match(JSON.stringify(requests[8]), /生成简报/);
    assert.match(JSON.stringify(requests[8]), /417/);
    assert.match(JSON.stringify(requests[8]), /No matching archived/);
    assert.doesNotMatch(JSON.stringify(requests[9]), /生成简报|417|past_exchange/);
    assert.doesNotMatch(JSON.stringify(requests.slice(1)), /draft-only|temporary-datatemporary|notes-once|read_material/);
    assert.doesNotMatch(JSON.stringify([events, requests]), /internal-only|fixture-key/);
    assert.ok(requests.every(r => JSON.stringify(r).length <= 16000));
    await session.start({ cwd, model: 'sample' });
    await session.send('start clean');
    assert.doesNotMatch(JSON.stringify(requests.at(-1)), /recall_history|417|生成简报|完成/);
    assert.equal(events.at(-1).archivedPairs, 0);
  });
}

test('a turn dropped by the transport budget can be read immediately without replaying the full body', async t => {
  const { session, requests, events, cwd } = await setup(t, 'openai', n =>
    n === 2 ? [{ turn: 1, part: 'question', offset: 9000, length: 5 }] : 'ok');
  await session.start({ cwd, model: 'sample' });
  await session.send('x'.repeat(9000) + 'A4291');
  await session.send('y'.repeat(9000));
  assert.equal(requests.length, 3);
  assert.match(JSON.stringify(requests[1].tools), /recall_history/);
  assert.doesNotMatch(JSON.stringify(requests.slice(1)), /xxxxx/);
  assert.equal(JSON.parse(requests[2].messages.at(-1).content).content, 'A4291');
  assert.equal(events.at(-1).historyDropped, 1);
  assert.equal(events.at(-1).recalledChars, 5);
  assert.ok(events.at(-1).peakChars <= 16000);
});

test('workspace sends material only to the authorized API turn and only persists the question', async t => {
  const { session, requests, options, cwd } = await setup(t, 'openai', () => 'ok');
  class Volatile extends Workspace { save() {} }
  const ws = new Volatile({ history: { cwd, tasks: [] }, update() {}, validateApi,
    memory: { context: (_, __, once) => once ? { content: 'preferences-once' } : {} },
    createApi(config, emit) { session.emit = emit; return session; } });
  t.after(() => ws.close());
  await ws.configureApi(options);
  const text = '概括这份附件';
  ws.run({ provider: 'api', mode: 'read-only', text, useNotes: true,
    materials: [{ name: 'memo.txt', text: 'original-attachment-body' }] });
  await ws.pending?.done;
  assert.equal(ws.current.status, 'completed');
  assert.ok(ws.current.context.ephemeralChars > 0);
  ws.run({ text: '给总结起个标题' });
  await ws.pending?.done;
  assert.equal(ws.current.status, 'completed');
  assert.match(JSON.stringify(requests[0]), /preferences-once/);
  assert.match(JSON.stringify(requests[0]), /original-attachment-body/);
  assert.equal(requests[1].messages[1].content, text);
  assert.doesNotMatch(JSON.stringify([requests[1], ws.history]), /preferences-once|original-attachment-body/);
});

test('a past-tense lookup prefers the named speaker and stays inside one session and budget',()=>{
  const history=new SessionHistory();
  history.remember([], 'My invoice for the cobalt service used code QW42.', 'I checked the cobalt invoice.');
  for(let i=1;i<=9;i++)history.remember(history.live,'Unrelated '+i,'This cobalt invoice in a different answer '+i);
  const user=history.focus('Earlier, what was my cobalt invoice code?');
  assert.equal(user.history.length,1);
  assert.equal(user.excerpts[0].turn,1);
  assert.equal(user.excerpts[0].part,'question');
  assert.ok(user.excerpts.length<=6);
  assert(user.excerpts.reduce((n,x)=>n+x.content.length,0)<=6000);
  const reply=history.focus('Which cobalt invoice did you mention earlier?');
  assert.equal(reply.excerpts[0].part,'answer');
  assert.equal(history.live.length,6);
  assert.deepEqual(history.recoverTopic('cobalt',{visible:45}),[]);
  assert.deepEqual(history.focus('absentword').history,history.live);
  assert.equal(new SessionHistory().focus('cobalt').excerpts.length,0);
});

for(const protocol of ['openai','anthropic','gemini']){
  test(protocol+' can focus a history question without saving temporary material or shortening the next turn', async t=>{
    const {session,requests,events,cwd}=await setup(t, protocol,n=>'reply '+n);
    await session.start({cwd,model:'sample'});
    const query='My delivery project uses the name Cobalt-731.';
    await session.send(query+' private-material',{query});
    for(let i=0;i<7;i++)await session.send('independent note '+i);
    await session.send('What was my earlier delivery project name?');
    assert.doesNotMatch(JSON.stringify(requests.at(-1)),/Cobalt-731/);
    await session.send('What was my earlier delivery project name?',{predictHistory:true});
    const payload=JSON.stringify(requests.at(-1));
    assert.match(payload,/Cobalt-731/);
    assert.doesNotMatch(payload,/private-material/);
    assert(events.at(-1).predictedChars>0);
    assert.equal(events.at(-1).historyPairs,6);
    assert.equal(events.at(-1).requests,1);
    await session.send('New calculation',{predictHistory:true});
    assert.doesNotMatch(JSON.stringify(requests.at(-1)),/Cobalt-731/);
    assert.match(JSON.stringify(requests.at(-1)),/independent note 4/);
    assert.equal(events.at(-1).predictedChars,undefined);
  });
}

test('a shared topic can span adjacent replies without returning an unrelated neighbor or changing literal lookup', () => {
  const session = new SessionHistory();
  session.remember(session.live, 'windfall', 'corridors');
  session.remember(session.live, 'distant unrelated', 'irrelevant');
  session.remember(session.live, 'windfall', 'poppies');
  // Only the older occurrence is next to another matching term.
  assert.equal(session.recall(0, {topic:'windfall corridor'}).turn, 1);
  assert.deepEqual(session.recoverTopic('windfall corridor', {visible:0}).map(x=>x.content).sort(),
    ['corridors','windfall','windfall']);
  assert.equal(session.recall(0, {topic:'poppy'}).content, 'poppies');
  assert.equal(session.recall(0, {query:'poppy'}), undefined);
  assert.equal(session.recall(1, {topic:'poppy'}), undefined);
  assert.equal(session.recall(0, {topic:'poppy',part:'question'}), undefined);
});

test('mixed script topics keep Latin product names, Han bigrams and the original UTF-16 offsets', () => {
  const session = new SessionHistory();
  const input = '🍇'.repeat(1200) + 'Foreshadow部署每日统计。';
  session.remember(session.live, input, 'UI交接记录');
  session.remember(session.live, 'Budget approved', 'We shipped the report.');
  for (const topic of ['部署', 'Foreshadow', 'UI', 'ship', 'budget']) {
    const hit=session.recall(0,{topic, length:80});
    assert.ok(hit,topic);
    assert.ok(hit.content.isWellFormed());
    if (hit.part==='question'&&hit.turn===1) {
      assert.equal(input.slice(hit.offset, hit.offset + hit.content.length),hit.content);
      assert.ok(hit.content.includes('部署'));
    }
  }
  assert.equal(session.recall(0,{query:'ship',part:'question'}), undefined);
});
