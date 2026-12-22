'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { ApiSession, validateApi } = require('../api.cjs');

const cliPath = path.resolve(__dirname, '../../dist/cli.js');
const model = 'sample-model';
const apiKey = 'test-key-for-loopback';
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const reply = (res, message) => res.end(JSON.stringify({
  choices: [{ message: { role: 'assistant', ...message } }],
  usage: { prompt_tokens: 42, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 6 } },
}));

async function setup(t, respond, prefetch = 'balanced', options = {}) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-api-'));
  const calls = [];
  const events = [];
  const server = http.createServer(async (req, res) => {
    const body = [];
    for await (const data of req) body.push(data);
    const raw = Buffer.concat(body);
    calls.push({ port: req.socket.remotePort, payload: JSON.parse(raw), path: req.url, authorized: req.headers.authorization === 'Bearer ' + apiKey,
      bytes: raw.length, chars: raw.toString().length, anthropic: req.headers['x-api-key'] === apiKey,
      version: req.headers['anthropic-version'], gemini: req.headers['x-goog-api-key'] === apiKey });
    await respond(res, calls.length);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const suffix = { anthropic: '/v1/messages', gemini: '/v1beta/models/' + model +
    (options.stream ? ':streamGenerateContent?alt=sse' : ':generateContent') };
  const endpoint = 'http://127.0.0.1:' + server.address().port + (suffix[options.protocol] || '/v1/chat/completions');
  const session = new ApiSession({
    endpoint, apiKey, nodePath: process.execPath, cliPath, ...options,
    nodeEnv: { ELECTRON_RUN_AS_NODE: '1' }, emit: e => events.push(e),
  });
  t.after(async () => {
    session.close();
    server.closeAllConnections();
    server.close();
    await fs.rm(cwd, { recursive: true, force: true });
  });
  await fs.writeFile(path.join(cwd, 'main.ts'), 'import { rate } from "./rate.js";');
  await fs.writeFile(path.join(cwd, 'rate.ts'), 'export const rate = 101;');
  await session.start({ cwd, model, mode: 'read-only', prefetch,
    ...(['smart', 'adaptive'].includes(prefetch) && { taskType: 'test', gitHistory: true }) });
  return { session, events, calls, cwd };
}

test('only explicit Chat Completions endpoints and models are accepted', () => {
  const check = (endpoint, key = apiKey) => validateApi({ endpoint, model, apiKey: key });
  assert.equal(check('https://example.org/v1/chat/completions').model, model);
  assert.equal(check('http://localhost:1234/v1/chat/completions', '').apiKey, '');
  assert.throws(() => check('https://example.org/chat/completions', ''), /API Key/);
  for (const endpoint of [
    'http://example.org/chat/completions', 'http://localhost.example.org/chat/completions',
    'http://127.1/chat/completions', 'https://example.org/chat/completions?api_key=test',
    'https://user@example.org/chat/completions', 'https://example.org/v1', 'invalid',
  ]) assert.throws(() => check(endpoint));
  assert.throws(() => validateApi({ endpoint: 'http://127.0.0.1/chat/completions', model: '' }));
});

test('real direct CLI reads files, omits telemetry and hidden reasoning, counts usage and bounds history', async t => {
  const { session, events, calls } = await setup(t, (res, i) => {
    if (i === 1) return reply(res, {
      reasoning_content: 'private scratch', content: null,
      tool_calls: [call('one', 'read_file', { path: 'main.ts' })],
    });
    if (i === 2) return reply(res, {
      tool_calls: [call('two', 'read_file', { path: 'rate.ts' }), call('three', 'list_dir', {})],
    });
    reply(res, { content: '<think>private scratch</think>已完成', reasoning: 'private scratch' });
  });
  assert.deepEqual(await session.send('读取项目'), { text: '已完成', status: 'completed' });
  assert.equal(calls.length, 3);
  assert.ok(calls.every(c => c.authorized && c.path === '/v1/chat/completions' && c.payload.model === model));
  assert.deepEqual(calls[0].payload.tools.map(tool => tool.function.name), ['read_file', 'list_dir', 'grep_search']);
  const results = calls[2].payload.messages.filter(m => m.role === 'tool');
  assert.deepEqual(results.map(m => m.tool_call_id), ['one', 'two', 'three']);
  assert.match(results[1].content, /rate = 101/);
  assert.doesNotMatch(JSON.stringify(results), /direct_execution|swan_completed_hit/);
  assert.equal(events.filter(e => e.type === 'tool' && e.status === 'done' && e.source).length, 3);
  assert.deepEqual(events.filter(e => e.type === 'usage'), Array(3).fill({ type: 'usage', input: 42, output: 10, cached: 6 }));
  for (let i = 0; i < 8; i++) await session.send('后续提问 ' + i);
  assert.deepEqual(calls[3].payload.messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
  assert.equal(calls.at(-1).payload.messages.length, 14);
  assert.doesNotMatch(JSON.stringify([events, calls]), /private scratch|test-key-for-loopback/);
});

test('off mode never sends an unrequested dependency and rejects edits', async t => {
  const { session, events, calls, cwd } = await setup(t, (res, i) => {
    if (i === 1) return reply(res, { tool_calls: [call('one', 'read_file', { path: 'main.ts' })] });
    reply(res, { tool_calls: [call('two', 'write_file', { path: 'rate.ts', content: 'changed' })] });
  }, 'off');
  await assert.rejects(session.send('检查文件'), /只读/);
  assert.equal(events.find(e => e.status === 'done').source, 'direct_execution');
  assert.equal(await fs.readFile(path.join(cwd, 'rate.ts'), 'utf8'), 'export const rate = 101;');
  assert.doesNotMatch(JSON.stringify(calls), /rate = 101/);
});

test('redirects are never followed and response errors never display the provider body', async t => {
  const { session, events, calls } = await setup(t, (res, i) => {
    if (i === 1) res.writeHead(307, { location: '/other' });
    if (i === 2) res.writeHead(403);
    res.end(apiKey);
  });
  await assert.rejects(session.send('redirect'), /HTTP 307/);
  await assert.rejects(session.send('error'), err => err.message.includes('403') && !err.message.includes(apiKey));
  await assert.rejects(session.send('bad JSON'), /Chat Completions/);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(c => c.path === '/v1/chat/completions'));
  assert.deepEqual(events.map(e => e.type), ['context', 'context', 'context']);
  assert.ok(events.every(e => e.requests === 1));
});

test('stop aborts a pending turn, discards its history, and permits another question', { timeout: 10000 }, async t => {
  const ready = Promise.withResolvers();
  const { session, calls } = await setup(t, (res, i) => {
    if (i === 1) ready.resolve();
    else reply(res, { content: 'ok' });
  });
  const pending = session.send('stop now');
  await ready.promise;
  await assert.rejects(session.send('parallel'), /等待/);
  session.stop();
  assert.deepEqual(await pending, { text: '', status: 'interrupted' });
  assert.equal((await session.send('retry')).text, 'ok');
  assert.doesNotMatch(JSON.stringify(calls[1]), /stop now/);
  session.close();
  await assert.rejects(session.send('closed'));
});

test('a provider loop stops at the per-turn tool budget', async t => {
  const { session, calls, events } = await setup(t, (res, i) => {
    reply(res, { tool_calls: [call(String(i), 'list_dir', {})] });
  });
  await assert.rejects(session.send('loop'), /上限/);
  assert.equal(calls.length, 7);
  assert.equal(calls.at(-1).payload.tools, undefined);
  assert.equal(events.filter(e => e.status === 'done').length, 6);
});

test('new sessions clear previous turns and key echoes are removed from displayed content', async t => {
  const { session, calls, events, cwd } = await setup(t, res => reply(res, { content: 'reply ' + apiKey }));
  const first = await session.send('first ' + apiKey);
  assert.equal(first.text, 'reply [redacted]');
  await assert.rejects(session.start({ cwd, model, mode: 'workspace-write' }), /只读/);
  await session.start({ cwd, model: 'other-model', prefetch: 'off' });
  await session.send('second');
  assert.equal(calls[1].payload.model, 'other-model');
  assert.deepEqual(calls[1].payload.messages.map(m => m.role), ['system', 'user']);
  assert.doesNotMatch(JSON.stringify([calls, events]), /test-key-for-loopback/);
});

test('tool errors remain local and overly large outputs are visibly clipped', async t => {
  const { session, calls, events, cwd } = await setup(t, (res, i) => {
    if (i === 1) return reply(res, { tool_calls: [
      call('fail', 'read_file', { path: 'missing.ts' }),
      call('long', 'read_file', { path: 'long.ts' }),
    ] });
    reply(res, { content: 'ok' });
  });
  await fs.writeFile(path.join(cwd, 'long.ts'), 'x'.repeat(14000));
  await session.send('read both');
  const results = calls[1].payload.messages.filter(m => m.role === 'tool');
  assert.doesNotMatch(results[0].content, /foreshadow-api-|ENOENT/);
  assert.match(results[1].content, /Truncated/);
  assert.ok(results[1].content.length < 12100);
  assert.ok(events.some(e => e.status === 'error'));
});

test('native endpoints are explicit and protocol / model / budget must agree', () => {
  const sample = { model, protocol: 'gemini', endpoint: 'https://example.org/v1beta/models/sample-model:generateContent', apiKey };
  assert.deepEqual(validateApi(sample), sample);
  assert.throws(() => validateApi({ ...sample, model: 'other' }), /一致/);
  for (const protocol of ['anthropic', 'openai', 'unknown', '__proto__']) {
    assert.throws(() => validateApi({ ...sample, protocol }));
  }
  for (const contextBudget of [0, 42, null, '16000', Infinity]) assert.throws(() => validateApi({ ...sample, contextBudget }));
  for (const query of ['?key=x', '?apiKey=x', '?access_token=x', '?x-goog-api-key=x']) {
    assert.throws(() => validateApi({ ...sample, endpoint: sample.endpoint + query }));
  }
});

test('Anthropic groups parallel results, reports cache usage and does not retain tool or thinking blocks', async t => {
  const { session, calls, events } = await setup(t, (res, i) => {
    const content = i === 1 ? [
      { type: 'tool_use', name: 'read_file', id: 'a', input: { path: 'rate.ts' } },
      { type: 'tool_use', name: 'read_file', id: 'b', input: { path: 'missing.ts' } },
    ] : [{ type: 'thinking', thinking: 'hidden thought' }, { type: 'text', text: '完成' }];
    res.end(JSON.stringify({ content, usage: { input_tokens: 20, output_tokens: 6,
      cache_creation_input_tokens: 2, cache_read_input_tokens: 3 } }));
  }, 'off', { protocol: 'anthropic' });
  assert.equal((await session.send('问')).text, '完成');
  await session.send('问二');
  assert.ok(calls.every(c => c.anthropic && !c.gemini && !c.authorized && c.version === '2023-06-01' && c.path === '/v1/messages'));
  const { messages, tools, system, max_tokens } = calls[1].payload;
  assert.ok(max_tokens > 0 && system && tools[0].input_schema.properties.startLine);
  assert.deepEqual(messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.deepEqual(messages[2].content.map(b => b.tool_use_id), ['a', 'b']);
  assert.match(messages[2].content[0].content, /rate = 101/);
  assert.equal(messages[2].content[1].is_error, true);
  assert.doesNotMatch(JSON.stringify(calls[2].payload.messages), /tool_use|hidden thought|rate =/);
  assert.deepEqual(events.find(e => e.type === 'usage'), { type: 'usage', input: 25, output: 6, cached: 3 });
});

test('Gemini keeps native part signatures local to that turn and pairs optional function IDs', async t => {
  const { session, calls, events } = await setup(t, (res, i) => {
    const parts = i === 1 ? [
      { functionCall: { name: 'read_file', args: { path: 'rate.ts' }, id: 'a' }, thoughtSignature: 'opaque' },
      { functionCall: { name: 'list_dir', args: {} } },
    ] : [{ thought: true, text: 'hidden thought' }, { text: '完成' }];
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts } }],
      usageMetadata: { promptTokenCount: 26, candidatesTokenCount: 5, thoughtsTokenCount: 2, cachedContentTokenCount: 8 } }));
  }, 'off', { protocol: 'gemini' });
  assert.equal((await session.send('问')).text, '完成');
  await session.send('问二');
  assert.ok(calls.every(c => c.gemini && !c.anthropic && !c.authorized && c.path === '/v1beta/models/sample-model:generateContent'));
  const { contents, tools, systemInstruction } = calls[1].payload;
  assert.ok(tools[0].functionDeclarations[0].parameters.properties.endLine && systemInstruction.parts[0].text);
  assert.deepEqual(contents.map(m => m.role), ['user', 'model', 'user']);
  assert.equal(contents[1].parts[0].thoughtSignature, 'opaque');
  assert.deepEqual(contents[2].parts.map(p => p.functionResponse.id), ['a', undefined]);
  assert.match(contents[2].parts[0].functionResponse.response.output, /rate = 101/);
  assert.doesNotMatch(JSON.stringify([calls[2].payload.contents, events]), /opaque|hidden thought|rate =/);
  assert.deepEqual(events.find(e => e.type === 'usage'), { type: 'usage', input: 26, output: 7, cached: 8 });
});

