'use strict';

// From the repository root: npm run build && npm --prefix desktop run test:ui
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { _electron } = require('playwright-core');
const executablePath = process.argv[2] ? path.resolve(process.argv[2]) : require('electron');

const desktop = path.resolve(__dirname, '..');
const temp = fs.realpathSync.native(os.tmpdir());
const root = fs.mkdtempSync(path.join(temp, 'foreshadow-ui-'));
const profile = path.join(root, 'profile');
const cart = path.join(root, 'cart-app');
const catalog = path.join(root, 'catalog-api');
let app, release;
const calls = [];
const server = http.createServer(async (req, res) => {
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  calls.push(JSON.parse(Buffer.concat(parts).toString()));
  const answer = message => res.end(JSON.stringify({ usage:{prompt_tokens:400,completion_tokens:15}, choices: [{ message: { role: 'assistant', ...message } }] }));
  const read = file => answer({ tool_calls: [{
    id: 'read' + calls.length, type: 'function',
    function: { name: 'read_file', arguments: JSON.stringify({ path: file }) }
  }] });
  if (calls.length === 1) read('src/cart.ts');
  else if (calls.length === 2) read('src/price.ts');
  // Keep the task busy until the next draft has survived a project switch.
  else if (calls.length === 3) release = () => answer({ content: 'Both files read.' });
  else if (calls.length === 5) answer({ content:'<<<FILE review.json>>>\n{bad}' });
  else if (calls.length === 6) answer({ content:'<<<FILE review.json>>>\n{"ok":true}' });
  else answer({ content: 'Follow-up received.' });
});

function fixtures() {
  fs.mkdirSync(profile);
  fs.mkdirSync(path.join(cart, 'src'), { recursive: true });
  fs.mkdirSync(catalog);
  fs.writeFileSync(path.join(cart, 'src/cart.ts'),
    'import { price } from "./price.js";\n\nexport function subtotal(n: number) {\n  return price * n;\n}\n');
  fs.writeFileSync(path.join(cart, 'src/price.ts'), 'export const price = 42;\n');
  fs.writeFileSync(path.join(cart, 'src/测试 文件.ts'), 'export const total = 0;\n');
  fs.writeFileSync(path.join(catalog, 'index.py'), 'value = 12\n');
  const task = (id, cwd, title) => ({
    id, cwd, title, provider: 'codex', model: '', mode: 'read-only', prefetch: 'adaptive',
    status: 'completed', updatedAt: Date.now(), messages: [{ role: 'user', text: title }]
  });
  const example=task('a2',cart,'跟踪小计');
  example.messages.push(...Array.from({length:5},(_,i)=>({
    id:'page'+i,role:'tool',name:'read_material',detail:'chunk-'+i,status:i===4?'error':'done'
  })),{role:'assistant',text:'The requested snapshot was truncated.'});
  fs.writeFileSync(path.join(profile, 'history.json'), JSON.stringify({
    cwd: cart, tasks: [task('a1', cart, '检查价格'), example, task('b1', catalog, '检查目录')]
  }));
}

