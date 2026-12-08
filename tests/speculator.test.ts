import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
  MarkovPredictor,
  ReasoningStreamParser,
  ThinkingSpeculator,
  WorkspaceTrie,
} from '../src/index.js';

async function withTempWorkspace(
  fn: (dir: string) => Promise<void>
): Promise<void> {
  const dir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'foreshadow-spec-')
  );
  try {
    await fn(dir);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

describe('Pillar 1: Streaming Reasoning Parser, Workspace Trie & Markov Predictor', () => {
  it('parses all 4 major 2026 streaming reasoning SSE formats accurately', () => {
    // 1. DeepSeek / OpenAI delta.reasoning_content
    const p1 = new ReasoningStreamParser('sse');
    const e1 = p1.feedSseChunk(
      'data: {"choices":[{"delta":{"reasoning_content":"Inspecting jwt.ts "}}]}\n\n' +
        'data: {"choices":[{"delta":{"reasoning_content":"around line 42."}}]}\n\n' +
        'data: [DONE]\n\n'
    );
    assert.equal(e1.length, 2);
    assert.equal(e1[0].format, 'openai_reasoning_content');
    assert.equal(e1.map((x) => x.delta).join(''), 'Inspecting jwt.ts around line 42.');

    // 2. Open-weights inline <think>...</think> inside delta.content (ignoring non-thinking output)
    const p2 = new ReasoningStreamParser('sse');
    const e2 = p2.feedSseChunk(
      'data: {"choices":[{"delta":{"content":"<think>Check verifySignature"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":" in auth</think>Here is the final answer."}}]}\n\n'
    );
    assert.equal(e2.map((x) => x.delta).join(''), 'Check verifySignature in auth');
    assert.ok(e2.every((x) => x.format === 'inline_think_tag'));

    // 3. Anthropic content_block_delta -> thinking_delta
    const p3 = new ReasoningStreamParser('sse');
    const e3 = p3.feedSseChunk(
      'event: content_block_delta\n' +
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Checking router.ts"}}\n\n'
    );
    assert.equal(e3.length, 1);
    assert.equal(e3[0].format, 'anthropic_thinking_delta');
    assert.equal(e3[0].delta, 'Checking router.ts');

    // 4. OpenAI Responses API reasoning summary delta
    const p4 = new ReasoningStreamParser('sse');
    const e4 = p4.feedSseChunk(
      'data: {"type":"response.reasoning_summary_text.delta","delta":"Summarizing repo layout"}\n\n'
    );
    assert.equal(e4.length, 1);
    assert.equal(e4[0].format, 'openai_responses_summary');
    assert.equal(e4[0].delta, 'Summarizing repo layout');
  });

  it('grounds exact paths, suffixes, exported symbols, and fuzzy basenames with zero bogus ENOENTs', async () => {
    await withTempWorkspace(async (ws) => {
      await fs.promises.mkdir(path.join(ws, 'src', 'auth'), { recursive: true });
      await fs.promises.mkdir(path.join(ws, 'src', 'billing'), { recursive: true });

      await fs.promises.writeFile(
        path.join(ws, 'src', 'auth', 'jwt.ts'),
        'export async function verifySignature(tok: string): Promise<boolean> { return tok.length > 0; }\n' +
          'export const JWT_ISSUER = "foreshadow";\n',
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(ws, 'src', 'billing', 'invoice.ts'),
        'export class InvoiceCalculator { compute() { return 42; } }\n',
        'utf8'
      );

      const trie = new WorkspaceTrie(ws);
      assert.equal(trie.getIndexedFileCount(), 2);
      assert.ok(trie.getIndexedSymbolCount() >= 3);

      // Exact path
      const exact = trie.resolveToken('src/auth/jwt.ts');
      assert.equal(exact.length, 1);
      assert.equal(exact[0].canonicalPath, 'src/auth/jwt.ts');
      assert.equal(exact[0].matchKind, 'exact_path');

      // Suffix basename + line number extraction
      const suffix = trie.resolveToken('`jwt.ts:90`');
      assert.equal(suffix.length, 1);
      assert.equal(suffix[0].canonicalPath, 'src/auth/jwt.ts');
      assert.equal(suffix[0].matchKind, 'suffix_path');
      assert.equal(suffix[0].lineHint, 90);

      // Exported symbol resolution
      const sym = trie.resolveToken('verifySignature');
      assert.equal(sym.length, 1);
      assert.equal(sym[0].canonicalPath, 'src/auth/jwt.ts');
      assert.equal(sym[0].matchKind, 'exported_symbol');
      assert.equal(sym[0].symbolName, 'verifySignature');

      // Bounded edit-distance <= 1 fuzzy basename grounding ("invoic.ts" -> "src/billing/invoice.ts")
      const fuzzy = trie.resolveToken('invoic.ts');
      assert.equal(fuzzy.length, 1);
      assert.equal(fuzzy[0].canonicalPath, 'src/billing/invoice.ts');
      assert.equal(fuzzy[0].matchKind, 'fuzzy_basename');

      // Hallucinated non-existent file returns empty list & increments prevented counter
      const bogus = trie.resolveToken('totally_fake_service.ts');
      assert.equal(bogus.length, 0);
      assert.ok(trie.getBogusPreventedCount() >= 1);

      // Incremental upsert & remove
      await fs.promises.writeFile(
        path.join(ws, 'src', 'auth', 'mfa.ts'),
        'export function validateTotpCode() { return true; }\n',
        'utf8'
      );
      trie.upsertFile('src/auth/mfa.ts');
      assert.equal(trie.resolveToken('validateTotpCode')[0]?.canonicalPath, 'src/auth/mfa.ts');

      await fs.promises.unlink(path.join(ws, 'src', 'auth', 'mfa.ts'));
      trie.removeFile('src/auth/mfa.ts');
      assert.equal(trie.resolveToken('mfa.ts').length, 0);
    });
  });

  it('updates Online Markov Action-Transition Predictor posteriors monotonically', () => {
    const markov = new MarkovPredictor(2.0);

    // Calibrated priors: after grep_search, read_file is highest; after write_file, verify_cmd is highest
    const afterGrepPrior = markov.predictNext('grep_search');
    assert.equal(afterGrepPrior[0].action, 'read_file');

    const afterWritePrior = markov.predictNext('write_file');
    assert.equal(afterWritePrior[0].action, 'verify_cmd');

    const initialP = markov.probability('read_file', 'write_file');
    for (let i = 0; i < 6; i++) {
      markov.observe('read_file');
      markov.observe('write_file');
    }
    const updatedP = markov.probability('read_file', 'write_file');
    assert.ok(updatedP > initialP, `Expected ${updatedP} > ${initialP}`);

    const exported = markov.exportMatrix();
    for (const row of Object.values(exported)) {
      const sum = Object.values(row).reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - 1.0) < 0.01);
    }
  });

  it('debounces token boundaries and schedules bounded speculative prefetches', async () => {
    await withTempWorkspace(async (ws) => {
      await fs.promises.mkdir(path.join(ws, 'src'), { recursive: true });
      await fs.promises.writeFile(
        path.join(ws, 'src', 'engine.ts'),
        'export function runQuantumPlanner() { return 1; }\n',
        'utf8'
      );

      const trie = new WorkspaceTrie(ws);
      const markov = new MarkovPredictor();
      const prefetchedReads: string[] = [];
      const prefetchedGreps: string[] = [];

      const spec = new ThinkingSpeculator(trie, markov, {
        onPrefetchReadFile: async (p) => {
          prefetchedReads.push(p);
        },
        onPrefetchListDir: async () => {},
        onPrefetchGrep: async (pat) => {
          prefetchedGreps.push(pat);
        },
      });

      // Mid-token chunk "engine.t" should wait until trailing boundary "s " completes "engine.ts"
      spec.ingestChunk('s1', '<think>Let us inspect engine.t', 'inline');
      assert.equal(prefetchedReads.length, 0);

      spec.ingestChunk('s1', 's and runQuantumPlanner now.</think>', 'inline');
      spec.flushStream('s1');
      await new Promise((r) => setTimeout(r, 20));

      assert.deepEqual(prefetchedReads, ['src/engine.ts']);
      assert.ok(prefetchedGreps.length >= 1);
    });
  });
});