test('same-batch calls share one read, later rounds and later turns recheck externally edited files', async t => {
  const { session, calls, events, cwd } = await setup(t, async (res, i) => {
    if (i === 1) return reply(res, { tool_calls: [
      call('a', 'read_file', { path: 'rate.ts', startLine: 1 }),
      call('b', 'read_file', { startLine: 1, path: 'rate.ts' }),
    ] });
    if (i === 2 || i === 4) {
      await fs.writeFile(path.join(cwd, 'rate.ts'), 'export const rate = ' + (i === 2 ? 102 : 103) + ';');
      return reply(res, { tool_calls: [call('c', 'read_file', { path: 'rate.ts' })] });
    }
    reply(res, { content: 'ok' });
  });
  const worker = session.tools.child;
  await session.send('repeat');
  assert.equal(JSON.stringify(calls[1]).match(/rate = 101/g).length, 1);
  assert.match(JSON.stringify(calls[2]), /rate = 102/);
  assert.doesNotMatch(JSON.stringify(calls[2]), /rate = 101/);
  assert.equal(events.find(e => e.type === 'context').deduplicated, 1);
  assert.equal(events.filter(e => e.source === 'batch_duplicate').length, 1);
  await session.send('refresh');
  assert.match(JSON.stringify(calls[4]), /rate = 103/);
  assert.doesNotMatch(JSON.stringify(calls[4]), /rate = 10[12]/);
  assert.equal(session.tools.child, worker);
});

