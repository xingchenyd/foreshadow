'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const { isUtf8 } = require('node:buffer');
const { setImmediate: yieldToUI } = require('node:timers/promises');

const MAX_FILE = 256 * 1024, MAX_BYTES = 12 * 1024 * 1024;
const MAX_ENTRIES = 16000, MAX_FILES = 1500, MAX_CHANGES = 128;
const OMIT_DIR = /^(?:\.git|\.svn|\.hg|node_modules|vendor|dist(?:-test)?|build|coverage|target|out|__pycache__|venv|\.venv|\.next|\.cache|\.idea|\.ssh|\.aws|\.azure|\.gnupg|\.config|\.kube|\.docker|\.codex|\.npm|\.terraform|\.gradle|\.m2|\.vault)$/i;
const PRIVATE = /(?:^|[._-])(?:env|credentials?|secrets?|passwords?|passwd|tokens?|auth|private[-_]?key|service[-_]?account|keystore|keychain|id_rsa|id_ed25519|npmrc|pypirc|netrc|htpasswd|pem|p12|pfx|pkcs12|key|jks|kdbx|sqlite|db)(?:$|[._-])/i;
const SENSITIVE = /-----BEGIN [^-]*PRIVATE KEY-----|(?:^|[\s"'])((?:api[_-]?key|access[_-]?token|password|secret|authorization|client[_-]?secret|private[_-]?key)["']?\s*[:=]\s*\S+|(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]{12,})/im;
const WIN = process.platform === 'win32';
const key = name => WIN ? name.toLowerCase() : name;
const identity = stat => [stat.dev, stat.ino, stat.birthtimeNs].join('/');
const signature = stat => [identity(stat), stat.size, stat.mode, stat.mtimeNs, stat.nlink].join('/');
const statOptions = { bigint: true };
const fileFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
const regular = stat => stat.isFile() && stat.nlink === 1n && stat.size <= BigInt(MAX_FILE);
const safeName = part => part && part !== '.' && part !== '..' && !/[\\/:*\x00-\x1f\uFFFD]/.test(part)
  && !/[ .]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part);

function child(root, rel) {
  if (!rel.split('/').every(safeName)) throw new Error('无效的项目路径。');
  const target = path.resolve(root, rel);
  if (path.relative(root, target).split(path.sep).join('/') !== rel) throw new Error('项目路径发生变化。');
  return target;
}

async function gitInventory(root, signal) {
  let dir = root;
  for (;;) {
    try { await fsp.lstat(path.join(dir, '.git')); break; }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  const candidates = (process.env.PATH || '').split(path.delimiter);
  if (WIN && process.env.ProgramFiles) candidates.push(path.join(process.env.ProgramFiles, 'Git', 'cmd'));
  const git = candidates.filter(p => path.isAbsolute(p)).map(p => path.join(p, WIN ? 'git.exe' : 'git'))
    .find(p => fs.statSync(p, { throwIfNoEntry: false })?.isFile());
  if (!git) throw new Error('Git 不可用。');
  const env = {};
  for (const k of ['PATH','SystemRoot','HOME','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP','XDG_CONFIG_HOME']) {
    if (process.env[k]) env[k] = process.env[k];
  }
  const { stdout } = await promisify(execFile)(git, [
    '--no-optional-locks', '--no-pager', '-c', 'core.fsmonitor=false', '-C', root,
    'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.',
  ], { env, signal, windowsHide: true, timeout: 6000, maxBuffer: 2 * 1024 * 1024, encoding: 'buffer' });
  if (!isUtf8(stdout)) throw new Error('Git 路径编码不支持。');
  const files = new Set(), dirs = new Set();
  for (const rel of stdout.toString().split('\0')) {
    if (!rel) continue;
    files.add(key(rel));
    for (let p = rel.indexOf('/'); p > 0; p = rel.indexOf('/', p + 1)) dirs.add(key(rel.slice(0, p)));
    if (files.size > 50000) throw new Error('Git 清单过大。');
  }
  return { files, dirs };
}

// A missed candidate is not evidence of absence. Only a fully enumerated directory
// can prove a path was absent, even if Git ignores, size or scan budgets change.
function absent(snapshot, rel) {
  let parent = '';
  for (const part of rel.split('/')) {
    const entry = parent ? parent + '/' + part : part;
    if (!snapshot.names.has(key(entry))) return snapshot.complete.has(key(parent));
    parent = entry;
  }
  return false;
}

async function readText(target, stat) {
  const fd = await fsp.open(target, fileFlags);
  try {
    const buf = Buffer.alloc(Number(stat.size));
    if (signature(await fd.stat(statOptions)) !== signature(stat)) return;
    for (let pos = 0; pos < buf.length;) {
      const { bytesRead } = await fd.read(buf, pos, buf.length - pos, pos);
      if (!bytesRead) return;
      pos += bytesRead;
    }
    const check = await fd.stat(statOptions);
    if (signature(check) !== signature(stat) || stat.ctimeNs !== check.ctimeNs ||
        !isUtf8(buf) || buf.includes(0) || SENSITIVE.test(buf.toString())) return;
    return { buf, sig: signature(stat), ctime: stat.ctimeNs, identity: identity(stat), mode: Number(stat.mode & 0o777n) };
  } finally { await fd.close(); }
}

async function scan(root, rootId, signal) {
  signal?.throwIfAborted();
  const git = await gitInventory(root, signal);
  const data = {
    git: Boolean(git), names: new Set(), complete: new Set(), dirs: new Map(), files: new Map(),
    ids: new Set(), skipped: 0, limited: false,
  };
  const queue = [''];
  let bytes = 0, checked = 0, visited = 0;
  // Allow bounded parallel I/O, but assign the existing byte budget in
  // enumeration order. A later small file must never race past an earlier
  // large file, even if its metadata or contents are available sooner.
  const pending = [];
  async function flush() {
    if (!pending.length) return;
    signal?.throwIfAborted();
    const batch = pending.splice(0);
    const metadata = await Promise.all(batch.map(async file => {
      try {
        const target = child(root, file);
        const item = await fsp.lstat(target, statOptions);
        if (regular(item) && !path.relative(target, await fsp.realpath(target))) return { target, item };
      } catch { /* Uncertain entries are skipped, never counted as absent. */ }
    }));
    signal?.throwIfAborted();
    const records = await Promise.all(metadata.map(entry => {
      if (!entry) return null;
      const size = Number(entry.item.size);
      if (bytes + size > MAX_BYTES) { data.limited = true; return false; }
      bytes += size;
      return readText(entry.target, entry.item).catch(() => null);
    }));
    for (const [i,record] of records.entries()) {
      if (record) {
        data.files.set(batch[i], record);
        data.ids.add(record.identity);
      } else if (record !== false) data.skipped++;
    }
  }
  walk: for (let i=0; i<queue.length; i++) {
    signal?.throwIfAborted();
    const rel = queue[i];
    const dir = rel ? child(root, rel) : root;
    let handle;
    try {
      const stat = await fsp.lstat(dir, statOptions);
      if (!stat.isDirectory() || stat.isSymbolicLink() || (!rel && identity(stat) !== rootId)
          || path.relative(dir, await fsp.realpath(dir))) throw new Error('目录已改变。');
      data.dirs.set(rel, identity(stat));
      handle = await fsp.opendir(dir);
      for await (const entry of handle) {
        if (++visited > MAX_ENTRIES) { data.limited = true; break walk; }
        const file = rel ? rel + '/' + entry.name : entry.name;
        data.names.add(key(file));
        if (!safeName(entry.name) || PRIVATE.test(entry.name) || entry.isSymbolicLink()) { data.skipped++; continue; }
        if (entry.isDirectory()) {
          if (OMIT_DIR.test(entry.name) || entry.name.startsWith('.foreshadow-') ||
              file.split('/').length > 20 || (git && !git.dirs.has(key(file)))) data.skipped++;
          else queue.push(file);
          continue;
        }
        if (!entry.isFile() || (git && !git.files.has(key(file)))) { data.skipped++; continue; }
        if (++checked > MAX_FILES) { data.limited = true; continue; }
        pending.push(file);
        if (pending.length === 8) await flush();
      }
      data.complete.add(key(rel));
    } catch (err) {
      if (!rel || signal?.aborted) throw err;
      data.skipped++;
    }
  }
  await flush();
  signal?.throwIfAborted();
  return data;
}

const split = buf => buf?.toString().match(/[^\n]*\n|[^\n]+$/g) ?? [];

// Strip the common prefix and suffix before a bounded LCS. For a very large
// change the differing span is represented as a replacement, never as a sample.
function diff(rel, oldFile, newFile, remaining) {
  const a = split(oldFile?.buf), b = split(newFile?.buf);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA-1] === b[endB-1]) { endA--; endB--; }
  const m = endA - start, n = endB - start;
  const width = n + 1;
  const table = m && n && (m+1) * width <= 500000 ? new Uint32Array((m+1)*width) : null;
  if (table) {
    for (let i = m-1; i >= 0; i--) for (let j = n-1; j >= 0; j--) {
      const cell = i * width + j;
      table[cell] = a[start+i] === b[start+j] ? table[cell+width+1]+1 : Math.max(table[cell+width], table[cell+1]);
    }
  }
  const shared = table?.[0] || 0;
  const result = { added: n-shared, removed: m-shared, diff: '' };
  if (remaining <= 0) return result;
  const cap = Math.min(remaining, 32000);
  const context = Math.min(3, start), tail = Math.min(3, a.length-endA);
  let text = '--- ' + (oldFile ? 'a/' + rel : '/dev/null') + '\n+++ ' + (newFile ? 'b/' + rel : '/dev/null') + '\n';
  const oldCount = context + m + tail, newCount = context + n + tail;
  const first = start - context + 1;
  if (oldCount || newCount) {
    text += '@@ -' + (oldCount ? first : 0) + ',' + oldCount + ' +' + (newCount ? first : 0) + ',' + newCount + ' @@\n';
  }
  const line = (mark, value) => {
    if (text.length >= cap) return;
    text += mark + value + (value.endsWith('\n') ? '' : '\n\\ No newline at end of file\n');
  };
  for (let i = start-context; i < start; i++) line(' ', a[i]);
  let i = 0, j = 0;
  while ((i < m || j < n) && text.length < cap) {
    const cell = i * width + j;
    if (table && i < m && j < n && a[start+i] === b[start+j]) {
      line(' ', a[start+i++]); j++;
    } else if (i < m && (!table || j === n || table[cell+width] >= table[cell+1])) line('-', a[start+i++]);
    else line('+', b[start+j++]);
  }
  for (let k = 0; k < tail; k++) line(' ', a[endA+k]);
  result.diff = text.length < cap ? text : (text.slice(0, Math.max(0,cap-24)) + '\n… 差异预览已截断 …').slice(0,cap);
  return result;
}

