import * as fs from 'node:fs';
import * as path from 'node:path';
import { GroundedEntity } from '../types.js';
import { PathContainmentError, PathGuard } from '../utils/path-guard.js';

const IGNORED_DIRS = new Set([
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

const CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.json',
  '.md',
  '.yaml',
  '.yml',
  '.toml',
  '.sql',
  '.sh',
]);

const SYMBOL_STOPWORDS = new Set([
  'function',
  'return',
  'const',
  'export',
  'import',
  'default',
  'async',
  'await',
  'string',
  'number',
  'boolean',
  'object',
  'Promise',
  'Record',
  'Array',
  'Error',
  'check',
  'inspect',
  'around',
  'verify',
  'should',
  'before',
  'after',
]);

interface TrieNode {
  children: Map<string, TrieNode>;
  canonicalPaths: Set<string>;
}

function createTrieNode(): TrieNode {
  return { children: new Map(), canonicalPaths: new Set() };
}

/**
 * Bounded Damerau-Levenshtein distance (returns Infinity if > maxDist).
 */
function boundedEditDistance(a: string, b: string, maxDist: number = 1): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDist) return Infinity;

  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return Infinity;
  }

  return dp[m][n] <= maxDist ? dp[m][n] : Infinity;
}

/**
 * Fast in-memory Workspace Path & Exported Symbol Trie.
 * Resolves partial paths, basenames, single-typo filenames, and exported symbol names
 * to real workspace files with zero bogus ENOENT prefetches.
 */
export class WorkspaceTrie {
  private readonly pathGuard: PathGuard;
  private root: TrieNode = createTrieNode();
  private exactLowerMap = new Map<string, string>();
  private suffixMap = new Map<string, Set<string>>();
  private basenameLowerMap = new Map<string, Set<string>>();
  private symbolMap = new Map<string, Set<string>>();
  private fileSymbolsMap = new Map<string, Set<string>>();
  private bogusPreventedCount = 0;

  constructor(workspaceRoot: string | PathGuard, options: { indexOnStart?: boolean } = {}) {
    this.pathGuard = typeof workspaceRoot === 'string' ? new PathGuard(workspaceRoot) : workspaceRoot;
    if (options.indexOnStart !== false) this.rebuildIndex();
  }

  public rebuildIndex(): void {
    this.root = createTrieNode();
    this.exactLowerMap.clear();
    this.suffixMap.clear();
    this.basenameLowerMap.clear();
    this.symbolMap.clear();
    this.fileSymbolsMap.clear();

    if (!fs.existsSync(this.pathGuard.rootAbs)) {
      return;
    }
    this.walkDirectory(this.pathGuard.rootAbs);
  }

  public getIndexedFileCount(): number {
    return this.exactLowerMap.size;
  }

  public getIndexedSymbolCount(): number {
    return this.symbolMap.size;
  }

  public getBogusPreventedCount(): number {
    return this.bogusPreventedCount;
  }