test('a live direct peer projects new ranges while rechecking search and directory results', async t => {
  const {session, calls, cwd, events} = await setup(t, async (res, i) => {
    if (i === 2) await fs.writeFile(path.join(cwd, 'shipping.ts'), 'export const invoice = 370;');
    if (i > 2) return reply(res, { content: 'ok' });
    reply(res, { tool_calls: [
      call('line'+i, 'read_file', { path:'lines.ts', startLine:i, endLine:i }),
      call('tree'+i, 'list_dir', { maxDepth:1 }),
      call('find'+i, 'grep_search', { pattern:'invoice' }),
    ] });
  }, 'off');
  await fs.writeFile(path.join(cwd, 'lines.ts'), 'first page\nsecond page\n');
  const child=session.tools.child;
  await session.send('check the next section');
  const first=JSON.stringify(calls[1].payload.messages);
  const second=calls[2].payload.messages.filter(m=>m.role==='tool').slice(-3);
  assert.match(first,/first page/);
  assert.doesNotMatch(first,/second page|shipping.ts/);
  assert.match(second[0].content,/second page/);
  assert.doesNotMatch(second[0].content,/first page/);
  assert.match(second[1].content,/shipping\.ts/);
  assert.match(second[2].content,/invoice = 370/);
  assert.equal(session.tools.child,child);
  const secondRead=events.filter(e=>e.type==='tool'&&e.name==='read_file'&&e.status==='done')[1];
  assert.equal(secondRead.source,'swan_completed_hit');
  assert.equal(secondRead.prediction,undefined);
});

