/**
 * Pure TypeScript unified diff & +/- line delta calculator (zero runtime dependencies).
 */

export interface UnifiedDiffSummary {
  unifiedDiff: string;
  linesAdded: number;
  linesRemoved: number;
}

type DiffEdit =
  | { type: 'equal'; oldIndex: number; newIndex: number; text: string }
  | { type: 'delete'; oldIndex: number; text: string }
  | { type: 'insert'; newIndex: number; text: string };

function splitLinesForDiff(content: string): string[] {
  if (content.length === 0) {
    return [];
  }
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  // Drop trailing empty element produced by final newline so line counts match `git diff`
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

export function computeUnifiedDiff(
  relativePath: string,
  beforeContent: string | null,
  afterContent: string | null,
  contextLines: number = 3
): UnifiedDiffSummary {
  const oldLines = beforeContent === null ? [] : splitLinesForDiff(beforeContent);
  const newLines = afterContent === null ? [] : splitLinesForDiff(afterContent);

  const edits = computeEdits(oldLines, newLines);

  let linesAdded = 0;
  let linesRemoved = 0;
  for (const edit of edits) {
    if (edit.type === 'insert') linesAdded++;
    if (edit.type === 'delete') linesRemoved++;
  }

  if (linesAdded === 0 && linesRemoved === 0 && beforeContent !== null && afterContent !== null) {
    return { unifiedDiff: '', linesAdded: 0, linesRemoved: 0 };
  }

  const headerOld = beforeContent === null ? '/dev/null' : `a/${relativePath}`;
  const headerNew = afterContent === null ? '/dev/null' : `b/${relativePath}`;

  // Build hunks around changed edit indices
  const changedIndices: number[] = [];
  for (let i = 0; i < edits.length; i++) {
    if (edits[i].type !== 'equal') {
      changedIndices.push(i);
    }
  }

  if (changedIndices.length === 0) {
    return { unifiedDiff: '', linesAdded: 0, linesRemoved: 0 };
  }

  const hunks: Array<{ start: number; end: number }> = [];
  let curStart = Math.max(0, changedIndices[0] - contextLines);
  let curEnd = Math.min(edits.length - 1, changedIndices[0] + contextLines);

  for (let k = 1; k < changedIndices.length; k++) {
    const nextStart = Math.max(0, changedIndices[k] - contextLines);
    const nextEnd = Math.min(edits.length - 1, changedIndices[k] + contextLines);
    if (nextStart <= curEnd + 1) {
      curEnd = nextEnd;
    } else {
      hunks.push({ start: curStart, end: curEnd });
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  hunks.push({ start: curStart, end: curEnd });

  const out: string[] = [`--- ${headerOld}`, `+++ ${headerNew}`];

  for (const hunk of hunks) {
    let oldCount = 0;
    let newCount = 0;
    let firstOldLine = 1;
    let firstNewLine = 1;
    let foundOld = false;
    let foundNew = false;

    const body: string[] = [];
    for (let i = hunk.start; i <= hunk.end; i++) {
      const e = edits[i];
      if (e.type === 'equal') {
        if (!foundOld) {
          firstOldLine = e.oldIndex + 1;
          foundOld = true;
        }
        if (!foundNew) {
          firstNewLine = e.newIndex + 1;
          foundNew = true;
        }
        oldCount++;
        newCount++;
        body.push(` ${e.text}`);
      } else if (e.type === 'delete') {
        if (!foundOld) {
          firstOldLine = e.oldIndex + 1;
          foundOld = true;
        }
        if (!foundNew) {
          firstNewLine = computeNewLineBefore(edits, i);
          foundNew = true;
        }
        oldCount++;
        body.push(`-${e.text}`);
      } else {
        if (!foundNew) {
          firstNewLine = e.newIndex + 1;
          foundNew = true;
        }
        if (!foundOld) {
          firstOldLine = computeOldLineBefore(edits, i);
          foundOld = true;
        }
        newCount++;
        body.push(`+${e.text}`);
      }
    }

    const oldStartDisplay = oldCount === 0 ? 0 : firstOldLine;
    const newStartDisplay = newCount === 0 ? 0 : firstNewLine;
    out.push(`@@ -${oldStartDisplay},${oldCount} +${newStartDisplay},${newCount} @@`);
    out.push(...body);
  }

  return {
    unifiedDiff: out.join('\n'),
    linesAdded,
    linesRemoved,
  };
}

function computeOldLineBefore(edits: DiffEdit[], idx: number): number {
  for (let i = idx - 1; i >= 0; i--) {
    const e = edits[i];
    if (e.type === 'equal' || e.type === 'delete') {
      return e.oldIndex + 2;
    }
  }
  return 1;
}

function computeNewLineBefore(edits: DiffEdit[], idx: number): number {
  for (let i = idx - 1; i >= 0; i--) {
    const e = edits[i];
    if (e.type === 'equal' || e.type === 'insert') {
      return e.newIndex + 2;
    }
  }
  return 1;
}

function computeEdits(oldLines: string[], newLines: string[]): DiffEdit[] {
  // Trim identical prefix & suffix in O(N) before running LCS on the core delta
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= prefix && newEnd >= prefix && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const edits: DiffEdit[] = [];
  for (let i = 0; i < prefix; i++) {
    edits.push({ type: 'equal', oldIndex: i, newIndex: i, text: oldLines[i] });
  }

  const midOld = oldLines.slice(prefix, oldEnd + 1);
  const midNew = newLines.slice(prefix, newEnd + 1);

  if (midOld.length * midNew.length <= 1_000_000) {
    // Exact DP LCS
    const m = midOld.length;
    const n = midNew.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const width = n + 1;

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i * width + j] = dp[(i + 1) * width + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * width + j];
          const right = dp[i * width + (j + 1)];
          dp[i * width + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        edits.push({
          type: 'equal',
          oldIndex: prefix + i,
          newIndex: prefix + j,
          text: midOld[i],
        });
        i++;
        j++;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
        edits.push({
          type: 'delete',
          oldIndex: prefix + i,
          text: midOld[i],
        });
        i++;
      } else {
        edits.push({
          type: 'insert',
          newIndex: prefix + j,
          text: midNew[j],
        });
        j++;
      }
    }
    while (i < m) {
      edits.push({ type: 'delete', oldIndex: prefix + i, text: midOld[i] });
      i++;
    }
    while (j < n) {
      edits.push({ type: 'insert', newIndex: prefix + j, text: midNew[j] });
      j++;
    }
  } else {
    // Bounded fallback for massive generated files (>1000x1000 changed lines)
    for (let i = 0; i < midOld.length; i++) {
      edits.push({ type: 'delete', oldIndex: prefix + i, text: midOld[i] });
    }
    for (let j = 0; j < midNew.length; j++) {
      edits.push({ type: 'insert', newIndex: prefix + j, text: midNew[j] });
    }
  }

  const suffixCount = oldLines.length - 1 - oldEnd;
  for (let k = 0; k < suffixCount; k++) {
    const oi = oldEnd + 1 + k;
    const ni = newEnd + 1 + k;
    edits.push({ type: 'equal', oldIndex: oi, newIndex: ni, text: oldLines[oi] });
  }

  return edits;
}
