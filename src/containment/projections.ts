import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  DirEntryInfo,
  GrepMatch,
  GrepSearchResult,
  ListDirResult,
  ReadFileResult,
} from '../types.js';
import { PathGuard } from '../utils/path-guard.js';
import { SearchContext } from './search-context.js';
import type { SearchFilter } from './search-filter.js';

const IGNORED_SCAN_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  'dist',
  'dist-test',
  '.next',
  'coverage',
  '__pycache__',
]);

function excludedFromScan(name: string): boolean {
  return name.startsWith('.foreshadow') || IGNORED_SCAN_DIRS.has(name);
}

// An explicit scan can start inside a directory skipped by its ancestor.
// Only inspect the suffix between the wide root and the requested target.
function crossesExcludedPath(prefix: string): boolean {
  return prefix.split('/').some(part =>
    excludedFromScan(process.platform === 'win32' ? part.toLowerCase() : part)
  );
}

export interface NormalizedReadOp {
  kind: 'read_file';
  canonicalPath: string;
  absPath: string;
  startLine: number;
  endLine: number; // Infinity for unbounded wide read
}

export interface WideReadMaterial {
  canonicalPath: string;
  absPath: string;
  startLine: number;
  endLine: number; // Clamped or Infinity
  segmentsSlice: string[];
  totalLines: number;
  lineEnding: 'LF' | 'CRLF' | 'MIXED';
  mtimeMs: number;
  ctimeMs?: number;
  size: number;
  sha256: string;
}

export interface NormalizedListDirOp {
  kind: 'list_dir';
  canonicalDir: string;
  absDir: string;
  maxDepth: number;
}

export interface NormalizedGrepOp {
  kind: 'grep_search';
  canonicalDir: string;
  absDir: string;
  pattern: string;
  isRegex: boolean;
  caseSensitive: boolean;
  includeGlob?: string;
  maxResults: number;
  contextLines?: number;
}

/**
 * Splits a string into line segments while preserving every original `\r\n` and `\n` terminator
 * so `segments.join('') === rawContent` holds byte-for-byte for all strings.
 */
export function partitionPreservingLineEndings(rawContent: string): {
  segments: string[];
  lineEnding: 'LF' | 'CRLF' | 'MIXED';
} {
  if (rawContent.length === 0) {
    return { segments: [], lineEnding: 'LF' };
  }

  const matches = rawContent.match(/[^\n]*\n|[^\n]+/g);
  const segments = matches ?? [];

  let crlfCount = 0;
  let bareLfCount = 0;
  for (const seg of segments) {
    if (seg.endsWith('\r\n')) {
      crlfCount++;
    } else if (seg.endsWith('\n')) {
      bareLfCount++;
    }
  }

  let lineEnding: 'LF' | 'CRLF' | 'MIXED' = 'LF';
  if (crlfCount > 0 && bareLfCount === 0) {
    lineEnding = 'CRLF';
  } else if (crlfCount > 0 && bareLfCount > 0) {
    lineEnding = 'MIXED';
  }

  return { segments, lineEnding };
}

export function subsumesRead(
  wide: Pick<NormalizedReadOp, 'canonicalPath' | 'startLine' | 'endLine'>,
  narrow: Pick<NormalizedReadOp, 'canonicalPath' | 'startLine' | 'endLine'>
): boolean {
  return (
    wide.canonicalPath === narrow.canonicalPath &&
    wide.startLine <= narrow.startLine &&
    wide.endLine >= narrow.endLine
  );
}

/** Read only an admitted file's byte count, even if it grows in the meantime. */
async function boundedMaterial(absPath: string, limit: number): Promise<[Buffer, fs.Stats]> {
  const file = await fs.promises.open(absPath, 'r');
  try {
    const initial = await file.stat();
    if (!initial.isFile() || initial.size > limit) throw new Error('Prefetch byte limit exceeded');
    const data = Buffer.alloc(initial.size);
    let used = 0;
    while (used < data.length) {
      const { bytesRead } = await file.read(data, used, data.length - used, used);
      if (!bytesRead) throw new Error('File shortened during prefetch');
      used += bytesRead;
    }
    const final = await file.stat();
    if (final.size !== initial.size || final.mtimeMs !== initial.mtimeMs) {
      throw new Error('File changed during prefetch');
    }
    return [data, final];
  } finally {
    await file.close();
  }
}