function verifyParents(root, rel, dirs) {
  const parts = rel.split('/');
  parts.pop();
  let prefix = '';
  for (let i = 0; i <= parts.length; i++) {
    const dir = prefix ? child(root, prefix) : root;
    const stat = fs.lstatSync(dir, statOptions);
    if (!stat.isDirectory() || stat.isSymbolicLink() || identity(stat) !== dirs.get(prefix) ||
        path.relative(dir, fs.realpathSync.native(dir))) throw new Error('项目或父目录已改变。');
    prefix = prefix ? prefix + '/' + parts[i] : parts[i];
  }
}

function matches(target, expected, moved = false) {
  const stat = fs.lstatSync(target, { ...statOptions, throwIfNoEntry: false });
  if (!expected) return !stat;
  const ok = item => item && regular(item) && signature(item) === expected.sig &&
    (moved || item.ctimeNs === expected.ctime);
  if (!ok(stat)) return false;
  const fd = fs.openSync(target, fileFlags);
  try {
    if (!ok(fs.fstatSync(fd, statOptions))) return false;
    const buf = Buffer.alloc(expected.buf.length);
    for (let pos = 0; pos < buf.length;) {
      const n = fs.readSync(fd, buf, pos, buf.length - pos, pos);
      if (!n) return false;
      pos += n;
    }
    return buf.equals(expected.buf) && ok(fs.fstatSync(fd, statOptions));
  } finally { fs.closeSync(fd); }
}

