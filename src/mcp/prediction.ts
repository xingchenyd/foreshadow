import { posix as path } from 'node:path';
import type { GrepSearchResult, ListDirResult, ReadFileResult } from '../types.js';
import { localCoChanges, type CoChanges } from './history.js';
import { favor, parseHabits } from './habits.js';

export const taskTypes = ['auto', 'debug', 'test', 'explore', 'edit'] as const;
export type TaskType = typeof taskTypes[number];
type Task = Exclude<TaskType, 'auto'>;
type Reason = 'import' | 'call' | 'test-pair' | 'graph-peer' | 'grep' | 'definition'
  | 'task-path' | 'task-module' | 'symbol-file' | 'git-cochange' | 'entry-pair' | 'listed' | 'caller' | 'test-file' | 'habit';

export interface PredictionInfo {
  taskType: Task;
  /** Heuristic priority out of 100, not a calibrated probability. */
  score: number;
  reasons: Reason[];
  rank: number;
  candidates: number;
}

export interface RankedCandidate extends PredictionInfo {
  path: string;
}

export const SOURCE = /\.(?:[cm]?[jt]sx?|py|rs|go|java|cs|c|cc|cpp|h|hpp|rb|php)$/i;
export const SKIP_DIR = /^(?:\.|node_modules$|vendor$|dist$|dist-test$|coverage$|build$|__pycache__$|venv$)/i;
const TEST_NAME = /(?:^|\/)(?:tests?|__tests__|spec)\/|(?:^|\/)test_|(?:[._-](?:test|spec)|Tests?)\.[^.]+$/;

function eligible(file: string): boolean {
  return file.length <= 512 && SOURCE.test(file) && !/[\\:\x00-\x1f\uFFFD]/.test(file)
    && file.trim() === file && !file.split('/').some(part => !part || SKIP_DIR.test(part));
}

interface Edge {
  targets: string[];
  callOrder: number;
  typeOnly: boolean;
}

function targets(file: string, specifier: string): string[] {
  const base = path.join(path.dirname(file), specifier);
  const ts = /\.[cm]?tsx?$/.test(file);
  const ext = path.extname(base);
  if (ts && /^\.[cm]?jsx?$/.test(ext)) {
    const stem = base.slice(0, -ext.length);
    return [stem + ext.replace('j', 't'), base, stem + '.tsx'];
  }
  if (ext) return [base];
  const suffixes = ts ? ['.ts', '.tsx', '.js', '/index.ts'] : ['.js', '.jsx', '.ts', '/index.js'];
  return suffixes.map(s => base + s);
}