// The foreground read already partitions the whole file. Keep those segments for
// later windows only when both text and line-array retention are bounded.
const MAX_REUSE_BYTES = 64 * 1024;
const MAX_REUSE_LINES = 2048;

// A direct session may retain up to eight larger windows after an ordinary
// foreground read. This changes neither the bytes read nor the returned text.
export function smallReadWindow(bytes: number, lines: number): boolean {
  return bytes <= MAX_REUSE_BYTES && lines <= MAX_REUSE_LINES;
}

// A bounded direct read can keep one decoded string and line boundaries.
// For ordinary library callers retain the original segmentsSlice contract.
type IndexedRead = Omit<WideReadMaterial, 'segmentsSlice'> & {
  text: string;
  offsets: Uint32Array;
  dev: number;
  ino: number;
};
export type ReadMaterial = WideReadMaterial | IndexedRead;

function indexLines(text: string) {
  const starts = [0];
  let crlf = false, lf = false;
  let start = 0;
  while (start < text.length) {
    if (starts.length > 16384) return;
    const end = text.indexOf('\n', start);
    if (end === -1) {
      starts.push(text.length);
      break;
    }
    if (end > start && text.charCodeAt(end - 1) === 13) crlf = true;
    else lf = true;
    starts.push(start = end + 1);
  }
  const lineEnding: WideReadMaterial['lineEnding'] = crlf ? lf ? 'MIXED' : 'CRLF' : 'LF';
  return { text, offsets: Uint32Array.from(starts), totalLines: starts.length - 1, lineEnding };
}

export function executeReadMaterial(
  op: NormalizedReadOp, prefetchLimit: number | undefined, retain: 'indexed'
): Promise<ReadMaterial>;
export function executeReadMaterial(
  op: NormalizedReadOp, prefetchLimit?: number, retain?: boolean | 'expanded'
): Promise<WideReadMaterial>;
export async function executeReadMaterial(
  op: NormalizedReadOp, prefetchLimit?: number, retain: boolean | 'expanded' | 'indexed' = false
): Promise<ReadMaterial> {
  const [rawBuffer, stat] = prefetchLimit === undefined
    ? await Promise.all([fs.promises.readFile(op.absPath), fs.promises.stat(op.absPath)])
    : await boundedMaterial(op.absPath, prefetchLimit);
  const sha256 = crypto.createHash('sha256').update(rawBuffer).digest('hex');
  const rawContent = rawBuffer.toString('utf8');
  const base = {
    canonicalPath: op.canonicalPath, absPath: op.absPath,
    mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, sha256,
  };
  if (retain === 'indexed' && stat.isFile() && rawBuffer.length === stat.size && rawBuffer.length <= 512 * 1024 &&
      (prefetchLimit === undefined || (op.startLine === 1 && op.endLine === Infinity))) {
    const index = indexLines(rawContent);
    if (index) return { ...base, ...index, dev: stat.dev, ino: stat.ino, startLine: 1, endLine: Infinity };
  }
  const { segments, lineEnding } = partitionPreservingLineEndings(rawContent);
  const totalLines = segments.length;
  const keepAll = retain && prefetchLimit === undefined && stat.isFile() && rawBuffer.length === stat.size &&
    (retain === 'expanded'
      ? rawBuffer.length <= 512 * 1024 && totalLines <= 16384
      : smallReadWindow(rawBuffer.length, totalLines));

  const sliceStartIdx = Math.max(0, op.startLine - 1);
  const sliceEndIdx = Number.isFinite(op.endLine)
    ? Math.min(totalLines, op.endLine)
    : totalLines;
  const segmentsSlice = keepAll ? segments : segments.slice(sliceStartIdx, sliceEndIdx);

  return {
    ...base,
    startLine: keepAll ? 1 : op.startLine,
    endLine: keepAll ? Infinity : op.endLine,
    segmentsSlice,
    totalLines,
    lineEnding,
  };
}

