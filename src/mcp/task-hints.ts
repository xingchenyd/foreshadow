import { SKIP_DIR, SOURCE, type RankedCandidate, type TaskType } from './prediction.js';

// A path hint is derived exclusively from the current user's request. Never
// pass prompts, file contents, pasted secrets or a complete stack to a child.
export interface TaskFileHint {
  path: string;
  source: 'path' | 'module';
}
const SENSITIVE = /^(?:\.|secrets?|credentials?|auth|tokens?|passwords?|private|config\.local)(?:[._-]|$)/i;
export function eligible(file: unknown): file is string {
  return typeof file === 'string' && file.length <= 200 && SOURCE.test(file)
    && /^(?:[\w-][\w.-]{0,63}\/){0,10}[\w-][\w.-]{0,79}$/.test(file)
    && !file.includes('..') && !file.split('/').some(x => SKIP_DIR.test(x) || SENSITIVE.test(x));
}
function normalize(input: unknown): TaskFileHint[] {
  if (!Array.isArray(input) || input.length > 32) return [];
  const found = new Map<string, TaskFileHint>();
  for (const row of input) {
    if (!eligible(row?.path) || !['path', 'module'].includes(row.source)) continue;
    if (!found.has(row.path)) found.set(row.path, { path: row.path, source: row.source });
    if (found.size === 4) break;
  }
  return [...found.values()];
}

export function parseTaskHints(raw = ''): TaskFileHint[] {
  if (!raw || raw.length > 1200) return [];
  try { return normalize(JSON.parse(raw)); } catch { return []; }
}

/** Source paths only. No filesystem access, globbing, module loading or directory walk. */
export function initialPaths(request: string): TaskFileHint[] {
  if (typeof request !== 'string') return [];
  const text = request.slice(0, 32_000).replaceAll('\\', '/');
  if (!text.includes('.')) return [];
  const refs: TaskFileHint[] = [];
  const stack: TaskFileHint[] = [];
  const add = (file: string, source: TaskFileHint['source'], list = refs) => {
    if (eligible(file) && !list.some(h => h.path === file) && list.length < 12) list.push({ path: file, source });
  };
  // GitHub links and traceback lines are frequent in bug reports. Strip the
  // fixed source prefix and reject absolute filesystem paths and arbitrary URLs.
  for (const m of text.matchAll(/(?:https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:blob|raw)\/[\w.-]+\/|\/site-packages\/|(?:^|[\s("'：，、（“\[\x60]|(?<=\p{Script=Han})(?=@))@?(?:\.\/)?)([\w-][\w.\/-]{1,199}\.(?:[cm]?[jt]sx?|py|rs|go|java|cs|c|cc|cpp|h|hpp|rb|php))(?=$|[^\w./-]|\.(?!\w))/gimu)) {
    if (m[1].includes('/') || m[0].includes('@')) {
      // A user's own path carries more evidence than an installed wrapper.
      // Within a conventional Python traceback the innermost frame is last.
      const suffix = text.slice(m.index + m[0].length, m.index + m[0].length + 24);
      const frame = m[0].includes('/site-packages/') && /^["'],\s+line\s+\d+/.test(suffix);
      const file = frame ? m[1].split('/site-packages/').at(-1)! : m[1];
      add(file, 'path', frame ? stack : refs);
    }
  }
  for (const frame of stack.reverse()) add(frame.path, frame.source);
  // Never use ambiguous import lists. A unique qualified class in a
  // traceback or a marked module can be stronger than a bare import.
  if (!refs.length) {
    const modules = new Set<string>();
    for (const m of text.matchAll(/(?:^|[\s>])from\s+([a-zA-Z_]\w*(?:\.\w+){2,7})\s+import\b/gm)) {
      modules.add(m[1].replaceAll('.', '/') + '.py');
    }
    const quoted = new Set<string>();
    for (const m of text.matchAll(/(?:^|[\s\x60"'\[])([a-z_]\w*(?:\.[a-z_]\w*){2,7})\.[A-Z]\w*\b/gm)) {
      quoted.add(m[1]);
    }
    for (const m of text.matchAll(/(?:\x60|\[)([a-z_]\w*(?:\.[a-z_]\w*){2,7})(?:\x60|\])/g)) {
      // A bare host name, version, or file extension is not a source cue.
      if (!/\.(?:com|org|net|dev|edu|io|co|cn|ai|app|info|py|js|ts|rs|go|rb|php|json|log|txt|yaml|md)$/.test(m[1])) quoted.add(m[1]);
    }
    if (modules.size === 1) add([...modules][0], 'module');
    else if (quoted.size === 1) add([...quoted][0].replaceAll('.', '/') + '.py', 'module');
  }
  // Skip package marker frames when a traceback also names a concrete file.
  if (refs.some(h => !h.path.endsWith('/__init__.py'))) {
    for (let i = refs.length - 1; i >= 0; --i) if (refs[i].path.endsWith('/__init__.py')) refs.splice(i, 1);
  }
  const out: TaskFileHint[] = [];
  for (const hint of refs) {
    out.push(hint);
    if (hint.path.endsWith('.py') && !/^(?:src|lib|tests?)\//.test(hint.path) && refs.length <= 2) {
      out.push({ ...hint, path: 'src/' + hint.path }, { ...hint, path: 'lib/' + hint.path });
    }
  }
  return normalize(out);
}

export function taskCandidates(hints: unknown, task: TaskType): RankedCandidate[] {
  const items = normalize(hints);
  return items.map(({ path, source }, i) => ({
    path, taskType: task === 'auto' ? 'debug' : task,
    score: source === 'path' ? 97 - i : 81 - i, reasons: [source === 'path' ? 'task-path' : 'task-module'],
    candidates: items.length, rank: i + 1,
  }));
}