/** Shallow lexical edges from the *returned window*. No module evaluation or repository crawl. */
function edges(result: ReadFileResult): Edge[] {
  const lines = result.content.slice(0, 8192).split('\n', 64).map(s => s.length <= 512 ? s : '');
  const js = /\.[cm]?[jt]sx?$/.test(result.path);
  const calls = new Map<string, number>();
  for (const line of lines) {
    if (/^\s*(?:\/\/|#|\/\*|\*)/.test(line)) continue;
    for (const m of line.matchAll(/\b([A-Za-z_$][\w$]*)(?:\s*\.\s*[\w$]+)?\s*\(/g)) {
      if (!calls.has(m[1])) calls.set(m[1], calls.size);
    }
  }
  const output: Edge[] = [];
  const add = (ref: string, binding = '') => {
    let callOrder = Infinity;
    for (const part of binding.replace(/[{}]/g, '').split(',')) {
      const name = part.trim().split(/\s+as\s+|\s*:\s*/).at(-1);
      if (name) callOrder = Math.min(callOrder, calls.get(name) ?? Infinity);
    }
    const files = [...new Set(targets(result.path, ref).filter(eligible))];
    if (files.length) output.push({ targets: files, callOrder, typeOnly: /^\s*type\s+/.test(binding) });
  };
  for (let i = 0; i < lines.length && output.length < 16; i++) {
    let line = lines[i];
    if (js) {
      // Also support the common multiline named-import form, within the same window.
      if (/^\s*(?:import|export)\s+(?:type\s+)?\{[^}]*$/.test(line)) {
        for (let j = i + 1; j < Math.min(lines.length, i + 12); j++) {
          if (/^\s*\}\s+from\s+['"]/.test(lines[j])) {
            line += ' ' + lines[j];
            break;
          }
          if (!/^[\w\s$,]+$/.test(lines[j])) break;
          line += ' ' + lines[j];
        }
      }
      line = line.replace(/\s+/g, ' ');
      const esm = /^\s*(?:import|export)\s+(?:([^'"]*?)\s+from\s+)?['"](\.{1,2}\/[\w./-]{1,240})['"]/.exec(line);
      const cjs = /^\s*(?:const|let|var)\s+([^=]+?)\s*=\s*require\(\s*['"](\.{1,2}\/[\w./-]{1,240})['"]/.exec(line);
      const match = esm || cjs;
      if (match) add(match[2], match[1]);
    } else if (result.path.endsWith('.py')) {
      const mod = /^\s*from\s+(\.+)([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s+import\s+(.+)/.exec(line);
      if (mod) add('../'.repeat(mod[1].length - 1) + mod[2].replaceAll('.', '/') + '.py', mod[3]);
      // "from . import parser as p" references a module rather than a symbol.
      // Stay inside the observed statement and keep the same lexical edge cap.
      const siblings = /^\s*from\s+(\.+)\s+import\s+([^#]+)/.exec(line);
      if (siblings) {
        for (const token of siblings[2].split(',')) {
          if (output.length >= 16) break;
          const module = /^\s*([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?\s*$/.exec(token);
          if (module) add('../'.repeat(siblings[1].length - 1) + module[1] + '.py', module[2] ?? module[1]);
        }
      }
    } else if (/\.(?:h|c|cc|cpp|hpp)$/.test(result.path)) {
      const include = /^\s*#\s*include\s+"([\w./-]{1,240})"/.exec(line);
      if (include) add(include[1]);
    } else if (result.path.endsWith('.rs')) {
      const mod = /^\s*(?:pub\s+)?mod\s+(\w+)\s*;/.exec(line);
      if (mod) add(mod[1] + '.rs');
    }
  }
  // When several functions are invoked, prefer execution order over declaration order.
  return output.sort((a, b) => a.callOrder === b.callOrder ? 0 : a.callOrder - b.callOrder);
}

function counterparts(file: string): string[] {
  const ext = path.extname(file);
  const stem = path.basename(file, ext);
  const dir = path.dirname(file);
  const test = TEST_NAME.test(file);
  const base = test ? stem.replace(/^test_/, '').replace(/(?:[._-](?:test|spec)|Tests?)$/, '') : stem;
  const parallel = test
    ? dir.replace(/^(?:tests?|spec|__tests__)(?=\/|$)/, 'src').replace(/\/__tests__$/, '')
    : dir.replace(/^src(?=\/|$)/, 'tests');
  const names = test ? [base] : ext === '.py' ? ['test_' + base, base + '_test']
    : ext === '.go' ? [base + '_test'] : ['.java', '.cs'].includes(ext) ? [base + 'Test', base + 'Tests']
    : [base + '.test', base + '.spec'];
  const folders = test ? [parallel, dir, 'src', '.'] : [parallel, dir, 'tests', path.join(dir, '__tests__'), 'test'];
  const files = names.flatMap(name => folders.map(folder => path.join(folder, name + ext)));
  if (names.length > 1) files.splice(3, 0, path.join(dir, names[1] + ext));
  if (ext === '.py' && test && /\/tests?$/.test(dir) && stem !== base) {
    files.unshift(path.join(path.dirname(dir), base + ext));
  }
  return [...new Set(files)].filter(f => f !== file && eligible(f));
}

// Python suites commonly live beside the module, in a central test package,
// or in a separate package per component. Probe exact names only. No tree walk.
function packageTests(file: string): string[] {
  if (!file.endsWith('.py') || !file.includes('/')) return [];
  const name = path.basename(file, '.py');
  if (name.startsWith('__') || !/^\w+$/.test(name)) return [];
  const test = 'test_' + name + '.py';
  return [path.join(path.dirname(file), 'tests', test), 'tests/' + test, 'tests/' + name + '/tests.py'];
}

// Task weights affect ordering only. Independent evidence breaks ties; no likelihood model.
const WEIGHTS = {
  explore: { dependency: 62, call: 18, pair: 35, sibling: 47, history: 40, definition: 24, caller: 4 },
  debug:   { dependency: 53, call: 35, pair: 49, sibling: 46, history: 47, definition: 8, caller: 29 },
  test:    { dependency: 46, call: 14, pair: 89, sibling: 38, history: 45, definition: 8, caller: 6 },
  edit:    { dependency: 54, call: 16, pair: 48, sibling: 45, history: 71, definition: 20, caller: 6 },
};

class Ranking {
  private readonly rows = new Map<string, { score: number; reasons: Set<Reason> }>();
  constructor(private readonly task: Task, private readonly known: Set<string>) {}

  public add(file: string, score: number, ...signals: Reason[]): void {
    if (!eligible(file)) return;
    const row = this.rows.get(file) ?? { score: 0, reasons: new Set<Reason>() };
    row.score = Math.max(row.score, score);
    for (const signal of signals) row.reasons.add(signal);
    this.rows.set(file, row);
  }

  public ranked(): RankedCandidate[] {
    const result = [...this.rows].map(([file, row]) => {
      // A corroborated edge beats a single noisy signal. Count independent families only.
      const families = ['import', 'test-pair', 'graph-peer', 'git-cochange', 'grep']
        .filter(reason => row.reasons.has(reason as Reason)).length;
      const listed = this.known.has(file);
      if (listed) row.reasons.add('listed');
      const score = Math.min(100, row.score + (listed ? 9 : 0) + Math.max(0, families - 1) * 6);
      return { path: file, taskType: this.task, score, reasons: [...row.reasons] };
    }).sort((a, b) => b.score - a.score);
    return result.map((row, i) => ({ ...row, rank: i + 1, candidates: result.length }));
  }
}

/** Bounded session graph. Only observed tools add edges. Predictions never feed themselves. */
export class SmartPredictor {
  private readonly prior = parseHabits(process.env.FORESHADOW_HABITS);
  private readonly graph = new Map<string, Edge[]>();
  private readonly known = new Set<string>();
  private history?: Promise<CoChanges | undefined>;
  private inferred?: Task;
  private testing = 0;
  private firstSource = true;
  public historyState?: 'ready' | 'unavailable';

  constructor(private readonly root: string, private readonly task: TaskType, private readonly git: boolean,
    private readonly adaptive = false) {}

  public list(result: ListDirResult): void {
    for (const entry of result.entries.slice(0, 256)) {
      if (entry.type !== 'file') continue;
      const file = path.join(result.path, entry.relativePath);
      if (eligible(file)) this.known.add(file);
      if (this.known.size > 512) this.known.delete(this.known.values().next().value!);
    }
  }

  public async read(result: ReadFileResult): Promise<RankedCandidate[]> {
    const file = result.path;
    if (!eligible(file)) return [];
    const test = TEST_NAME.test(file);
    const task = this.task === 'auto' ? (test ? 'test' : this.inferred ?? 'explore') : this.task;
    this.inferred = undefined;
    const weights = WEIGHTS[task];
    const ranking = new Ranking(task, this.known);
    const outgoing = edges(result);
    this.graph.delete(file);
    this.graph.set(file, outgoing);
    if (this.graph.size > 64) this.graph.delete(this.graph.keys().next().value!);
    for (const edge of outgoing) {
      const called = Number.isFinite(edge.callOrder);
      const score = weights.dependency + (called ? weights.call : 0) - (edge.typeOnly ? 16 : 0);
      edge.targets.forEach((target, i) => ranking.add(target, score - 5 * i,
        'import', ...(called ? ['call' as const] : [])));
    }
    // A -> B and A -> C. Reading B after A can make C useful even when B has no imports.
    let parents = 0;
    for (const deps of [...this.graph.values()].reverse()) {
      if (!deps.some(edge => edge.targets.includes(file))) continue;
      if (++parents > 4) break;
      for (const edge of deps) {
        if (edge.targets.includes(file)) continue;
        edge.targets.forEach((target, i) => ranking.add(target, weights.sibling - 5 * i, 'graph-peer'));
      }
    }
    const pairs = counterparts(file);
    pairs.forEach((peer, i) => ranking.add(peer, weights.pair - i, 'test-pair'));
    // The entry module is a stronger indication of task scope than every
    // dependency seen afterwards. Give only its exact companion tests a
    // one-shot priority. Corroborated calls can still outrank these probes.
    if (file.endsWith('.py') && this.firstSource && !test && this.adaptive && this.task === 'auto' &&
        task === 'explore' && !path.basename(file).startsWith('__')) {
      this.firstSource = false;
      const exact = packageTests(file.replace(/\/_([a-zA-Z]\w*\.py)$/, '/$1'));
      exact.forEach((peer, i) => ranking.add(peer, 84 - i, 'test-pair', 'entry-pair'));
    }
    // Dependency-free entry points in colocated test projects often open
    // directly into a test, without an import edge to follow first.
    if (this.firstSource && this.adaptive && !test && this.task === 'auto' && task === 'explore' &&
        /\.(?:[cm]?[jt]sx?|go|java|cs)$/.test(file)) {
      this.firstSource = false;
      if (!outgoing.length) {
        const peers = pairs.filter(p => path.dirname(p) === path.dirname(file) || p.startsWith('tests/'));
        peers.slice(0, 4).forEach((p, i) => ranking.add(p, 78 - i * 2, 'test-pair', 'entry-pair'));
      }
    }
    // Further modules require test intent or a corroborating directory listing.
    this.testing = test ? 4 : Math.max(0, this.testing - 1);
    if (!test && (task === 'test' || (this.task === 'auto' && task === 'explore'))) {
      packageTests(file).forEach((peer, i) => {
        // Seeing one test doesn't imply every later dependency will
        // need a companion test. Require a listing, entry or test intent.
        if (task === 'test' || (!this.adaptive && this.testing > 0) || this.known.has(peer)) {
          ranking.add(peer, task === 'test' ? 96 - i * 3 : 86 - i * 7, 'test-pair');
        }
      });
    }
    if (this.git) {
      this.history ??= localCoChanges(this.root);
      const history = await this.history;
      this.historyState = history ? 'ready' : 'unavailable';
      for (const [peer, count] of history?.get(file) ?? []) {
        if (count >= 2) ranking.add(peer, weights.history + Math.min(15, count * 3), 'git-cochange');
      }
    }
    return favor(file,ranking.ranked(),this.prior);
  }

  public search(result: GrepSearchResult): RankedCandidate[] {
    this.inferred = undefined;
    if (result.isTruncated || !result.matches.length || result.matches.length > 16) return [];
    const task = this.task !== 'auto' ? this.task : /error|exception|fail|panic|traceback/i.test(result.pattern.slice(0, 128))
      ? 'debug' : /test|spec|assert/i.test(result.pattern.slice(0, 128)) ? 'test' : 'explore';
    this.inferred = task;
    const weights = WEIGHTS[task];
    const ranking = new Ranking(task, this.known);
    // A bounded literal identifier can point to a module even when several
    // files contain calls. Compare whole stems, ignoring case and separators.
    const symbol = this.adaptive && !result.isRegex
      ? result.pattern.slice(0, 128).match(/[A-Za-z_]\w{2,}/g)?.at(-1) : undefined;
    const stem = symbol?.toLowerCase().replaceAll('_', '');
    for (const { file, lineText } of result.matches) {
      const line = lineText.slice(0, 512);
      const named = !!stem && stem.length >= 3 && path.parse(file).name.toLowerCase().replace(/[-_]/g, '') === stem;
      const definition = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|def|fn|interface|const|let|type|func)\s+/.test(line)
        || (this.adaptive && (/^\s*(?:(?:pub(?:\(crate\))?|public|private|final|static|protected|async|export|abstract|unsafe|virtual|override|internal|sealed|readonly)\s+){0,6}(?:struct|impl|module|fn|func|def|class|enum|interface|trait|function|record|type|const)\s+/.test(line)
          || (!!symbol && line.includes(symbol + '(') && /^\s*(?:private|public|protected|static|final|override|void|bool|int|long|inline|async)\s+/.test(line))));
      const caller = !definition && /\b\w+\s*\(/.test(line);
      const isTest = TEST_NAME.test(file);
      const reasons: Reason[] = ['grep'];
      if (definition) reasons.push('definition');
      if (named) reasons.push('symbol-file');
      if (caller) reasons.push('caller');
      if (isTest) reasons.push('test-file');
      ranking.add(file, 50 + (definition ? weights.definition : caller ? weights.caller : 0)
        + (named ? 20 : 0) + (isTest && task === 'test' ? 38 : 0), ...reasons);
    }
    const ranked = ranking.ranked();
    // Avoid choosing a random hit when there is no ranking evidence.
    if (ranked.length > 1 && ranked[0].score === ranked[1].score) return [];
    // A repeated generic match is a weak predictor. Also avoid promoting
    // a weak runner-up just because the winner is already in the cache.
    if (!this.adaptive) return ranked;
    return ranked.filter((hint, i) => hint.score >= 64 || (i === 0 && result.matches.length <= 3));
  }
}

// Admission is separate from ranking. A candidate is never trained on the next
// request until that request completes. No state crosses a direct MCP session.
type Decline = 'weak' | 'ambiguous' | 'cost' | 'feedback' | 'unavailable' | 'budget';
export interface AdaptiveStats extends Record<Decline, number> {
  missedWithinWindow: number;
  immediateHits: number;
  secondHits: number;
  lateHits: number;
  unusedBytes: number;
  peakUnusedBytes: number;
}

interface Trial {
  bytes: number;
  task: Task;
  age: number;
}

export const MAX_UNUSED_BYTES = 512 * 1024;

export class AdaptiveAdmission {
  private readonly trials = new Map<string, Trial>();
  private readonly debt = new Map<Task, number>();
  public readonly stats: AdaptiveStats = {
    weak: 0, ambiguous: 0, cost: 0, feedback: 0, unavailable: 0, budget: 0,
    missedWithinWindow: 0, immediateHits: 0, secondHits: 0, lateHits: 0, unusedBytes: 0, peakUnusedBytes: 0,
  };

  public admit(file: string, task: Task, bytes: number): void {
    this.trials.set(file, { task, bytes, age: 0 });
    this.stats.unusedBytes += bytes;
    this.stats.peakUnusedBytes = Math.max(this.stats.peakUnusedBytes, this.stats.unusedBytes);
  }

  public cancel(file: string): void {
    const trial = this.trials.get(file);
    if (trial) this.stats.unusedBytes -= trial.bytes;
    this.trials.delete(file);
  }

  public observe(file: string, reused: boolean): void {
    for (const [target, trial] of this.trials) {
      const { task, bytes } = trial;
      const penalty = this.debt.get(task) ?? 0;
      if (target === file && reused) {
        if (trial.age === 0) this.stats.immediateHits++;
        else if (trial.age === 1) this.stats.secondHits++;
        else this.stats.lateHits++;
        this.cancel(target);
        this.debt.set(task, Math.max(0, penalty - 18));
      } else if (trial.age < 2 && (target === file || trial.age + 1 === 2)) {
        // The forecast is stale or the next two reads went elsewhere.
        trial.age = 2;
        this.stats.missedWithinWindow++;
        this.debt.set(task, Math.min(48, penalty + 12 + (bytes > 24 * 1024 ? 6 : 0)));
      } else if (trial.age < 2) trial.age++;
    }
  }

  public reason(hint: PredictionInfo, alternatives: readonly RankedCandidate[], bytes: number): Decline | undefined {
    const { taskType: task, score, reasons } = hint;
    const floor = { explore: 48, debug: 50, test: 50, edit: 50 }[task];
    // A shared importer is too weak on its own. Multiple tied plain imports
    // provide weaker evidence than a named call or a matching test.
    const plain = reasons.includes('import') && !reasons.includes('call');
    const rivals = plain ? alternatives.filter(item => item.score >= score && item.reasons.includes('import')).length : 1;
    // A tie among unrelated passive imports carries no ordering evidence.
    // Permit a short list only when an independent edge corroborates it.
    if (plain && alternatives[hint.rank - 1]?.path.endsWith('.py')
        && rivals > (reasons.includes('graph-peer') ? 3 : 1)) return 'ambiguous';
    const target = alternatives[hint.rank - 1]?.path;
    if (target?.endsWith('.py') && reasons.includes('import') && !reasons.includes('listed') &&
        !reasons.includes('git-cochange') && !reasons.includes('habit')) {
      // A test reading a fixture or a broad utility module is a weak
      // handoff. A unique named call is stronger than several tied calls.
      if (task === 'test' && plain) return 'weak';
      const tied = alternatives.some(x => x.path !== target && x.score >= score && x.reasons.includes('call'));
      if (!plain && tied && !reasons.includes('graph-peer')) return 'ambiguous';
      const shared = /(?:^|\/)_{0,2}(?:utils?|common|helpers?|compat|constants?|exceptions?|types?)\.py$/i.test(target);
      if (shared && bytes > 12 * 1024 && !reasons.includes('listed')) return 'cost';
      if (this.trials.size > 0 && task === 'explore' && !reasons.includes('graph-peer')) return 'feedback';
    }
    const confidence = score + (plain && rivals === 1 ? 4 : 0);
    if (confidence < floor || reasons.every(r => r === 'graph-peer' || r === 'listed')) return 'weak';
    // Charge for each doubling of plausible competitors. Linear growth would
    // suppress virtually all imports in ordinary entry modules.
    const margin = confidence - floor - 4 * Math.floor(Math.log2(Math.max(1, rivals)));
    if (margin < 0) return 'ambiguous';
    // Unlisted exploration is capped at 32 KiB, except for the entry
    // module's exact test pair. Allow one such probe up to 80 KiB.
    const entryPair = reasons.includes('entry-pair');
    if (task === 'explore' && bytes > (entryPair ? 80 : 32) * 1024 && !reasons.includes('listed')) return 'cost';
    if (task !== 'test' && reasons.length === 1 && reasons[0] === 'test-pair' && bytes > 24 * 1024) return 'cost';
    const sizeCost = bytes > 96 * 1024 ? 34 : bytes > 48 * 1024 ? 18 :
      bytes > 24 * 1024 ? 10 : bytes > 12 * 1024 ? 5 : 0;
    if (margin < sizeCost) return 'cost';
    const penalty = this.debt.get(task) ?? 0;
    // Never accumulate more than four maximum-size predictions of unused
    // work across tasks. Near-term exposure per task falls from 128 to 32 KiB
    // with misses. Old trials still count toward the session limit, and only
    // real reuse or cancellation releases their bytes.
    if (bytes + this.stats.unusedBytes > MAX_UNUSED_BYTES) return 'budget';
    let outstanding = 0;
    for (const trial of this.trials.values()) {
      if (trial.task === task && trial.age < 2) outstanding += trial.bytes;
    }
    const firstPath = reasons.includes('task-path') && penalty === 0 && this.trials.size === 0;
    if (!firstPath && outstanding + bytes > (128 - penalty * 2) * 1024) {
      this.debt.set(task, Math.max(0, penalty - 4));
      return 'budget';
    }
    if (margin < sizeCost + penalty) {
      // Make room for a recovery trial after several otherwise viable skips.
      this.debt.set(task, penalty - Math.min(4, penalty));
      return 'feedback';
    }
    return;
  }
}