export function projectReadFile(
  wide: ReadMaterial,
  narrow: Pick<NormalizedReadOp, 'canonicalPath' | 'startLine' | 'endLine'>
): ReadFileResult {
  const totalLines = wide.totalLines;
  if (totalLines === 0) {
    return {
      path: narrow.canonicalPath,
      content: '',
      startLine: 0,
      endLine: 0,
      totalLines: 0,
      byteLength: 0,
      lineEnding: wide.lineEnding,
    };
  }

  const reqStart = Math.max(1, Math.floor(narrow.startLine));
  if (reqStart > totalLines) {
    return {
      path: narrow.canonicalPath,
      content: '',
      startLine: totalLines + 1,
      endLine: totalLines,
      totalLines,
      byteLength: 0,
      lineEnding: wide.lineEnding,
    };
  }

  const clampedEnd = Number.isFinite(narrow.endLine)
    ? Math.min(totalLines, Math.max(reqStart, Math.floor(narrow.endLine)))
    : totalLines;

  const offsetStart = reqStart - wide.startLine;
  const offsetEnd = clampedEnd - wide.startLine + 1;
  const content = 'offsets' in wide
    ? wide.text.slice(wide.offsets[offsetStart], wide.offsets[offsetEnd])
    : wide.segmentsSlice.slice(offsetStart, offsetEnd).join('');

  return {
    path: narrow.canonicalPath,
    content,
    startLine: reqStart,
    endLine: clampedEnd,
    totalLines,
    byteLength: Buffer.byteLength(content, 'utf8'),
    lineEnding: wide.lineEnding,
  };
}

/**
 * Returns relative directory depth if `childDir` is equal to or strictly inside `parentDir`,
 * or `-1` if `childDir` is not inside `parentDir`.
 */
export function computeSubdirDepth(parentDir: string, childDir: string): {
  isInside: boolean;
  subPrefix: string;
  depthDelta: number;
} {
  if (parentDir === childDir) {
    return { isInside: true, subPrefix: '', depthDelta: 0 };
  }
  if (parentDir === '') {
    const parts = childDir.split('/').filter(Boolean);
    return {
      isInside: true,
      subPrefix: `${childDir}/`,
      depthDelta: parts.length,
    };
  }
  if (childDir.startsWith(`${parentDir}/`)) {
    const rel = childDir.slice(parentDir.length + 1);
    const parts = rel.split('/').filter(Boolean);
    return {
      isInside: true,
      subPrefix: `${rel}/`,
      depthDelta: parts.length,
    };
  }
  return { isInside: false, subPrefix: '', depthDelta: -1 };
}

export function subsumesListDir(
  wideOp: NormalizedListDirOp,
  wideResult: ListDirResult,
  narrowOp: NormalizedListDirOp
): boolean {
  if (wideResult.isTruncated) {
    return false;
  }
  const rel = computeSubdirDepth(wideOp.canonicalDir, narrowOp.canonicalDir);
  if (!rel.isInside || crossesExcludedPath(rel.subPrefix)) {
    return false;
  }
  return wideOp.maxDepth >= rel.depthDelta + narrowOp.maxDepth;
}

