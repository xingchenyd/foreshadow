import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  FileDeltaDetail,
  FileManifestEntry,
  WorkspaceManifest,
} from '../types.js';
import { computeUnifiedDiff } from '../utils/diff.js';

export const SHADOW_IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  'dist',
  'dist-test',
  '.next',
  'coverage',
  '__pycache__',
  '.cache',
]);

export const LINKABLE_DEPENDENCY_DIRS = [
  'node_modules',
  '.venv',
  'venv',
] as const;

function isBufferLikelyBinary(buf: Buffer): boolean {
  const limit = Math.min(buf.length, 1024);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/**
 * Computes a cryptographic SHA-256 Merkle manifest over all tracked files in a directory.
 * Skips symlinks/junctions and ignored heavy dependency directories.
 */
export async function computeWorkspaceManifest(
  rootAbs: string,
  previousManifest?: WorkspaceManifest
): Promise<WorkspaceManifest> {
  const files = new Map<string, FileManifestEntry>();

  async function walk(currentAbs: string): Promise<void> {
    let dirents: fs.Dirent[];
    try {
      dirents = await fs.promises.readdir(currentAbs, { withFileTypes: true });
    } catch {
      return;
    }

    await Promise.all(
      dirents.map(async (d) => {
        if (d.name.startsWith('.foreshadow') || SHADOW_IGNORED_DIRS.has(d.name)) {
          return;
        }
        const entryAbs = path.join(currentAbs, d.name);
        if (d.isSymbolicLink()) {
          return;
        }
        if (d.isDirectory()) {
          await walk(entryAbs);
        } else if (d.isFile()) {
          const lstat = await fs.promises.lstat(entryAbs);
          if (lstat.isSymbolicLink()) return;
          const relPosix = path
            .relative(rootAbs, entryAbs)
            .split(path.sep)
            .join('/');
          const prev = previousManifest?.files.get(relPosix);
          const outsideRacyWindow =
            previousManifest !== undefined &&
            Math.abs(previousManifest.computedAtMs - lstat.mtimeMs) > 50;
          if (
            prev &&
            outsideRacyWindow &&
            prev.size === lstat.size &&
            prev.mtimeMs === lstat.mtimeMs
          ) {
            files.set(relPosix, prev);
            return;
          }
          const buf = await fs.promises.readFile(entryAbs);
          const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
          files.set(relPosix, {
            relativePath: relPosix,
            sha256,
            size: lstat.size,
            mtimeMs: lstat.mtimeMs,
            mode: lstat.mode,
          });
        }
      })
    );
  }

  await walk(rootAbs);

  const sortedKeys = [...files.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const rootHasher = crypto.createHash('sha256');
  for (const key of sortedKeys) {
    const entry = files.get(key)!;
    rootHasher.update(`${entry.relativePath}:${entry.sha256}:${entry.size}\n`);
  }

  return {
    rootMerkleHash: rootHasher.digest('hex'),
    files,
    computedAtMs: Date.now(),
  };
}

export interface ManifestDiffSummary {
  created: string[];
  modified: string[];
  deleted: string[];
  totalLinesAdded: number;
  totalLinesRemoved: number;
  totalBytesDelta: number;
  fileDiffs: FileDeltaDetail[];
}

export async function diffWorkspaceManifests(
  baseRootAbs: string,
  baseManifest: WorkspaceManifest,
  afterRootAbs: string,
  afterManifest: WorkspaceManifest
): Promise<ManifestDiffSummary> {
  const created: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];
  const fileDiffs: FileDeltaDetail[] = [];

  let totalLinesAdded = 0;
  let totalLinesRemoved = 0;
  let totalBytesDelta = 0;

  const allPaths = new Set<string>([
    ...baseManifest.files.keys(),
    ...afterManifest.files.keys(),
  ]);
  const sortedPaths = [...allPaths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const relPath of sortedPaths) {
    const beforeEntry = baseManifest.files.get(relPath);
    const afterEntry = afterManifest.files.get(relPath);

    if (!beforeEntry && afterEntry) {
      created.push(relPath);
      const afterText = await readDiffableText(path.join(afterRootAbs, relPath));
      const diff =
        afterText !== null
          ? computeUnifiedDiff(relPath, null, afterText)
          : {
              unifiedDiff: `Binary file b/${relPath} created (${afterEntry.size} bytes)`,
              linesAdded: 0,
              linesRemoved: 0,
            };

      totalLinesAdded += diff.linesAdded;
      totalBytesDelta += afterEntry.size;
      fileDiffs.push({
        path: relPath,
        changeType: 'created',
        afterSha256: afterEntry.sha256,
        linesAdded: diff.linesAdded,
        linesRemoved: 0,
        bytesDelta: afterEntry.size,
        unifiedDiff: diff.unifiedDiff,
      });
    } else if (beforeEntry && !afterEntry) {
      deleted.push(relPath);
      const beforeText = await readDiffableText(path.join(baseRootAbs, relPath));
      const diff =
        beforeText !== null
          ? computeUnifiedDiff(relPath, beforeText, null)
          : {
              unifiedDiff: `Binary file a/${relPath} deleted (${beforeEntry.size} bytes)`,
              linesAdded: 0,
              linesRemoved: 0,
            };

      totalLinesRemoved += diff.linesRemoved;
      totalBytesDelta -= beforeEntry.size;
      fileDiffs.push({
        path: relPath,
        changeType: 'deleted',
        beforeSha256: beforeEntry.sha256,
        linesAdded: 0,
        linesRemoved: diff.linesRemoved,
        bytesDelta: -beforeEntry.size,
        unifiedDiff: diff.unifiedDiff,
      });
    } else if (
      beforeEntry &&
      afterEntry &&
      beforeEntry.sha256 !== afterEntry.sha256
    ) {
      modified.push(relPath);
      const [beforeText, afterText] = await Promise.all([
        readDiffableText(path.join(baseRootAbs, relPath)),
        readDiffableText(path.join(afterRootAbs, relPath)),
      ]);
      const diff =
        beforeText !== null && afterText !== null
          ? computeUnifiedDiff(relPath, beforeText, afterText)
          : {
              unifiedDiff: `Binary files a/${relPath} and b/${relPath} differ`,
              linesAdded: 0,
              linesRemoved: 0,
            };

      const bytesDelta = afterEntry.size - beforeEntry.size;
      totalLinesAdded += diff.linesAdded;
      totalLinesRemoved += diff.linesRemoved;
      totalBytesDelta += bytesDelta;

      fileDiffs.push({
        path: relPath,
        changeType: 'modified',
        beforeSha256: beforeEntry.sha256,
        afterSha256: afterEntry.sha256,
        linesAdded: diff.linesAdded,
        linesRemoved: diff.linesRemoved,
        bytesDelta,
        unifiedDiff: diff.unifiedDiff,
      });
    }
  }

  return {
    created,
    modified,
    deleted,
    totalLinesAdded,
    totalLinesRemoved,
    totalBytesDelta,
    fileDiffs,
  };
}

async function readDiffableText(absPath: string): Promise<string | null> {
  try {
    const stat = await fs.promises.stat(absPath);
    if (!stat.isFile() || stat.size > 256 * 1024) {
      return null;
    }
    const buf = await fs.promises.readFile(absPath);
    if (isBufferLikelyBinary(buf)) {
      return null;
    }
    return buf.toString('utf8');
  } catch {
    return null;
  }
}
