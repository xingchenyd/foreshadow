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

async function setup(t, respond, prefetch = 'balanced') {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-api-'));
  const calls = [];
  const events = [];
  const server = http.createServer(async (req, res) => {
    const body = [];
    for await (const data of req) body.push(data);
    calls.push({ payload: JSON.parse(Buffer.concat(body)), path: req.url, authorized: req.headers.authorization === 'Bearer ' + apiKey });
    respond(res, calls.length);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions';
  const session = new ApiSession({
    endpoint, apiKey, nodePath: process.execPath, cliPath,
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
  await session.start({ cwd, model, mode: 'read-only', prefetch });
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
  assert.equal(events.length, 0);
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