// One queue per scan (or directory level). Never start one worker per file.
async function forEachBounded<T>(
  items: T[], limit: number, visit: (item: T, index: number) => Promise<void>
): Promise<void> {
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      await visit(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// Traverse one level at a time. Parallelism is bounded across the whole
// level, including on deep trees, with no persistent directory snapshot.
// Both consumers sort by path, independent of completion order.
async function walkTree(
  root: string, maxDepth: number,
  visit: (name: string, relativePath: string, directory: boolean, depth: number) => void
): Promise<void> {
  let level = [''];
  for (let depth = 1; depth <= maxDepth && level.length; depth++) {
    const children: string[] = [];
    await forEachBounded(level, 8, async relative => {
      const entries = await fs.promises.readdir(relative ? path.join(root, relative) : root, { withFileTypes: true });
      for (const entry of entries) {
        if (excludedFromScan(entry.name) || entry.isSymbolicLink()) continue;
        const directory = entry.isDirectory();
        if (!directory && !entry.isFile()) continue;
        const next = relative ? relative + '/' + entry.name : entry.name;
        visit(entry.name, next, directory, depth);
        if (directory && depth < maxDepth) children.push(next);
      }
    });
    level = children;
  }
}

export async function executeDirectListDir(
  op: NormalizedListDirOp
): Promise<ListDirResult> {
  const entries: DirEntryInfo[] = [];
  await walkTree(op.absDir, op.maxDepth, (name, relativePath, directory, depth) => {
    entries.push({ name, relativePath, type: directory ? 'directory' : 'file', size: 0, depth });
  });
  await forEachBounded(entries, 16, async entry => {
    if (entry.type === 'file') entry.size = (await fs.promises.stat(path.join(op.absDir, entry.relativePath))).size;
  });
  entries.sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0
  );

  return {
    path: op.canonicalDir,
    maxDepth: op.maxDepth,
    entries,
    isTruncated: false,
  };
}

export function projectListDir(
  wideOp: NormalizedListDirOp,
  wideResult: ListDirResult,
  narrowOp: NormalizedListDirOp
): ListDirResult {
  const rel = computeSubdirDepth(wideOp.canonicalDir, narrowOp.canonicalDir);
  const projected: DirEntryInfo[] = [];

  for (const entry of wideResult.entries) {
    if (rel.subPrefix !== '' && !entry.relativePath.startsWith(rel.subPrefix)) {
      continue;
    }
    const rebasedRel =
      rel.subPrefix === ''
        ? entry.relativePath
        : entry.relativePath.slice(rel.subPrefix.length);
    if (rebasedRel === '') {
      continue;
    }
    const rebasedDepth = entry.depth - rel.depthDelta;
    if (rebasedDepth >= 1 && rebasedDepth <= narrowOp.maxDepth) {
      projected.push({
        name: entry.name,
        relativePath: rebasedRel,
        type: entry.type,
        size: entry.size,
        depth: rebasedDepth,
      });
    }
  }

  projected.sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0
  );

  return {
    path: narrowOp.canonicalDir,
    maxDepth: narrowOp.maxDepth,
    entries: projected,
    isTruncated: false,
  };
}

export function compileGlobMatcher(globPattern?: string): ((canonicalFile: string) => boolean) | null {
  if (!globPattern || globPattern === '*' || globPattern === '**' || globPattern === '**/*') {
    return null;
  }
  const normalized = globPattern.trim().replace(/\\/g, '/');
  const matchBasenameOnly = !normalized.includes('/');

  // Expand simple `{a,b}` alternation and glob tokens `*`, `**`, `?`
  let regexSrc = '';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regexSrc += '(?:.+/)?';
          i += 2;
        } else {
          regexSrc += '.*';
          i += 1;
        }
      } else {
        regexSrc += '[^/]*';
      }
    } else if (ch === '?') {
      regexSrc += '[^/]';
    } else if (ch === '{') {
      const closeIdx = normalized.indexOf('}', i);
      if (closeIdx !== -1) {
        const options = normalized
          .slice(i + 1, closeIdx)
          .split(',')
          .map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&'));
        regexSrc += `(?:${options.join('|')})`;
        i = closeIdx;
      } else {
        regexSrc += '\\{';
      }
    } else if ('.+^$()|[]\\'.includes(ch)) {
      regexSrc += `\\${ch}`;
    } else {
      regexSrc += ch;
    }
  }

  const compiled = new RegExp(`^${regexSrc}$`);
  return (canonicalFile: string): boolean => {
    const target = matchBasenameOnly
      ? path.posix.basename(canonicalFile)
      : canonicalFile;
    return compiled.test(target);
  };
}