test('budget covers serialized requests and drops whole history pairs before pruning earlier tools', async t => {
  const { session, calls, events, cwd } = await setup(t, (res, i) => {
    if (i === 3) return reply(res, { tool_calls: [
      call('r1', 'read_file', { path: 'large.ts' }),
      call('r2', 'read_file', { path: 'second.ts' }),
      call('r3', 'read_file', { path: 'large.ts', startLine: 221, endLine: 222 }),
      call('bad', 'read_file', { path: 'large.ts', startLine: 4, endLine: 2 }),
    ] });
    reply(res, { content: 'ok' });
  }, 'off', { contextBudget: 16000 });
  const lines = Array.from({ length: 400 }, (_, i) => (i + 1) + ' 价格 ' + '商'.repeat(58) + '\r\n');
  await fs.writeFile(path.join(cwd, 'large.ts'), lines.join(''));
  await fs.writeFile(path.join(cwd, 'second.ts'), lines.join(''));
  await session.send('a'.repeat(5500));
  await session.send('b'.repeat(5500));
  await session.send('预算检查');
  const last = calls.at(-1).payload.messages;
  assert.deepEqual(last.map(m => m.role), ['system', 'user', 'assistant', 'tool', 'tool', 'tool', 'tool']);
  assert.match(last[3].content, /Truncated/);
  const result = JSON.parse(last[4].content);
  assert.equal(result.endLine, 160);
  assert.equal(result.nextStartLine, 161);
  assert.equal(result.byteLength, Buffer.byteLength(result.content));
  assert.equal(JSON.parse(last[5].content).content, lines.slice(220, 222).join(''));
  assert.match(last[6].content, /Tool failed/);
  const stats = events.at(-1);
  assert.equal(stats.historyDropped, 2);
  assert.equal(stats.requests, 2);
  assert.equal(stats.payloadBytes, calls[2].bytes + calls[3].bytes);
  assert.equal(stats.peakChars, Math.max(calls[2].chars, calls[3].chars));
  assert.ok(calls.every(c => c.chars <= 16000));
  assert.ok(stats.trimmedChars > 10000 && stats.toolChars > 9000 && stats.elapsedMs >= 0);
  await assert.rejects(session.send('\n'.repeat(10000) + 'z'), /预算/);
  assert.equal(events.at(-1).requests, 0);
});

test('cropping preserves valid JSON, complete rows and Unicode code points', () => {
  const { clip } = require('../context.cjs');
  const unicode = '🏕'.repeat(2000);
  const data = JSON.parse(clip(JSON.stringify({ content: unicode, startLine: 1, endLine: 1 }), 769));
  assert.ok(data.partialLine && data.content.length > 0 && data.content.length % 2 === 0);
  for (const key of ['entries', 'matches']) {
    const rows = Array.from({ length: 160 }, (_, i) => [i, 'a'.repeat(90)]);
    const text = clip(JSON.stringify({ columns: ['id', 'path'], [key]: rows }), 1000);
    const partial = JSON.parse(text);
    assert.ok(text.length <= 1000 && partial.isTruncated && partial[key].length > 0 && partial[key].length < 160);
    assert.deepEqual(partial[key], rows.slice(0, partial[key].length));
  }
});

