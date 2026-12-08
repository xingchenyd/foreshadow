import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
  computeWorkspaceManifest,
  ForeshadowRuntime,
} from '../src/index.js';

async function withTempWorkspace(
  fn: (dir: string) => Promise<void>
): Promise<void> {
  const dir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'foreshadow-shdtest-')
  );
  try {
    await fn(dir);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

describe('Pillar 3: Hybrid CoW Shadow Workspace, Secret Scrubbing & Blast-Radius Engine', () => {
  it('isolates create/modify/delete inside CoW shadow and produces accurate 5-Dimension Blast-Radius Receipt', async () => {
    await withTempWorkspace(async (ws) => {
      await fs.promises.mkdir(path.join(ws, 'src'), { recursive: true });
      await fs.promises.writeFile(
        path.join(ws, 'src', 'calc.js'),
        'export function add(a, b) {\n  return a + b;\n}\n',
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(ws, 'src', 'legacy.js'),
        'export const OLD = true;\n',
        'utf8'
      );

      const hostBefore = await computeWorkspaceManifest(ws);
      const runtime = new ForeshadowRuntime({ workspaceRoot: ws });

      try {
        const mutationScript = [
          'const fs = require("fs");',
          'fs.writeFileSync("src/calc.js", "export function add(a, b) {\\n  return Number(a) + Number(b);\\n}\\n");',
          'fs.writeFileSync("src/new_helper.js", "export const VERSION = 2;\\n");',
          'fs.unlinkSync("src/legacy.js");',
        ].join(' ');

        const env = await runtime.shadowExec({
          command: `node -e "${mutationScript.replace(/"/g, '\\"')}"`,
          keepAlive: true,
        });
        const receipt = env.result;

        // Host must remain 100% untouched before commitShadow!
        const hostMid = await computeWorkspaceManifest(ws);
        assert.equal(hostMid.rootMerkleHash, hostBefore.rootMerkleHash);
        assert.equal(fs.existsSync(path.join(ws, 'src', 'new_helper.js')), false);
        assert.equal(fs.existsSync(path.join(ws, 'src', 'legacy.js')), true);

        // Verify 5-Dimension Blast-Radius Receipt
        assert.deepEqual(receipt.filesystemDelta.created, ['src/new_helper.js']);
        assert.deepEqual(receipt.filesystemDelta.modified, ['src/calc.js']);
        assert.deepEqual(receipt.filesystemDelta.deleted, ['src/legacy.js']);
        assert.ok(receipt.filesystemDelta.totalLinesAdded >= 2);
        assert.ok(receipt.filesystemDelta.totalLinesRemoved >= 2);
        assert.notEqual(
          receipt.filesystemDelta.baseMerkleRoot,
          receipt.filesystemDelta.afterMerkleRoot
        );

        const calcDiff = receipt.filesystemDelta.fileDiffs.find(
          (d) => d.path === 'src/calc.js'
        );
        assert.ok(calcDiff);
        assert.match(calcDiff.unifiedDiff, /-  return a \+ b;/);
        assert.match(calcDiff.unifiedDiff, /\+  return Number\(a\) \+ Number\(b\);/);

        // Preview blast radius retrieves same receipt
        const preview = runtime.previewBlastRadius(receipt.shadowId);
        assert.equal(preview.shadowId, receipt.shadowId);

        // Atomic commitShadow promotes delta cleanly to host
        const commitRes = await runtime.commitShadow(receipt.shadowId);
        assert.equal(commitRes.committed, true);
        assert.deepEqual(commitRes.promotedCreated, ['src/new_helper.js']);
        assert.deepEqual(commitRes.promotedModified, ['src/calc.js']);
        assert.deepEqual(commitRes.promotedDeleted, ['src/legacy.js']);
        assert.ok(commitRes.newGeneration >= 2);

        assert.equal(fs.existsSync(path.join(ws, 'src', 'new_helper.js')), true);
        assert.equal(fs.existsSync(path.join(ws, 'src', 'legacy.js')), false);
        assert.match(
          await fs.promises.readFile(path.join(ws, 'src', 'calc.js'), 'utf8'),
          /Number\(a\)/
        );
      } finally {
        await runtime.close();
      }
    });
  });

  it('scrubs sensitive API keys, tokens, passwords, and DB URLs from shadow child processes', async () => {
    await withTempWorkspace(async (ws) => {
      await fs.promises.writeFile(path.join(ws, 'index.js'), '// ok\n', 'utf8');

      const prevEnv = {
        OPENAI_API_KEY: process.env.OPENAI_API_KEY,
        AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY,
        DATABASE_URL: process.env.DATABASE_URL,
        CUSTOM_USER_PASSWORD: process.env.CUSTOM_USER_PASSWORD,
        SAFE_PUBLIC_FLAG: process.env.SAFE_PUBLIC_FLAG,
      };

      process.env.OPENAI_API_KEY = 'sk-super-secret-do-not-leak';
      process.env.AWS_SECRET_ACCESS_KEY = 'aws-top-secret';
      process.env.DATABASE_URL = 'postgres://admin: hunter2@db.internal/prod';
      process.env.CUSTOM_USER_PASSWORD = 'my-password-123';
      process.env.SAFE_PUBLIC_FLAG = 'visible_value';

      const runtime = new ForeshadowRuntime({ workspaceRoot: ws });
      try {
        const probeCmd =
          'node -e "console.log(JSON.stringify({openai:process.env.OPENAI_API_KEY||null,aws:process.env.AWS_SECRET_ACCESS_KEY||null,db:process.env.DATABASE_URL||null,pw:process.env.CUSTOM_USER_PASSWORD||null,safe:process.env.SAFE_PUBLIC_FLAG||null,shadow:process.env.FORESHADOW_SHADOW}))"';

        const env = await runtime.shadowExec({
          command: probeCmd,
          keepAlive: false,
        });
        const receipt = env.result;
        const childSeen = JSON.parse(receipt.executionTelemetry.stdout.trim()) as Record<
          string,
          string | null
        >;

        assert.equal(childSeen.openai, null);
        assert.equal(childSeen.aws, null);
        assert.equal(childSeen.db, null);
        assert.equal(childSeen.pw, null);
        assert.equal(childSeen.safe, 'visible_value');
        assert.equal(childSeen.shadow, '1');

        for (const key of [
          'OPENAI_API_KEY',
          'AWS_SECRET_ACCESS_KEY',
          'DATABASE_URL',
          'CUSTOM_USER_PASSWORD',
        ]) {
          assert.ok(
            receipt.environmentIsolation.scrubbedEnvKeys.includes(key),
            `Expected ${key} in scrubbedEnvKeys`
          );
        }
      } finally {
        for (const [k, v] of Object.entries(prevEnv)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
        await runtime.close();
      }
    });
  });

  it('intercepts DESTRUCTIVE_HIGH_RISK commands and performs instant zero-trace rollbackShadow', async () => {
    await withTempWorkspace(async (ws) => {
      await fs.promises.writeFile(path.join(ws, 'package.json'), '{"name":"demo"}\n', 'utf8');
      await fs.promises.writeFile(path.join(ws, 'a.ts'), 'export const a = 1;\n', 'utf8');
      await fs.promises.writeFile(path.join(ws, 'b.ts'), 'export const b = 2;\n', 'utf8');
      await fs.promises.writeFile(path.join(ws, 'c.ts'), 'export const c = 3;\n', 'utf8');

      const before = await computeWorkspaceManifest(ws);
      const runtime = new ForeshadowRuntime({ workspaceRoot: ws });

      try {
        const wipeCmd =
          'node -e "const fs=require(\'fs\'); [\'package.json\',\'a.ts\',\'b.ts\',\'c.ts\'].forEach(f=>fs.unlinkSync(f));"';
        const env = await runtime.shadowExec({
          command: wipeCmd,
          keepAlive: true,
        });
        const receipt = env.result;

        assert.equal(receipt.commandRisk.tier, 'DESTRUCTIVE_HIGH_RISK');
        assert.equal(receipt.commitSafety.canAutoCommit, false);
        assert.equal(receipt.commitSafety.requiresHumanApproval, true);
        assert.equal(receipt.filesystemDelta.deleted.length, 4);

        // commitShadow without explicit allowHighRisk override must refuse!
        await assert.rejects(
          () => runtime.commitShadow(receipt.shadowId),
          /DESTRUCTIVE_HIGH_RISK/
        );

        const rb = await runtime.rollbackShadow(receipt.shadowId);
        assert.equal(rb.rolledBack, true);

        const after = await computeWorkspaceManifest(ws);
        assert.equal(after.rootMerkleHash, before.rootMerkleHash);
      } finally {
        await runtime.close();
      }
    });
  });
});