export function findLineMatchColumn(
  lineText: string,
  pattern: string,
  isRegex: boolean,
  caseSensitive: boolean
): number {
  if (pattern.length === 0) return 1;
  if (isRegex) {
    const flags = caseSensitive ? '' : 'i';
    const re = new RegExp(pattern, flags);
    const m = re.exec(lineText);
    return m ? m.index + 1 : -1;
  }
  if (caseSensitive) {
    const idx = lineText.indexOf(pattern);
    return idx === -1 ? -1 : idx + 1;
  }
  const idx = lineText.toLowerCase().indexOf(pattern.toLowerCase());
  return idx === -1 ? -1 : idx + 1;
}

export function subsumesGrep(
  wideOp: NormalizedGrepOp,
  wideResult: GrepSearchResult,
  narrowOp: NormalizedGrepOp
): boolean {
  // A narrow query can have different best excerpts. Never transfer
  // nearby lines from another query, or claim that a plain scan has them.
  if (wideOp.contextLines || narrowOp.contextLines) return false;
  // SWAN Soundness Condition 1: A truncated wide grep cannot guarantee completeness
  if (wideResult.isTruncated) {
    return false;
  }

  // Condition 2: Narrow directory must lie inside wide directory
  const dirRel = computeSubdirDepth(wideOp.canonicalDir, narrowOp.canonicalDir);
  if (!dirRel.isInside || crossesExcludedPath(dirRel.subPrefix)) {
    return false;
  }

  // Condition 3: Wide glob must be unconstrained or identical to narrow glob
  const wideUnconstrainedGlob =
    !wideOp.includeGlob ||
    wideOp.includeGlob === '*' ||
    wideOp.includeGlob === '**' ||
    wideOp.includeGlob === '**/*';
  if (!wideUnconstrainedGlob && wideOp.includeGlob !== narrowOp.includeGlob) {
    return false;
  }

  // Condition 4: Pattern predicate implication (narrow match => wide match)
  if (!wideOp.isRegex && !narrowOp.isRegex) {
    if (wideOp.caseSensitive && !narrowOp.caseSensitive) {
      return false;
    }
    if (wideOp.caseSensitive) {
      return narrowOp.pattern.includes(wideOp.pattern);
    }
    return narrowOp.pattern.toLowerCase().includes(wideOp.pattern.toLowerCase());
  }

  if (wideOp.isRegex && narrowOp.isRegex) {
    if (wideOp.pattern !== narrowOp.pattern) {
      return false;
    }
    return !wideOp.caseSensitive || narrowOp.caseSensitive;
  }

  return false;
}

// A batch shares only the directory walk and decoded file bytes. It keeps
// independent match lists, caps and exact totals. The optional session
// filter retains only signatures and cannot return an earlier scan.
// An explicit, single-file search may borrow one previously requested
// source. An adaptive caller can instead offer to keep that same scan.
type SelectedFile = Pick<IndexedRead, 'text' | 'offsets'> | { offer: (text: string, after: fs.Stats) => void };
export function scanMaterial(op: NormalizedGrepOp, stat: fs.Stats, text: string): ReadMaterial | undefined {
  if (text.includes('\uFFFD') || text.includes('\0') || Buffer.byteLength(text) !== stat.size) return;
  const index = indexLines(text);
  if (!index) return;
  return { ...index, canonicalPath: op.canonicalDir, absPath: op.absDir, dev: stat.dev, ino: stat.ino,
    mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size,
    sha256: crypto.createHash('sha256').update(text).digest('hex'), startLine: 1, endLine: Infinity };
}

