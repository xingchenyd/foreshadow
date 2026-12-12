import { execFile } from 'node:child_process';
import { isUtf8 } from 'node:buffer';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';

export type CoChanges = Map<string, Map<string, number>>;

async function gitExecutable(root: string): Promise<string | undefined> {
  const windows = process.platform === 'win32';
  const defaults = windows
    ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'cmd')]
    : ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'];
  const folders = [...defaults, ...(process.env.PATH || '').split(path.delimiter)];
  for (const folder of new Set(folders.filter(p => path.isAbsolute(p)).slice(0, 48))) {
    try {
      const exe = await fs.realpath(path.join(folder, windows ? 'git.exe' : 'git'));
      const rel = path.relative(root, exe);
      if ((path.isAbsolute(rel) || rel.startsWith('..' + path.sep)) && (await fs.stat(exe)).isFile()) return exe;
    } catch { /* Try the next installation. */ }
  }
}

/** Opt-in, one local metadata query. No shell, diff, author, message or file contents. */
export async function localCoChanges(root: string): Promise<CoChanges | undefined> {
  try {
    const marker = await fs.lstat(path.join(root, '.git'));
    if (!marker.isDirectory() || marker.isSymbolicLink()) return;
    const git = await gitExecutable(root);
    if (!git) return;
    const { stdout } = await promisify(execFile)(git, [
      '--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false',
      '-C', root, 'log', '-64', '--no-merges', '--name-only', '--format=%x00', '-z',
      '--no-ext-diff', '--no-textconv', '--no-renames', '--no-notes', '--no-show-signature', '--',
    ], {
      encoding: 'buffer', windowsHide: true, timeout: 2000, maxBuffer: 256 * 1024,
      env: {
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1',
      },
    });
    if (!isUtf8(stdout)) return;
    const graph: CoChanges = new Map();
    // --format=%x00 -z separates commits by adjacent NULs, then LF before names.
    for (const chunk of stdout.toString().split(/\0{2,}/)) {
      const files = [...new Set(chunk.replace(/^\r?\n/, '').split('\0').filter(Boolean))];
      if (files.length < 2 || files.length > 12) continue;
      for (const file of files) {
        const peers = graph.get(file) ?? new Map<string, number>();
        graph.set(file, peers);
        for (const peer of files) if (file !== peer) peers.set(peer, (peers.get(peer) ?? 0) + 1);
      }
    }
    return graph;
  } catch {
    // Missing Git, no commits, timeout or oversized output: continue without history.
    return;
  }
}
