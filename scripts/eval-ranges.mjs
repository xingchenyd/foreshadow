// npm run build && node scripts/eval-ranges.mjs [--root <snapshot>] [--runtime <dist/index.js>]
// Replay the same files through two builds by keeping --root fixed. No model or prefetch.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { root: { type: 'string' }, runtime: { type: 'string' } } });
const root = path.resolve(values.root ?? fileURLToPath(new URL('../', import.meta.url)));
const runtime = values.runtime ? pathToFileURL(values.runtime) : new URL('../dist/index.js', import.meta.url);
const { createDirectMcp } = await import(runtime.href);
const entries = await readdir(path.join(root, 'src'), { recursive: true, withFileTypes: true });
const files = entries.filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
  .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
  .sort();
assert(files.length > 0, 'Expected TypeScript files under <root>/src');

const linesPerRequest = 20;
const hash = createHash('sha256');
let summary, requests = 0, hits = 0;
const peer = createDirectMcp({
  workspaceRoot: root, prefetch: 'off',
  onStats(event) { if (event.event === 'summary') summary = event; },
});
try {
  for (const file of files) {
    // Independent oracle. Keep CRLF, blank lines and an unterminated last line intact.
    const text = await readFile(path.join(root, file), 'utf8');
    const lines = text ? text.split(/(?<=\n)/) : [];
    for (let offset = 0; offset < Math.max(1, lines.length); offset += linesPerRequest) {
      const args = { path: file, startLine: offset + 1, endLine: offset + linesPerRequest };
      const request = { jsonrpc: '2.0', id: ++requests, method: 'tools/call',
        params: { name: 'read_file', arguments: args } };
      const reply = await peer.server.handleJsonRpc(request);
      assert(!reply.error && reply.result && !reply.result.isError, file + ': read_file failed');
      const { content, structuredContent: { source, result } } = reply.result;
      assert.equal(content.length, 1);
      assert.equal(content[0].type, 'text');
      assert.deepEqual(JSON.parse(content[0].text), result);
      assert.equal(result.path, file);
      assert.equal(result.totalLines, lines.length);
      assert.equal(result.startLine, lines.length ? args.startLine : 0);
      assert.equal(result.endLine, Math.min(args.endLine, lines.length));
      assert.equal(result.content, lines.slice(offset, args.endLine).join(''), file + ':' + args.startLine);
      assert.equal(result.byteLength, Buffer.byteLength(result.content));
      if (source === 'swan_completed_hit') hits++;
      else assert.equal(source, 'direct_execution');
      // Exclude source, generation, wait time and all other runtime telemetry.
      hash.update(JSON.stringify([request, content, result]));
    }
  }
} finally {
  await peer.close();
}
assert.equal(summary.attempted, 0);
assert.equal(summary.completedHits, hits);
assert.equal(summary.directExecutions + hits, requests);
console.log(JSON.stringify({
  prefetch: 'off', linesPerRequest, files: files.length, requests,
  directExecutions: summary.directExecutions, hits, sha256: hash.digest('hex'),
}, null, 2));