export async function executeGrepPass(
  ops: NormalizedGrepOp[], pathGuard: PathGuard, filter?: SearchFilter,
  existing?: (op: NormalizedGrepOp, stat: fs.Stats) => SelectedFile | undefined
): Promise<GrepSearchResult[]> {
  const op = ops[0];
  if (!op || ops.some(q => q.absDir !== op.absDir || q.includeGlob !== op.includeGlob ||
      (q.isRegex && ops.length > 1))) throw Error('Incompatible search scopes');
  const candidateFiles: Array<{ canonicalRel: string; absPath: string }> = [];
  const check = filter?.prepare(ops);
  const globMatcher = compileGlobMatcher(op.includeGlob);

  const stat = await fs.promises.stat(op.absDir);
  let selected: SelectedFile | undefined;
  let scanned: {text: string; after: fs.Stats} | undefined;
  if (stat.isFile()) {
    const rel = pathGuard.resolve(op.absDir).canonicalRel;
    if (!globMatcher || globMatcher(rel)) {
      candidateFiles.push({ canonicalRel: rel, absPath: op.absDir });
      // Only an explicitly named file may use its previous decoded source.
      // Directory scans always discover their own current matches.
      selected = existing?.(op, stat);
    }
  } else {
    await walkTree(op.absDir, Infinity, (_, relative, directory) => {
      if (directory) return;
      const absPath = path.join(op.absDir, relative);
      const canonicalRel = path.relative(pathGuard.rootAbs, absPath).split(path.sep).join('/');
      if (!globMatcher || globMatcher(canonicalRel)) candidateFiles.push({ canonicalRel, absPath });
    });
  }
  candidateFiles.sort((a, b) =>
    a.canonicalRel < b.canonicalRel ? -1 : a.canonicalRel > b.canonicalRel ? 1 : 0
  );

  // Each worker visits a monotonically increasing subsequence of sorted files.
  // Its (K+1)-th match cannot possibly belong in the global first K. Count it
  // without retaining its line or allocating records for the rest of the file.
  // Retain the smaller lane count for large result sets and excerpts,
  // where per-worker match buffers dominate the memory budget.
  const limit = ops.some(q => q.maxResults > 100 || q.contextLines) ? 8 : 16;
  const slots = Math.min(limit, candidateFiles.length);
  const queries = ops.map(q => ({
    context: q.contextLines ? new SearchContext(q.contextLines) : undefined,
    q, literal: q.caseSensitive ? q.pattern : q.pattern.toLowerCase(),
    totalMatches: 0, lanes: Array.from({length: slots}, () => [] as GrepMatch[]),
  }));
  let next = 0;
  async function worker(slot: number): Promise<void> {
    while (next < candidateFiles.length) {
      const file = candidateFiles[next++];
      if (!selected && check && await check.skip(file.absPath)) continue;
      const text = selected && 'text' in selected ? selected.text :
        await readSearchText(file.absPath, check, selected ? found => { scanned = found; } : undefined);
      if (!text) continue;
      let folded: string | undefined;
      const active = queries.filter(({q, literal}) => q.isRegex || text.includes(q.pattern) ||
        (!q.caseSensitive && (folded ??= text.toLowerCase()).includes(literal)));
      if (!active.length) continue;
      // On an indexed source we can jump to the next matching line. Keep
      // the usual per-line matcher for Unicode folds that may shift columns,
      // empty patterns, mixed passes and line separators.
      const one = active[0];
      const offsets = selected && 'offsets' in selected && active.length === 1 &&
        !one.q.isRegex && one.literal && !/[\r\n]/.test(one.literal) &&
        (one.q.caseSensitive || !/[^\x00-\x7f]/.test(text)) ? selected.offsets : undefined;
      const haystack = offsets && !one.q.caseSensitive ? folded ?? text.toLowerCase() : text;
      let lineNumber = 0;
      for (let start = 0; start < text.length;) {
        if (offsets) {
          const hit = haystack.indexOf(one.literal, start);
          if (hit < 0) break;
          let hi = offsets.length - 1;
          while (hi - lineNumber > 1) {
            const mid = (lineNumber + hi) >>> 1;
            if (offsets[mid] <= hit) lineNumber = mid;
            else hi = mid;
          }
          start = offsets[lineNumber];
        }
        const lf = text.indexOf('\n', start);
        const end = lf < 0 ? text.length : lf > start && text[lf-1] === '\r' ? lf-1 : lf;
        const lineText = text.slice(start, end);
        start = lf < 0 ? text.length : lf + 1;
        lineNumber++;
        let lower: string | undefined;
        for (const query of active) {
          const {q, literal} = query;
          const column = q.isRegex
            ? findLineMatchColumn(lineText, q.pattern, true, q.caseSensitive)
            : (q.caseSensitive ? lineText : lower ??= lineText.toLowerCase()).indexOf(literal) + 1;
          if (column < 1) continue;
          query.totalMatches++;
          const matches = query.lanes[slot];
          if (matches.length < q.maxResults) {
            const match = {file: file.canonicalRel, lineNumber, column, lineText};
            query.context?.capture(match, matches.length, text, end - lineText.length, start);
            matches.push(match);
          }
        }
      }
    }
  }
  await Promise.all(Array.from({length: slots}, (_, i) => worker(i)));
  if (scanned && selected && 'offer' in selected && queries.some(q => q.totalMatches > 0)) {
    selected.offer(scanned.text, scanned.after);
  }
  return queries.map(({q, totalMatches, lanes, context}) => {
    const sorted = lanes.flat().sort((a, b) => a.file === b.file ? a.lineNumber - b.lineNumber : a.file < b.file ? -1 : 1);
    const matches = sorted.slice(0, q.maxResults);
    return {
      pattern: q.pattern, path: q.canonicalDir, isRegex: q.isRegex,
      caseSensitive: q.caseSensitive, includeGlob: q.includeGlob,
      matches, ...(context ? {context: context.select(matches)} : {}),
      totalMatches, isTruncated: totalMatches > q.maxResults,
    };
  });
}