const CHANGED = '文件在任务结束后已被编辑、替换或移除。为保护后续改动，已停止撤销。';
const DIRECTORY = '项目或父目录已移动、被替换或包含链接，无法安全撤销。';

// Single-file critical section. On Linux anchor operations to an already checked
// directory descriptor. Never replace an existing path with rename or copy.
// Instead capture the old entry in a private sibling directory, revalidate it,
// and install original bytes with a no-replace hard link.
function restore(root, entry, dirs) {
  const { path: rel, before, after } = entry;
  const intended = child(root, rel);
  const parent = path.dirname(intended);
  let dirFd, stage, stageId, previous, staged, captured = false, ready = false;
  let target = intended;
  function checkStage() {
    verifyParents(root, rel, dirs);
    const item = fs.lstatSync(stage, statOptions);
    if (!item.isDirectory() || item.isSymbolicLink() || identity(item) !== stageId) throw new Error(DIRECTORY);
  }
  try {
    try {
      verifyParents(root, rel, dirs);
      if (process.platform === 'linux') {
        dirFd = fs.openSync(parent, fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
        const relDir = path.posix.dirname(rel);
        if (identity(fs.fstatSync(dirFd, statOptions)) !== dirs.get(relDir === '.' ? '' : relDir)) return DIRECTORY;
        target = path.join('/proc/self/fd', String(dirFd), path.basename(rel));
      }
    } catch { return DIRECTORY; }
    if (!matches(target, after)) return after ? CHANGED : '原路径已出现新文件，未覆盖。';
    stage = fs.mkdtempSync(path.join(path.dirname(target), '.foreshadow-review-'));
    stageId = identity(fs.lstatSync(stage, statOptions));
    checkStage();
    previous = path.join(stage, 'current');
    staged = path.join(stage, 'prior');
    if (before) {
      const fd = fs.openSync(staged, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, before.buf);
        if (!WIN) fs.fchmodSync(fd, before.mode);
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      // Verify that exclusive installation is supported before moving anything.
      checkStage();
      const probe = path.join(stage, 'probe');
      fs.linkSync(staged, probe);
      fs.unlinkSync(probe);
    }
    checkStage();
    if (!matches(target, after)) return CHANGED;
    if (after) {
      fs.renameSync(target, previous);
      captured = true;
      if (!matches(previous, after, true)) throw new Error(CHANGED);
    }
    checkStage();
    if (before) fs.linkSync(staged, target);
    ready = true;
    if (captured) {
      checkStage();
      if (!matches(previous, after, true)) throw new Error(CHANGED);
      fs.unlinkSync(previous);
      captured = false;
    }
    return '';
  } catch {
    if (captured) {
      try {
        // A concurrent edit always wins. Preserve both copies if the path is occupied.
        checkStage();
        if (ready || !fs.lstatSync(previous).isFile()) throw new Error();
        fs.linkSync(previous, target);
        fs.unlinkSync(previous);
      } catch {
        return '撤销时发生冲突。请检查原路径及同目录的 ' + path.basename(stage) + '/current，未覆盖新文件。';
      }
    }
    return '文件状态发生变化、正在占用或文件系统不支持安全恢复，已停止撤销。';
  } finally {
    if (staged) { try { checkStage(); fs.unlinkSync(staged); } catch { /* Missing or locked. */ } }
    if (stage) { try { checkStage(); fs.rmdirSync(stage); } catch { /* Never recursively remove retained content. */ } }
    if (dirFd !== undefined) fs.closeSync(dirFd);
  }
}

async function beginReview(cwd, saved = null, signal) {
  signal?.throwIfAborted();
  const root = path.resolve(cwd);
  const info = await fsp.lstat(root, statOptions);
  if (!info.isDirectory() || info.isSymbolicLink() || path.relative(root, await fsp.realpath(root))) {
    throw new Error('文件审查需要实际项目目录。');
  }
  const rootId = identity(info);
  if (saved && (saved.root !== root || saved.rootId !== rootId || saved.version !== 1)) {
    throw new Error('项目目录已被移动或替换，不能加载此检查点。');
  }
  // Stop initial work promptly. Once a write could have started we must
  // still compare on cancellation so partially written files can be reviewed.
  let before = saved ? null : await scan(root, rootId, signal);
  let dirs, finishing, note = '正在比较本轮工作区文件。';
  const entries = saved?.entries || new Map();
  if (saved) {
    dirs = saved.dirs;
    note = saved.note;
    finishing = Promise.resolve();
    for (const entry of entries.values()) {
      child(root,entry.path);
      if (entry.status !== 'pending' || !entry.canUndo) continue;
      try {
        verifyParents(root,entry.path,dirs);
        if (!matches(child(root,entry.path),entry.after)) throw new Error(CHANGED);
      } catch {
        entry.canUndo = false;
        entry.reason = CHANGED;
      }
    }
  }
  const state = () => ({
    files: [...entries.values()].map(({ before, after, ...view }) => ({ ...view })),
    note,
  });

  async function compare() {
    const after = await scan(root, rootId);
    if (before.git !== after.git) throw new Error('项目的 Git 状态发生变化，未启用撤销。');
    dirs = after.dirs;
    let budget = 512000, omitted = 0;
    const changes = new Set([...before.files.keys(), ...after.files.keys()]);
    for (const rel of [...changes].sort()) {
      const old = before.files.get(rel), current = after.files.get(rel);
      if (old && current && old.buf.equals(current.buf)) continue;
      if ((!old && !absent(before, rel)) || (!current && !absent(after, rel)) ||
          entries.size >= MAX_CHANGES) { omitted++; continue; }
      let reason;
      const dir = path.posix.dirname(rel);
      const folder = dir === '.' ? '' : dir;
      if (!dirs.has(folder) || (before.dirs.has(folder) && dirs.get(folder) !== before.dirs.get(folder))) {
        reason = DIRECTORY;
      } else if (!old && before.ids.has(current.identity)) {
        reason = '检测到已有文件被移动，请手动检查路径。';
      }
      const preview = diff(rel, old, current, budget);
      budget -= preview.diff.length;
      const id = randomUUID();
      entries.set(id, {
        id, path: rel, kind: old ? (current ? 'modified' : 'deleted') : 'added',
        status: 'pending', ...preview, canUndo: !reason, ...(reason ? { reason } : {}),
        before: old, after: current,
      });
      if (entries.size % 8 === 0) await yieldToUI();
    }
    note = (after.git ? 'Git 跟踪文件与未忽略的新文件' : '本地项目') +
      '，本轮前后分别读取 ' + before.files.size + ' 和 ' + after.files.size +
      ' 个 UTF-8 文本文件。仅比较内容，单文件 ≤ 256 KiB。跳过依赖、疑似凭据、链接、二进制等 ' +
      (before.skipped + after.skipped) + ' 项次。' +
      (before.limited || after.limited ? '已达到扫描上限（1,500 个候选、12 MiB 或 16,000 个条目），覆盖不完整。' : '') +
      (omitted ? '有 ' + omitted + ' 项因基线不明或数量上限未展示。' : '') +
      (budget <= 0 ? '部分差异省略。' : '') +
      '可能包含其他程序同期的编辑。需要跨轮审查时，请先保存检查点。';
    before = null;
    return state();
  }

  return {
    state,
    // Only the main process can access backups. The renderer gets state() instead.
    checkpoint() {
      if (!finishing || before || !dirs) throw new Error('本轮尚未完成。');
      return {version:1,root,rootId,entries,dirs,note};
    },
    finish() {
      if (!finishing) finishing = compare();
      return finishing.then(state);
    },
    async resolve(id, action) {
      if (!finishing) throw new Error('任务尚未完成。');
      await finishing;
      const entry = entries.get(id);
      if (!entry || entry.status !== 'pending' || !['keep', 'undo'].includes(action)) {
        throw new Error('本轮文件记录无效或已处理。');
      }
      if (action === 'undo') {
        if (!entry.canUndo) return state();
        const reason = restore(root, entry, dirs);
        if (reason) {
          entry.canUndo = false;
          entry.reason = reason;
          return state();
        }
      }
      entry.status = action === 'keep' ? 'kept' : 'undone';
      entry.canUndo = false;
      entry.before = entry.after = undefined;
      return state();
    },
  };
}

module.exports = { beginReview, guardedFiles: { MAX_FILE, OMIT_DIR, PRIVATE, SENSITIVE, safeName, identity, regular, readText, restore, verifyParents } };
