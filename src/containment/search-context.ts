import type { GrepMatch, GrepWindow } from '../types.js';

// Optional, requested by the tool caller. Take neighboring lines out of
// the very same string as a match. Do not open new files, expand a glob
// or reinterpret the search as a read/prefetch hit.
const CANDIDATES = 16;
const MAX_WINDOW = 1_600;
const MAX_BODY = 3_200;
const MAX_WINDOWS = 4;

interface Excerpt {
  file: string;
  first: number;
  last: number;
  lines: string[];
  score: number;
}

export class SearchContext {
  private readonly windows = new WeakMap<GrepMatch, Excerpt>();
  constructor(private readonly radius: number) {
    if (!Number.isSafeInteger(radius) || radius < 1 || radius > 12) throw new Error('Invalid context radius');
  }

  capture(match: GrepMatch, laneIndex: number, text: string, start: number, end: number) {
    if (laneIndex >= CANDIDATES || end - start > MAX_WINDOW) return;
    const { file, lineNumber, lineText } = match;
    let a = start, b = end;
    let first = lineNumber, last = lineNumber;
    for (let i = 1; i <= this.radius; i++) {
      if (a > 0) {
        const left = a < 2 ? 0 : text.lastIndexOf('\n', a - 2) + 1;
        if (b - left <= MAX_WINDOW) { a = left; first--; }
      }
      if (b < text.length) {
        const lf = text.indexOf('\n', b);
        const right = lf < 0 ? text.length : lf + 1;
        if (right - a <= MAX_WINDOW) { b = right; last++; }
      }
      if ((!a || first > lineNumber - i) && (b === text.length || last < lineNumber + i)) break;
    }
    if (first === last) return;
    const lines = text.slice(a, b).split(/(?<=\n)/);
    // Favor definitions over repeated imports and commentary. Only matches
    // from the caller's final, sorted result can enter the reply.
    const score = /^\s*(?:\/\/|#|\*|import\b|from\b)/.test(lineText) ? 0 :
      /\b(?:def|class|interface|function|fn|func|struct|enum|const|type)\s+[a-z_$]/i.test(lineText) ? 2 : 1;
    this.windows.set(match, { file, first, last, lines, score });
  }

  select(matches: GrepMatch[]): GrepWindow[] {
    const candidates = matches.slice(0, CANDIDATES)
      .map(m => this.windows.get(m))
      .filter((x): x is Excerpt => !!x)
      .sort((a, b) => b.score - a.score);
    const ranges: Excerpt[] = [];
    let budget = MAX_BODY;
    for (const x of candidates) {
      const overlap = ranges.filter(r => r.file === x.file && r.first <= x.last + 1 && r.last + 1 >= x.first);
      if (!overlap.length && ranges.length === MAX_WINDOWS) continue;
      const first = Math.min(x.first, ...overlap.map(o => o.first));
      const last = Math.max(x.last, ...overlap.map(o => o.last));
      const lines = new Array<string>(last - first + 1);
      let cost = 0;
      for (const r of [x, ...overlap]) {
        for (const [i, line] of r.lines.entries()) {
          const j = r.first - first + i;
          if (r === x) cost += line.length;
          else if (lines[j] !== undefined) cost -= line.length;
          lines[j] = line;
        }
      }
      if (cost > budget || cost === 0) continue;
      budget -= cost;
      for (const r of overlap) ranges.splice(ranges.indexOf(r), 1);
      ranges.push({ ...x, first, last, lines });
    }
    return ranges.map(({file, first, last, lines}) =>
      ({file, startLine: first, endLine: last, content: lines.join('')}));
  }
}