async function until(check, label) {
  const deadline = Date.now() + 15000;
  do {
    const done = await check();
    if (done) return done;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error('Timeout waiting for ' + label);
}

async function smoke() {
  fixtures();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions';
  // A non-existent explicit executable disables Codex discovery, even on a signed-in machine.
  const env = { ...process.env, FORESHADOW_CODEX_PATH: path.join(root, 'absent'), NO_PROXY: '127.0.0.1' };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath, args: [...(process.argv[2] ? [] : [desktop]), '--user-data-dir=' + profile], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(12000);
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
  const state = () => page.evaluate(() => window.foreshadow.getState());
  const view = match => until(async () => {
    const s = await state();
    return match(s) && s;
  }, String(match));
  const $ = selector => page.locator(selector);
  const click = selector => $(selector).first().click();
  const press = key => page.keyboard.press(key);
  const prompt = $('#prompt');
  const draft = text => until(async () => (await prompt.inputValue()) === text, 'draft ' + text);
  const otherProject = () => $('.task-group').filter({ hasText: 'catalog-api' }).locator('.project-new').click();

  await view(s => s.cwd === cart && s.connection.error);
  await $('#history .task-group').nth(1).waitFor();
  await click('.pin-task');
  await $('.pin-task[aria-pressed="true"]').waitFor();
  assert.equal(await $('.pin-task[aria-pressed="true"]').count(), 1);
  await press('Control+k');
  await click('[data-group="tasks"]');
  await $('#quickQuery').fill('小计');
  await press('Enter');
  await view(s => s.activeId === 'a2');
  await press('F2');
  await $('#titleEdit').fill('unsaved');
  await press('Escape');
  assert.equal(await $('#title').textContent(), '跟踪小计');
  await click('#title');
  await $('#titleEdit').fill('小计核对 · Q2');
  await press('Enter');
  await view(s => s.sessions.some(v => v.id==='a2' && v.title==='小计核对 · Q2'));
  await $('#title').filter({hasText:'小计核对 · Q2'}).waitFor();
  assert.equal(await $('#messages .message.user').first().innerText().then(s=>s.includes('跟踪小计')), true);
  await $('.read-group').waitFor();
  assert.equal(await $('.read-group .message.tool').count(),4);
  assert.equal(await $('.read-group[open]').count(),0);
  assert(await $('#messages > .tool.failed').isVisible());
  await press('Control+f');
  await $('#chatQuery').fill('chunk-1');
  await $('.read-group[open] .tool[open]').first().waitFor();
  assert.equal(await $('.read-group[open] .tool[open]').count(),1);
  await press('Escape');
  await click('#newTask');
  await view(s => !s.activeId);
  await prompt.fill('保留我的草稿');
  await press('Control+k');
  await $('#quickQuery').fill('SNAPSHOT');
  await $('#quickList .quick-item').filter({hasText:'snapshot was truncated'}).waitFor();
  await press('Enter');
  await view(s => s.activeId === 'a2');
  await $('#chatQuery').waitFor();
  assert.equal(await $('#chatQuery').inputValue(),'SNAPSHOT');
  assert.equal(await page.evaluate(()=>CSS.highlights.get('fs-current')?.size),1);
  await press('Escape');
  await click('#newTask');
  await view(s => !s.activeId);
  await draft('保留我的草稿');
  await prompt.fill('查看 @car');
  await $('#inlineList .quick-item').first().waitFor();
  await press('Enter');
  assert.match(await prompt.inputValue(), /@src\/cart\.ts/);
  await prompt.fill('/test');
  await press('Enter');
  assert.match(await prompt.inputValue(), /边界/);
  await prompt.fill('查看 ');
  await press('Control+p');
  await $('#quickQuery').fill('cart.ts');
  await $('#quickList .quick-item[title="src/cart.ts"]').waitFor();
  await press('Enter');
  await $('#fileBody .source').waitFor();
  await page.evaluate(() => {
    const n = document.querySelector('#fileBody .source').firstChild;
    const r = document.createRange();
    r.setStart(n, n.data.indexOf('export function'));
    r.setEnd(n, n.data.indexOf('\n}') + 2);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await click('#citeFile');
  assert.match(await prompt.inputValue(), /@src\/cart\.ts#L3-L5/);
  await click('#closeInspector');
  await press('Control+p');
  await $('#quickQuery').fill('测试');
  await $('#quickList .quick-item[title="src/测试 文件.ts"]').waitFor();
  await press('Shift+Enter');
  assert.match(await prompt.inputValue(), /@src\/cart\.ts#L3-L5\s+@"src\/测试 文件\.ts"/);

  await prompt.fill('草稿 A');
  await $('#mode').selectOption('workspace-write');
  await otherProject();
  await view(s => s.cwd === catalog && !s.activeId);
  await draft('');
  assert.equal(await $('#mode').inputValue(), 'read-only');
  await prompt.fill('草稿 B');
  await press('Control+k');
  await click('[data-group="projects"]');
  await $('#quickList .quick-item').filter({ hasText: 'cart-app' }).click();
  await view(s => s.cwd === cart);
  await draft('草稿 A');
  await prompt.fill('');
  // Even if the visible composer is empty, an unsent draft in the other
  // project must survive a cancelled quit. The native dialog sees no text.
  await state();
  const quit=await app.evaluate(({app,dialog})=>{
    let prompt;
    const old=dialog.showMessageBoxSync;
    dialog.showMessageBoxSync=(_window,data)=>{prompt=data;return 0;};
    app.quit();
    dialog.showMessageBoxSync=old;
    return prompt;
  });
  assert.equal(quit.cancelId,0);
  assert.match(quit.detail,/草稿与附件|Unsent drafts/);
  assert.doesNotMatch(JSON.stringify(quit),/草稿 B|cart-app|catalog-api/);
  assert.doesNotMatch(fs.readFileSync(path.join(profile,'history.json'),'utf8'),/草稿 [AB]/);
  await click('#connections');
  await click('#demo');
  await view(s => s.activeId && !s.busy);
  await click('#readTrail .rt-toggle');
  assert.equal(await $('.rt-row').count(), 2);
  assert.equal(await $('.rt-action').count(), 0);
  assert.equal(await $('.rt-overview .rt-forecast strong').innerText(), '1');
  await press('Escape');
  await press('Control+f');
  await $('#chatQuery').fill('price.ts');
  assert(await page.evaluate(() => CSS.highlights.get('fs-results').size >= 2));
  await press('Enter');
  await press('Escape');
  assert.equal(await $('#chatSearch').isVisible(), false);
  await click('#newTask');
  await view(s => !s.activeId);

  await click('#connections');
  await $('#endpoint').fill(endpoint);
  await $('#apiModel').fill('offline-fixture');
  await click('#saveApi');
  await view(s => s.api.ready && s.api.endpoint === endpoint);
  assert.equal(await $('#model').inputValue(), 'api');
  await click('#memoryOpen');
  const canLearn=await $('#learnPerformance').isEnabled();
  if(canLearn){
    assert(!await $('#learnPerformance').isChecked());
    await $('#learnPerformance').check();
    await click('#saveMemory');
    await $('#memoryDialog').waitFor({state:'hidden'});
  }else await press('Escape');
  await prompt.fill('Explore the repo. Read the two files.');
  await click('#send');
  const active = await view(s => s.busy && s.messages.filter(m => m.role === 'tool' && m.status === 'done').length === 2);
  await until(() => release, 'two completed local reads');
  assert.match(JSON.stringify(calls[1].messages.at(-1)), /subtotal/);
  assert.match(JSON.stringify(calls[2].messages.at(-1)), /price = 42/);
  await prompt.fill('接着解释');
  await press('Shift+Enter');
  await page.keyboard.insertText('单价');
  await draft('接着解释\n单价');
  assert((await state()).busy);
  await click('#readTrail .rt-toggle');
  await $('.rt-action').nth(1).click();
  const next = await prompt.inputValue();
  assert.match(next, /接着解释\n单价\s+@src\/cart\.ts/);
  await otherProject();
  await view(s => s.cwd === catalog);
  await draft('草稿 B');
  await click('.task.running .session');
  await view(s => s.activeId === active.activeId);
  await draft(next);
  await press('Control+k');
  await $('#quickQuery').fill('文件');
  release();
  await view(s => !s.busy);
  await $('#progress').waitFor({ state: 'hidden' });
  assert.equal(calls.length, 3);
  assert.equal(await prompt.inputValue(), next);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'quickQuery');
  await press('Escape');
  if(canLearn){
    assert((await state()).strategy?.rateable);
    await click('#stats');
    await click('#executionPass');
    await view(s=>s.execution?.pass===true);
    await click('#turnPass');
    await view(s=>s.strategy?.pass===true);
    await press('Escape');
    await click('#memoryOpen');
    assert(await $('#learnPerformance').isChecked());
    await click('#clearPerformance');
    await click('#clearPerformance');
    await $('#clearPerformance').waitFor({state:'hidden'});
    await press('Escape');
    await view(s=>!s.strategy);
    console.log('Performance feedback and reset passed.');
  }
  await click('#send');
  await view(s => !s.busy && s.messages.some(m => m.role === 'assistant' && m.text === 'Follow-up received.'));
  assert.equal(calls.length, 4);
  assert.equal(calls[3].messages.at(-1).content, next.trim());
  // The IPC state can finish before the coalesced event repaints the chat.
  await $('#progress').waitFor({state:'hidden'});
  await until(()=>prompt.isEnabled(),'composer becomes editable');
  await prompt.focus();
  await press('ArrowUp');
  await draft(next.trim());
  await prompt.fill('');
  await click('.reuse-question');
  await draft('Explore the repo. Read the two files.');
  assert.equal(calls.length, 4);
  await click('#executionOpen');
  assert.equal(await $('#executionPanel [data-level="lite"]').getAttribute('aria-pressed'),'true');
  await click('#executionPanel [data-level="auto"]');
  assert.equal(await $('#executionPanel [data-level="auto"]').getAttribute('aria-pressed'),'true');
  assert(!(await $('#executionRepair').isChecked()));
  await click('#executionPanel [data-level="heavy"]');
  await $('#executionFiles').fill('review.json(ok)');
  await click('#executionPanel summary');
  await $('#executionRules').fill('type review.json.ok boolean');
  await $('#executionSample').check();
  await $('#executionMinutes').selectOption('6');
  await $('#executionRepair').check();
  await click('#executionApply');
  await prompt.fill('Review the result and return a JSON object.');
  await click('#send');
  await view(s=>!s.busy&&s.execution?.fixed===true);
  const graded=await state();
  assert.equal(graded.execution.level,'heavy');
  assert.equal(graded.execution.minutes,6);
  assert.equal(graded.execution.expired,false);
  assert.equal(graded.execution.verification.passed,1);
  assert(!JSON.stringify(calls).includes('type review.json.ok boolean'));
  assert.equal(graded.execution.attempts,2);
  assert.equal(graded.meter.rows.at(-1).total,830);
  assert.equal(graded.meter.rows.at(-1).requests,2);
  assert.equal(calls.length,6);
  assert.match(calls[5].messages.at(-1).content,/invalid JSON review.json/);
  assert.match(calls[5].messages.at(-1).content,/required top-level keys: ok/);
  await click('#executionOpen');
  assert.equal(await $('#executionFiles').inputValue(),'');
  assert.equal(await $('#executionRules').inputValue(),'');
  assert(!await $('#executionSample').isChecked());
  assert.equal(await $('#executionMinutes').inputValue(),'0');
  assert(!(await $('#executionRepair').isChecked()));
  await press('Escape');
  console.log('2.0 execution settings, verified correction and metering passed.');
  assert.deepEqual(errors, []);
  console.log('UI smoke passed: search, file mentions, project drafts, local demo and loopback follow-up.');
}

smoke().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  server.closeAllConnections();
  server.close();
  try { await app?.close(); }
  finally {
    assert.equal(path.dirname(fs.realpathSync.native(root)), temp);
    assert(path.basename(root).startsWith('foreshadow-ui-'));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