  public upsertFile(inputRelPath: string, contentOverride?: string): void {
    let resolved;
    try {
      resolved = this.pathGuard.resolve(inputRelPath);
    } catch {
      return;
    }
    const canonical = resolved.canonicalRel;
    if (!canonical) return;

    this.removeFileSymbols(canonical);

    const lower = canonical.toLowerCase();
    this.exactLowerMap.set(lower, canonical);

    const segments = canonical.split('/');
    let node = this.root;
    for (const seg of segments) {
      const key = seg.toLowerCase();
      let child = node.children.get(key);
      if (!child) {
        child = createTrieNode();
        node.children.set(key, child);
      }
      node = child;
    }
    node.canonicalPaths.add(canonical);

    // Index all trailing segment suffixes: e.g. "jwt.ts", "auth/jwt.ts", "src/auth/jwt.ts"
    for (let i = 0; i < segments.length; i++) {
      const suffix = segments.slice(i).join('/').toLowerCase();
      let bucket = this.suffixMap.get(suffix);
      if (!bucket) {
        bucket = new Set();
        this.suffixMap.set(suffix, bucket);
      }
      bucket.add(canonical);
    }

    const baseLower = segments[segments.length - 1].toLowerCase();
    let baseBucket = this.basenameLowerMap.get(baseLower);
    if (!baseBucket) {
      baseBucket = new Set();
      this.basenameLowerMap.set(baseLower, baseBucket);
    }
    baseBucket.add(canonical);

    // Index exported symbols for fast symbol-to-file resolution
    const ext = path.posix.extname(canonical).toLowerCase();
    if (CODE_EXTENSIONS.has(ext)) {
      try {
        const text =
          contentOverride !== undefined
            ? contentOverride
            : this.readSmallFileSafe(resolved.absPath);
        if (text !== null) {
          const symbols = this.extractExportedSymbols(text);
          this.fileSymbolsMap.set(canonical, symbols);
          for (const sym of symbols) {
            let symFiles = this.symbolMap.get(sym);
            if (!symFiles) {
              symFiles = new Set();
              this.symbolMap.set(sym, symFiles);
            }
            symFiles.add(canonical);
          }
        }
      } catch {
        // Ignore unreadable binary/locked file during indexing
      }
    }
  }

  public removeFile(inputRelPath: string): void {
    let canonical: string;
    try {
      canonical = this.pathGuard.resolve(inputRelPath).canonicalRel;
    } catch {
      return;
    }
    if (!canonical) return;

    this.exactLowerMap.delete(canonical.toLowerCase());
    this.removeFileSymbols(canonical);

    const segments = canonical.split('/');
    for (let i = 0; i < segments.length; i++) {
      const suffix = segments.slice(i).join('/').toLowerCase();
      const bucket = this.suffixMap.get(suffix);
      if (bucket) {
        bucket.delete(canonical);
        if (bucket.size === 0) this.suffixMap.delete(suffix);
      }
    }

    const baseLower = segments[segments.length - 1].toLowerCase();
    const baseBucket = this.basenameLowerMap.get(baseLower);
    if (baseBucket) {
      baseBucket.delete(canonical);
      if (baseBucket.size === 0) this.basenameLowerMap.delete(baseLower);
    }
  }