async function readSearchText(abs: string, check?: ReturnType<SearchFilter['prepare']>,
  keep?: (item: {text: string; after: fs.Stats}) => void): Promise<string | undefined> {
  try {
    const fh = await fs.promises.open(abs, 'r');
    try {
      const collect = !keep && check?.observe(abs, fh);
      const probe = Buffer.allocUnsafe(1024);
      let used = 0;
      while (used < probe.length) {
        const { bytesRead } = await fh.read(probe, used, probe.length - used, used);
        if (bytesRead === 0) break;
        used += bytesRead;
        if (probe.subarray(0, used).includes(0)) return;
      }
      // Positional reads above leave the file cursor at byte zero.
      const text = used < probe.length ? probe.toString('utf8', 0, used) : await fh.readFile('utf8');
      if (collect) await collect(text).catch(() => undefined);
      if (keep) {
        const after = await fh.stat().catch(() => undefined);
        if (after) keep({text, after});
      }
      return text;
    } finally {
      await fh.close();
    }
  } catch {
    return;
  }
}

export async function executeDirectGrepSearch(
  op: NormalizedGrepOp,
  pathGuard: PathGuard
): Promise<GrepSearchResult> {
  return (await executeGrepPass([op], pathGuard))[0];
}

export function projectGrepSearch(
  wideResult: GrepSearchResult,
  narrowOp: NormalizedGrepOp
): GrepSearchResult {
  const globMatcher = compileGlobMatcher(narrowOp.includeGlob);
  const filtered: GrepMatch[] = [];

  for (const m of wideResult.matches) {
    if (narrowOp.canonicalDir !== '') {
      const inTargetDir =
        m.file === narrowOp.canonicalDir ||
        m.file.startsWith(`${narrowOp.canonicalDir}/`);
      if (!inTargetDir) continue;
    }
    if (globMatcher && !globMatcher(m.file)) {
      continue;
    }
    const col = findLineMatchColumn(
      m.lineText,
      narrowOp.pattern,
      narrowOp.isRegex,
      narrowOp.caseSensitive
    );
    if (col !== -1) {
      filtered.push({
        file: m.file,
        lineNumber: m.lineNumber,
        column: col,
        lineText: m.lineText,
      });
    }
  }

  filtered.sort((a, b) => {
    if (a.file !== b.file) {
      return a.file < b.file ? -1 : 1;
    }
    return a.lineNumber - b.lineNumber;
  });

  const totalMatches = filtered.length;
  const isTruncated = totalMatches > narrowOp.maxResults;
  const matches = isTruncated ? filtered.slice(0, narrowOp.maxResults) : filtered;

  return {
    pattern: narrowOp.pattern,
    path: narrowOp.canonicalDir,
    isRegex: narrowOp.isRegex,
    caseSensitive: narrowOp.caseSensitive,
    includeGlob: narrowOp.includeGlob,
    matches,
    totalMatches,
    isTruncated,
  };
}