for (const strategy of ['smart', 'adaptive']) {
  test(strategy + ' passes task and Git settings to the real CLI without sending telemetry', async t => {
    const { session, calls, events, cwd } = await setup(t, (res, i) => {
      if (i === 1) return reply(res, { tool_calls: [call('main', 'read_file', { path: 'main.ts' })] });
      if (i === 2) return reply(res, { tool_calls: [call('rate', 'read_file', { path: 'rate.ts' })] });
      reply(res, { content: 'ok' });
    }, strategy);
    assert.deepEqual(session.tools.child.spawnargs.slice(1), [
      cliPath, 'direct', '--workspace', cwd, '--prefetch', strategy, '--task-type', 'test', '--git-history'
    ]);
    await session.send('inspect');
    assert.match(JSON.stringify(calls[2]), /rate = 101/);
    assert.doesNotMatch(JSON.stringify(calls), /taskType|prediction|gitHistory|swan_completed_hit/);
    const hits = events.filter(e => e.status === 'done' && e.source?.startsWith('swan_'));
    assert.equal(events.at(-1).cacheHits, hits.length);
    for (const hit of hits) if (hit.prediction) assert.equal(hit.prediction.taskType, 'test');
  });
}

test('API default is adaptive with no Git history, and balanced/off discard stale options', async t => {
  const { session, cwd } = await setup(t, () => assert.fail('no model request expected'));
  const prefix = [cliPath, 'direct', '--workspace', cwd, '--prefetch'];
  await session.start({ cwd, model });
  assert.deepEqual(session.tools.child.spawnargs.slice(1), [...prefix, 'adaptive', '--task-type', 'auto']);
  for (const prefetch of ['balanced', 'off']) {
    await session.start({ cwd, model, prefetch, taskType: 'edit', gitHistory: true });
    assert.deepEqual(session.tools.child.spawnargs.slice(1), [...prefix, prefetch]);
  }
});

test('incomplete results and refusals do not contaminate history or trigger tools', async t => {
  const { session, calls, events } = await setup(t, (res, i) => {
    if (i <= 2) {
      const message = i === 1 ? { content: 'partial' } : { tool_calls: [call('a', 'list_dir', {})] };
      return res.end(JSON.stringify({ choices: [{ message, finish_reason: 'length' }] }));
    }
    if (i === 3) return reply(res, { refusal: 'declined' });
    reply(res, { content: 'ok' });
  });
  assert.equal((await session.send('incomplete answer')).text, 'partial');
  await assert.rejects(session.send('incomplete tool'), /完整/);
  assert.equal((await session.send('refused')).text, 'declined');
  await session.send('valid');
  assert.ok(calls.every(c => c.payload.messages.length === 2));
  assert.ok(!events.some(e => e.type === 'tool'));
  assert.ok(events.some(e => e.type === 'notice'));
});

test('concurrent literal searches preserve provider call IDs, duplicate handling and serial read boundaries',async t=>{
  const {session,calls,events}=await setup(t,(res,i)=>{
    if(i>1)return reply(res,{content:'done'});
    return reply(res,{tool_calls:[
      call('a','grep_search',{pattern:'rate ='}),
      call('b','grep_search',{pattern:'import'}),
      call('c','grep_search',{pattern:'absent'}),
      call('d','grep_search',{pattern:'import'}),
      call('e','read_file',{path:'main.ts'}),
      call('f','grep_search',{pattern:'101'}),
    ]});
  });
  assert.equal((await session.send('Search for related entries')).text,'done');
  const tools=calls[1].payload.messages.filter(m=>m.role==='tool');
  assert.deepEqual(tools.map(t=>t.tool_call_id),['a','b','c','d','e','f']);
  assert.match(tools[0].content,/rate = 101/);
  assert.match(tools[1].content,/Duplicate/);
  assert.match(tools[3].content,/import/);
  assert.doesNotMatch(tools[2].content,/rate = 101/);
  assert.match(tools[4].content,/import/);
  assert.match(tools[5].content,/101/);
  const trail=events.filter(e=>e.type==='tool');
  assert.deepEqual(trail.slice(0,3).map(e=>e.status),['running','running','running']);
  assert.equal(trail.filter(e=>e.status==='done').length,6);
  assert.equal(trail.filter(e=>e.source==='batch_duplicate').length,1);
  assert.equal(calls.length,2);
});