  /**
   * Resolves a single candidate file path, partial suffix, fuzzy filename, or exported symbol
   * to grounded workspace files that exist on disk right now.
   */
  public resolveToken(rawCandidate: string, lineHint?: number): GroundedEntity[] {
    const cleaned = rawCandidate
      .trim()
      .replace(/^[`'"([{<]+|[`'")\]}>.,;!?]+$/g, '');
    if (cleaned.length < 2) {
      return [];
    }

    // Strip `:line[:col]` suffix if attached (e.g. `src/auth/jwt.ts:90:12`)
    let token = cleaned;
    let parsedLine = lineHint;
    const lineMatch = /^(.+?):(\d+)(?::\d+)?$/.exec(cleaned);
    if (lineMatch) {
      token = lineMatch[1];
      parsedLine = Number.parseInt(lineMatch[2], 10);
    }

    let normalized = token.replace(/\\/g, '/').replace(/^\.\//, '');

    // Resolve absolute workspace references to the same keys used by the index.
    if (normalized.includes('..') || normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)) {
      try {
        normalized = this.pathGuard.resolve(normalized).canonicalRel;
      } catch (err) {
        if (err instanceof PathContainmentError) {
          this.bogusPreventedCount++;
          return [];
        }
      }
    }

    const lower = normalized.toLowerCase();

    // 1. Exact workspace-relative path match
    const exactMatch = this.exactLowerMap.get(lower);
    if (exactMatch && this.existsInWorkspace(exactMatch)) {
      return [
        {
          rawToken: rawCandidate,
          canonicalPath: exactMatch,
          matchKind: 'exact_path',
          lineHint: parsedLine,
          confidence: 1.0,
        },
      ];
    }

    // 2. Trailing path suffix / basename match (e.g. "jwt.ts" -> "src/auth/jwt.ts")
    const suffixMatches = this.suffixMap.get(lower);
    if (suffixMatches && suffixMatches.size > 0) {
      const validPaths = [...suffixMatches]
        .filter((p) => this.existsInWorkspace(p))
        .sort((a, b) => a.length - b.length)
        .slice(0, 2);
      if (validPaths.length > 0) {
        return validPaths.map((p) => ({
          rawToken: rawCandidate,
          canonicalPath: p,
          matchKind: 'suffix_path',
          lineHint: parsedLine,
          confidence: validPaths.length === 1 ? 0.95 : 0.85,
        }));
      }
    }

    // 3. Exported symbol lookup (e.g. "verifySignature" -> "src/auth/jwt.ts")
    if (/^[A-Za-z_$][A-Za-z0-9_$]{2,}$/.test(normalized) && !SYMBOL_STOPWORDS.has(normalized)) {
      const symPaths = this.symbolMap.get(normalized);
      if (symPaths && symPaths.size > 0) {
        const validSymPaths = [...symPaths]
          .filter((p) => this.existsInWorkspace(p))
          .sort((a, b) => a.length - b.length)
          .slice(0, 2);
        if (validSymPaths.length > 0) {
          return validSymPaths.map((p) => ({
            rawToken: rawCandidate,
            canonicalPath: p,
            matchKind: 'exported_symbol',
            symbolName: normalized,
            lineHint: parsedLine,
            confidence: 0.88,
          }));
        }
      }
    }

    // 4. Bounded edit-distance <= 1 fuzzy basename grounding for explicit code filenames
    const ext = path.posix.extname(lower);
    const baseOnly = path.posix.basename(lower);
    const stemOnly = baseOnly.slice(0, baseOnly.length - ext.length);
    if (CODE_EXTENSIONS.has(ext) && stemOnly.length >= 4 && !lower.includes('/')) {
      const fuzzyCandidates = new Set<string>();
      for (const [indexedBase, paths] of this.basenameLowerMap.entries()) {
        if (path.posix.extname(indexedBase) !== ext) continue;
        if (boundedEditDistance(baseOnly, indexedBase, 1) <= 1) {
          for (const p of paths) {
            if (this.existsInWorkspace(p)) {
              fuzzyCandidates.add(p);
            }
          }
        }
      }
      if (fuzzyCandidates.size === 1) {
        const [onlyMatch] = fuzzyCandidates;
        return [
          {
            rawToken: rawCandidate,
            canonicalPath: onlyMatch,
            matchKind: 'fuzzy_basename',
            lineHint: parsedLine,
            confidence: 0.78,
          },
        ];
      }
    }

    // If it looked like an explicit file reference with extension, record prevented bogus ENOENT
    if (CODE_EXTENSIONS.has(ext)) {
      this.bogusPreventedCount++;
    }

    return [];
  }

  /**
   * Scans a completed token text segment and extracts grounded workspace entities.
   */
  public extractEntitiesFromText(text: string): GroundedEntity[] {
    const lineHintMatch = /\bline[s]?\s+(\d+)/i.exec(text);
    const contextLineHint = lineHintMatch
      ? Number.parseInt(lineHintMatch[1], 10)
      : undefined;

    const candidates = new Set<string>();

    // Backticked spans (`jwt.ts`, `src/auth/jwt.ts`, `verifySignature`)
    const backtickRegex = /`([^`\r\n]{2,120})`/g;
    let m: RegExpExecArray | null;
    while ((m = backtickRegex.exec(text)) !== null) {
      const inner = m[1].trim();
      if (!inner.includes(' ')) {
        candidates.add(inner);
      } else {
        for (const part of inner.split(/\s+/)) {
          if (part.length >= 3) candidates.add(part);
        }
      }
    }

    // File path / filename tokens with extensions
    const fileTokenRegex =
      /(?:^|[\s'"([{<])([A-Za-z0-9_./\\-]+?\.[A-Za-z0-9]{1,8}(?::\d+)?)(?=$|[\s'")\]}>.,;!?])/g;
    while ((m = fileTokenRegex.exec(text)) !== null) {
      candidates.add(m[1]);
    }

    // CamelCase / snake_case symbol identifiers
    const identRegex = /\b([A-Za-z_][A-Za-z0-9_]{3,64})\b/g;
    while ((m = identRegex.exec(text)) !== null) {
      const id = m[1];
      if (!SYMBOL_STOPWORDS.has(id) && this.symbolMap.has(id)) {
        candidates.add(id);
      }
    }

    const byPath = new Map<string, GroundedEntity>();
    for (const candidate of candidates) {
      const groundedList = this.resolveToken(candidate, contextLineHint);
      for (const g of groundedList) {
        const existing = byPath.get(g.canonicalPath);
        if (!existing) {
          byPath.set(g.canonicalPath, { ...g });
        } else {
          if (g.confidence > existing.confidence) {
            byPath.set(g.canonicalPath, {
              ...g,
              symbolName: g.symbolName ?? existing.symbolName,
              lineHint: g.lineHint ?? existing.lineHint,
            });
          } else {
            if (!existing.symbolName && g.symbolName) {
              existing.symbolName = g.symbolName;
            }
            if (existing.lineHint === undefined && g.lineHint !== undefined) {
              existing.lineHint = g.lineHint;
            }
          }
        }
      }
    }

    return [...byPath.values()].sort((a, b) => b.confidence - a.confidence);
  }

  private existsInWorkspace(canonicalRel: string): boolean {
    try {
      const resolved = this.pathGuard.resolve(canonicalRel);
      return fs.existsSync(resolved.absPath) && fs.statSync(resolved.absPath).isFile();
    } catch {
      return false;
    }
  }

  private walkDirectory(dirAbs: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.foreshadow') || IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      const fullPath = path.join(dirAbs, entry.name);
      if (entry.isSymbolicLink()) {
        continue;
      }
      if (entry.isDirectory()) {
        this.walkDirectory(fullPath);
      } else if (entry.isFile()) {
        const rel = path
          .relative(this.pathGuard.rootAbs, fullPath)
          .split(path.sep)
          .join('/');
        this.upsertFile(rel);
      }
    }
  }

  private readSmallFileSafe(absPath: string): string | null {
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size > 256 * 1024) {
      return null;
    }
    return fs.readFileSync(absPath, 'utf8');
  }

  private extractExportedSymbols(source: string): Set<string> {
    const symbols = new Set<string>();
    const patterns = [
      /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
      /\bexport\s*\{\s*([^}]+)\}/g,
      /^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm,
      /^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/gm,
      /\bpub\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+([A-Za-z_][A-Za-z0-9_]*)/g,
      /\bfunc\s+([A-Z][A-Za-z0-9_]*)\s*\(/g,
    ];

    for (let pIdx = 0; pIdx < patterns.length; pIdx++) {
      const regex = patterns[pIdx];
      let match: RegExpExecArray | null;
      while ((match = regex.exec(source)) !== null) {
        if (pIdx === 1) {
          // `export { foo, bar as baz }`
          const parts = match[1].split(',');
          for (const part of parts) {
            const aliasParts = part.trim().split(/\s+as\s+/);
            const exportedName = (aliasParts[1] ?? aliasParts[0]).trim();
            if (/^[A-Za-z_$][A-Za-z0-9_$]{2,}$/.test(exportedName)) {
              symbols.add(exportedName);
            }
          }
        } else {
          const sym = match[1];
          if (sym && sym.length >= 3 && !SYMBOL_STOPWORDS.has(sym)) {
            symbols.add(sym);
          }
        }
      }
    }

    return symbols;
  }

  private removeFileSymbols(canonical: string): void {
    const prevSymbols = this.fileSymbolsMap.get(canonical);
    if (!prevSymbols) return;
    for (const sym of prevSymbols) {
      const bucket = this.symbolMap.get(sym);
      if (bucket) {
        bucket.delete(canonical);
        if (bucket.size === 0) {
          this.symbolMap.delete(sym);
        }
      }
    }
    this.fileSymbolsMap.delete(canonical);
  }
}
