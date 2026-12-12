import type { DirEntryInfo, GrepMatch, GrepSearchResult, ListDirResult } from '../types.js';

const directoryColumns = ['name', 'relativePath', 'type', 'size', 'depth'] as const satisfies readonly (keyof DirEntryInfo)[];
const matchColumns = ['file', 'lineNumber', 'column', 'lineText'] as const satisfies readonly (keyof GrepMatch)[];
const wrappedTools = new Set(['read_file', 'list_dir', 'grep_search', 'shadow_exec']);

/**
 * Encode the actual result once for text-consuming clients. Rows retain order
 * and all fields. The MCP structuredContent object remains untouched.
 */
export function compactToolText(toolName: string, payload: unknown): string {
  const result = wrappedTools.has(toolName) ? (payload as { result: unknown }).result : payload;
  if (toolName === 'grep_search') {
    const { matches, ...metadata } = result as GrepSearchResult;
    return JSON.stringify({
      ...metadata,
      columns: matchColumns,
      matches: matches.map(match => matchColumns.map(key => match[key])),
    });
  }
  if (toolName === 'list_dir') {
    const { entries, ...metadata } = result as ListDirResult;
    return JSON.stringify({
      ...metadata,
      columns: directoryColumns,
      entries: entries.map(entry => directoryColumns.map(key => entry[key])),
    });
  }
  return JSON.stringify(result);
}

/** Invert compactToolText to the JSON-visible result (excluding runtime telemetry). */
export function decodeCompactToolText(toolName: string, text: string): unknown {
  const parsed = JSON.parse(text);
  if (toolName !== 'grep_search' && toolName !== 'list_dir') return parsed;
  const field = toolName === 'grep_search' ? 'matches' : 'entries';
  const expected = toolName === 'grep_search' ? matchColumns : directoryColumns;
  const { columns, [field]: rows, ...metadata } = parsed;
  if (JSON.stringify(columns) !== JSON.stringify(expected) || !Array.isArray(rows)) {
    throw new TypeError('Invalid compact tool result columns or rows');
  }
  const records = rows.map((row: unknown) => {
    if (!Array.isArray(row) || row.length !== expected.length) {
      throw new TypeError('Invalid compact tool result row');
    }
    return Object.fromEntries(expected.map((key, index) => [key, row[index]]));
  });
  return { ...metadata, [field]: records };
}