test('cancelling a group drains all pending RPCs and permits a clean next turn',{timeout:12000},async t=>{
  const {session,calls}=await setup(t,(res,i)=>{
    if(i===1)return reply(res,{tool_calls:['rate','import','missing','const'].map((pattern,n)=>
      call('g'+n,'grep_search',{pattern}))});
    return reply(res,{content:'ready'});
  });
  const worker=session.tools;
  const emit=session.emit;
  let running=0,peak=0;
  session.emit=e=>{
    emit(e);
    if(e.type==='tool'&&e.status==='running'&&++running===4){
      queueMicrotask(()=>{peak=worker.pending.size;session.stop();});
    }
  };
  assert.equal((await session.send('first search')).status,'interrupted');
  assert.equal(peak,4);
  assert(worker.closed);
  assert.equal(worker.pending.size,0);
  assert.equal((await session.send('second turn')).text,'ready');
  assert.notEqual(worker,session.tools);
  assert.equal(calls.length,2);
  assert.doesNotMatch(JSON.stringify(calls[1].payload.messages),/first search/);
});

test('an API turn reuses one connection only within its own tool loop',async t=>{
  const {session,calls}=await setup(t,(res,i)=>{
    if(i%3)return reply(res,{tool_calls:[call('read'+i,'read_file',{path:'main.ts'})]});
    reply(res,{content:'ok'});
  });
  for(const prompt of ['first','second'])assert.equal((await session.send(prompt)).text,'ok');
  assert.equal(calls.length,6);
  assert.equal(new Set(calls.slice(0,3).map(x=>x.port)).size,1);
  assert.equal(new Set(calls.slice(3).map(x=>x.port)).size,1);
  assert(calls[0].port>0&&calls[0].port!==calls[3].port);
});

test('respect Connection close and never repeat a failed POST even on a reused connection',async t=>{
  const {session,calls,events}=await setup(t,(res,i)=>{
    if(i===1)res.setHeader('Connection','close');
    if(i<=2)return reply(res,{tool_calls:[call('read'+i,'list_dir',{})]});
    if(i===3)return res.destroy();
    reply(res,{content:'ok'});
  });
  await assert.rejects(session.send('inspect'),/无法连接模型 API/);
  assert.equal(calls.length,3);
  assert.notEqual(calls[1].port,calls[0].port);
  assert.equal(calls[1].port,calls[2].port);
  assert.equal(events.findLast(e=>e.type==='context').requests,3);
  assert.equal((await session.send('follow up')).text,'ok');
  assert.equal(calls.length,4);
  assert.doesNotMatch(JSON.stringify(calls[3].payload.messages),/inspect/);
});

test('an oversized search drops requested excerpts before exact matches',()=>{
  const {clip}=require('../context.cjs');
  const matches=[['main.ts',1,4,'const year = 2026;'],['src/year.ts',32,5,'export function year() {']];
  const packet=JSON.stringify({matches,context:[{file:'main.ts',content:'data'.repeat(300)}]});
  const result=JSON.parse(clip(packet,200));
  assert.deepEqual(result.matches,matches);
  assert.equal(result.contextTruncated,true);
  assert(!result.context);
});

test('checks nested table arguments after JSON decoding before a local read',async t=>{
  const {session,calls}=await setup(t,res=>{
    const request=call('table','query_table',{id:'M1',action:'count',where:[{column:'name',op:'eq',value:apiKey}]});
    request.function.arguments=request.function.arguments.replace('test','\\u0074est');
    reply(res,{tool_calls:[request]});
  });
  await assert.rejects(session.send('Count matching rows',{queryTable:()=>assert.fail('must not read')}),/敏感信息/);
  assert.equal(calls.length,1);
});

function eventStream(res){
  res.setHeader('Content-Type','text/event-stream; charset=utf-8');
  res.write(': keep-alive\r\n\r\n');
  return row=>res.write('data: '+(row==='[DONE]'?row:JSON.stringify(row))+'\r\n\r\n');
}
const delta=(delta,finish_reason=null)=>({choices:[{delta,finish_reason,index:0}]});

test('streaming previews arrive before completion, protect key fragments and keep one final answer',async t=>{
  let next;
  const {events,session,calls}=await setup(t,(res,i)=>{
    if(i===2)return reply(res,{content:'legacy JSON server'});
    const row=eventStream(res);
    row(delta({reasoning_content:'internal',content:'<think>hidden</think>预览 '+apiKey.slice(0,9)}));
    next=()=>{
      row(delta({content:apiKey.slice(9)+' 完整'},'stop'));
      row({choices:[],usage:{prompt_tokens:157,completion_tokens:9,prompt_tokens_details:{cached_tokens:127}}});
      row('[DONE]');res.end();
    };
  },'off',{stream:true});
  const pending=session.send('question');
  await untilEvent(events,'preview');
  assert.deepEqual(events.filter(e=>e.type==='preview'),[{type:'preview',text:'预览 '}]);
  assert(!events.some(e=>e.type==='delta'));
  next();
  const answer=await pending;
  assert.equal(answer.text,'预览 [redacted] 完整');
  assert.deepEqual(events.filter(e=>e.type==='delta'),[{type:'delta',text:answer.text}]);
  assert(calls[0].payload.stream&&calls[0].payload.stream_options.include_usage);
  assert.deepEqual(events.find(e=>e.type==='usage'),{type:'usage',input:157,output:9,cached:127});
  assert.equal((await session.send('two')).text,'legacy JSON server');
  assert.deepEqual(calls[1].payload.messages.filter(m=>m.role==='assistant'),[{role:'assistant',content:answer.text}]);
  assert.doesNotMatch(JSON.stringify([events,calls]),/internal|hidden|test-key-/);
});

