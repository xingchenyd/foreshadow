'use strict';
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');

// A two-file workspace is intentionally independent of the selected project.
// Read through the actual MCP handler, never an imitation of the cache.
async function runDemo(runtimeDir, emit, signal) {
  const { createDirectMcp } = require(path.join(runtimeDir, 'mcp', 'direct.js'));
  const root = await fs.mkdtemp(path.join(tmpdir(), 'foreshadow-sample-'));
  let session;
  let timer;
  try {
    await fs.writeFile(path.join(root, 'cart.ts'),
      'import { price } from "./price.js";\nexport const total = price * 3;\n');
    await fs.writeFile(path.join(root, 'price.ts'), 'export const price = 42;\n');
    let warmed;
    const ready = new Promise(resolve => { warmed = resolve; });
    session = createDirectMcp({
      workspaceRoot: root,
      prefetch: 'adaptive',
      onStats: event => { if (event.event === 'prefetch') warmed(event); }
    });
    const read = async (file, id) => {
      signal.throwIfAborted();
      const tool = {type:'tool', id, name:'read_file', detail:file};
      emit({...tool, status:'running'});
      const response = await session.server.handleJsonRpc({
        jsonrpc:'2.0', id, method:'tools/call',
        params:{name:'read_file', arguments:{path:file}}
      });
      const payload = response?.result?.structuredContent;
      if (!payload?.result) throw new Error('本地读取失败。');
      emit({...tool, status:'done', source:payload.source, waitMs:payload.waitMs, prediction:payload.prediction});
      return payload;
    };
    const cart = await read('cart.ts', '1');
    emit({type:'notice', text:'cart.ts 引用了 price.ts。等待本地预读结束，再请求这个文件。'});
    await Promise.race([ready, new Promise(resolve => { timer = setTimeout(resolve, 2500); })]);
    const price = await read('price.ts', '2');
    signal.throwIfAborted();
    const hit = price.source === 'swan_completed_hit';
    const msg = hit ? '第二次读取直接复用了预读缓存。' :
      price.source === 'swan_inflight_coalesced' ? '第二次读取复用了仍在进行的预读。' :
      '这次读取未命中预读缓存，已回退到普通读取。';
    const example = ' ```ts\n// cart.ts\n' + cart.result.content +
      '\n// price.ts\n' + price.result.content + '```';
    return {status:'completed', text:msg + '\n\n' + example.trimStart() +
      '\n\n本次只使用了两个临时文件，没有调用模型。为验证缓存复用，演示等待了预读完成，耗时不代表实际编程提速。'};
  } finally {
    clearTimeout(timer);
    await session?.close();
    for (const file of ['cart.ts', 'price.ts']) {
      await fs.rm(path.join(root, file), {force:true});
    }
    await fs.rmdir(root);
  }
}

module.exports = { runDemo };
