// Optional integration check. Point this at an existing npm installation of the
// official DSH release. It does not boot a provider or send any model requests.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as plugin from './index.js';

const host = createRequire(resolve(process.argv[2] || '.', 'package.json'));
const load = name => import(pathToFileURL(host.resolve(name)).href);
const { Context } = await load('@deepseek-ai/cordis');
const { LocalAttachmentStore } = await load('@deepseek-ai/dsh-attachment-local');
const { createUserMessage } = await load('@deepseek-ai/dsh-llm/message');
const home = await mkdtemp(resolve('.foreshadow-sdk-'));
try {
  const ctx = new Context();
  await ctx.plugin(LocalAttachmentStore, { dshHome: home });
  await ctx.plugin(plugin);
  const source = '归档说明。'.repeat(1700) + '回收支出 830 万元。';
  const attachment = await ctx.attachments.saveFile({ name: 'memo.md', data: Buffer.from(source) });
  async function run(text) {
    const user = createUserMessage({
      source: { kind: 'user' },
      content: [{ type: 'text', text }, { type: 'file', attachment }],
    });
    const messages = [user];
    const result = await ctx.waterfall('agent/pre-step',
      { messages, signal: new AbortController().signal },
      async () => ({ kind: 'enter', messages }));
    assert.equal(result.messages[0], user);
    return result.messages;
  }
  assert.equal((await run('回收支出多少？')).length, 1);
  const messages = await run('[foreshadow:1] 回收支出多少？');
  assert.equal(messages.length, 2);
  const recall = messages[1];
  assert.equal(recall.source.forMessage, messages[0].id);
  assert.equal(recall.source.kind, 'foreshadow-evidence');
  assert.match(recall.content[0].text, /830/);
  assert.match(recall.content[0].text, /relevant/);
  const whole = await run('[foreshadow:1] 校对全文');
  assert.match(whole[1].content[0].text, /coverage/);
  assert.doesNotMatch(whole[1].content[0].text, /830/);
  console.log('DSH attachment + agent/pre-step verified', {
    original: source.length, injected: recall.content[0].text.length,
  });
} finally {
  await rm(home, { recursive: true, force: true });
}