async function untilEvent(events,type){
  const start=Date.now();
  while(!events.some(e=>e.type===type)){
    assert(Date.now()-start<8000,'no '+type+' event');
    await new Promise(resolve=>setTimeout(resolve,10));
  }
}

test('streamed parallel calls use completed arguments and the same read-only budget in original order',async t=>{
  const {events,calls,session}=await setup(t,(res,i)=>{
    const row=eventStream(res);
    if(i===1){
      row(delta({tool_calls:[
        {index:0,id:'a',type:'function',function:{name:'read_file',arguments:'{"path":"main'}},
        {index:1,id:'b',type:'function',function:{name:'list_dir',arguments:'{'}}
      ]}));
      row(delta({tool_calls:[{index:1,function:{arguments:'}'}},{index:0,function:{arguments:'.ts"}'}}]},'tool_calls'));
    }else row(delta({content:'done'},'stop'));
    row('[DONE]');res.end();
  },'off',{stream:true});
  assert.equal((await session.send('Read')).text,'done');
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].payload.messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id),['a','b']);
  assert.equal(events.filter(e=>e.type==='tool'&&e.status==='done').length,2);
  assert.equal(events.find(e=>e.type==='context').requests,2);
});

test('incomplete stream cannot execute even a complete tool frame, retry or populate history',async t=>{
  const {events,calls,session}=await setup(t,(res,i)=>{
    const row=eventStream(res);
    if(i===1)row(delta({tool_calls:[{index:0,...call('tool-1','list_dir',{})}]},'tool_calls'));
    else row(delta({content:'result'},'stop'));
    if(i===2)row({error:{message:'internal server detail'}});
    if(i!==1)row('[DONE]');
    res.end();
  },'off',{stream:true});
  await assert.rejects(session.send('lost'),/未返回有效/);
  await assert.rejects(session.send('stream error'),/未返回有效/);
  assert(!events.some(e=>e.type==='tool'||e.type==='delta'));
  assert.equal((await session.send('new question')).text,'result');
  assert.equal(calls.length,3);
  assert.equal(calls[2].payload.messages.length,2);
  assert.doesNotMatch(JSON.stringify(events),/internal server detail/);
});

test('cancelling a streamed response discards the preview and unlocks the session',async t=>{
  const {events,calls,session}=await setup(t,(res,i)=>{
    if(i===2)return reply(res,{content:'new answer'});
    eventStream(res)(delta({content:'pending reply'}));
  },'off',{stream:true});
  const response=session.send('question');
  await untilEvent(events,'preview');
  session.stop();
  assert.equal((await response).status,'interrupted');
  assert(!events.some(e=>e.type==='delta'));
  assert.equal((await session.send('next')).text,'new answer');
  assert.equal(calls.length,2);
  assert.equal(calls[1].payload.messages.length,2);
});

test('Anthropic streamed tool blocks hide thinking and use the final cumulative usage once',async t=>{
  const {events,calls,session}=await setup(t,(res,i)=>{
    const row=eventStream(res);
    row({type:'message_start',message:{content:[],usage:{input_tokens:12,cache_read_input_tokens:23,cache_creation_input_tokens:2,output_tokens:1}}});
    row({type:'ping'});
    row({type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}});
    row({type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'private internal'}});
    row({type:'content_block_stop',index:0});
    row({type:'content_block_start',index:1,content_block:i===1?{type:'tool_use',id:'a',name:'read_file',input:{}}:{type:'text',text:''}});
    if(i===1){
      for(const s of ['{"path":','"rate.ts"}'])row({type:'content_block_delta',index:1,delta:{type:'input_json_delta',partial_json:s}});
    }else row({type:'content_block_delta',index:1,delta:{type:'text_delta',text:'final answer'}});
    row({type:'content_block_stop',index:1});
    row({type:'message_delta',delta:{stop_reason:i===1?'tool_use':'end_turn'},usage:{output_tokens:8}});
    row({type:'message_stop'});
    res.end();
  },'off',{stream:true,protocol:'anthropic'});
  assert.equal((await session.send('read')).text,'final answer');
  assert(calls.every(q=>q.anthropic&&q.payload.stream));
  assert.equal(calls[1].payload.messages[1].content[0].input.path,'rate.ts');
  assert.deepEqual(events.filter(e=>e.type==='usage'),Array(2).fill({type:'usage',input:37,output:8,cached:23}));
  assert.doesNotMatch(JSON.stringify([events,calls]),/private internal/);
});

test('Gemini uses only the explicitly supplied streaming address and keeps whole signed calls',async t=>{
  const {events,calls,session}=await setup(t,(res,i)=>{
    const row=eventStream(res);
    row({candidates:[{content:{parts:[{thought:true,text:'internal'}]}}]});
    row({candidates:[{finishReason:'STOP',content:{parts:[i===1?
      {functionCall:{name:'list_dir',args:{}},thoughtSignature:'preserve'}:{text:'complete'}]}}],
      usageMetadata:{promptTokenCount:16,candidatesTokenCount:9,thoughtsTokenCount:42,cachedContentTokenCount:4}});
    res.end();
  },'off',{stream:true,protocol:'gemini'});
  assert.equal((await session.send('read')).text,'complete');
  assert(calls.every(q=>q.gemini&&!Object.hasOwn(q.payload,'stream')&&q.path.endsWith(':streamGenerateContent?alt=sse')));
  assert.equal(calls[1].payload.contents[1].parts[0].thoughtSignature,'preserve');
  assert.deepEqual(events.filter(e=>e.type==='usage'),Array(2).fill({type:'usage',input:16,output:51,cached:4}));
  assert.doesNotMatch(JSON.stringify([events,calls]),/internal/);
  assert.throws(()=>validateApi({endpoint:'https://example.test/models/sample-model:streamGenerateContent',model,apiKey,protocol:'gemini'}),/alt=sse/);
});

test('read-only groups overlap files, preserve IDs and measure schema bytes',async t=>{
  const {session,events,calls}=await setup(t,(res,i)=>reply(res,i===1?{tool_calls:[
    call('a','read_file',{path:'main.ts'}),call('b','read_file',{path:'rate.ts'}),
    call('c','read_file',{path:'rate.ts'}),call('d','list_dir',{path:'.'})
  ]}:{content:'done'}));
  await session.send('Check these modules');
  const results=calls[1].payload.messages.filter(m=>m.role==='tool');
  assert.deepEqual(results.map(m=>m.tool_call_id),['a','b','c','d']);
  assert.match(results[0].content,/import/);
  assert.match(results[1].content,/Duplicate/);
  assert.match(results[2].content,/101/);
  assert.deepEqual(events.filter(e=>e.type==='tool').slice(0,2).map(e=>e.status),['running','running']);
  const summary=events.at(-1);
  assert.equal(summary.parallelReads,2);
  assert.equal(summary.schemaBytes,calls.reduce((n,r)=>n+Buffer.byteLength(JSON.stringify(r.payload.tools)),0));
  assert.equal(summary.payloadBytes,calls.reduce((n,r)=>n+r.bytes,0));
});
test('a failed read can be corrected, identical failed groups stop before a fourth response',async t=>{
  for(const repeated of [false,true]){
    const {session,events,calls}=await setup(t,(res,i)=>reply(res,i<=3?{
      tool_calls:[call('step'+i,'read_file',{path:i===3&&!repeated?'main.ts':'absent.ts'})]
    }:{content:'recovered'}));
    if(repeated){
      await assert.rejects(session.send('Explore files'),/连续两轮/);
      assert.equal(calls.length,3);
      assert.equal(events.at(-1).stalled,1);
      assert.equal(events.filter(e=>e.type==='tool'&&e.status==='error').length,2);
    }else{
      assert.equal((await session.send('Explore files')).text,'recovered');
      assert.equal(calls.length,4);
      assert.equal(events.at(-1).recovered,1);
    }
    assert.equal(events.at(-1).failedReadGroups,2);
    assert.match(calls[1].payload.messages.at(-1).content,/different read/);
  }
});

test('an unchanged successful read produces a bounded in-band hint with no extra request',async t=>{
  const {session,calls,events}=await setup(t,(res,i)=>reply(res,i<=3?{
    tool_calls:[call('r'+i,'read_file',{path:'main.ts'})]
  }:{content:'done'}));
  assert.equal((await session.send('check files',{monitorReads:true})).text,'done');
  assert.equal(calls.length,4);
  assert.match(calls[3].payload.messages.at(-1).content,/identical read/);
  assert.equal(events.at(-1).repeatedReads,1);
});
test('verified read recovery uses a hint only after failure and preserves the stop guard',async t=>{
  const {session,calls}=await setup(t,(res,i)=>reply(res,{
    tool_calls:[call('r'+i,'read_file',{path:'absent.ts'})]
  }));
  await assert.rejects(session.send('check files',{recoveryHint:true}),/连续两轮/);
  assert.equal(calls.length,3);
  assert.match(calls[1].payload.messages.at(-1).content,/exact path/);
});
