'use strict';

// Main-process only. The read-only MCP subprocess never receives write tools.
const fs = require('node:fs');
const path = require('node:path');
const { guardedFiles } = require('./review.cjs');
const { MAX_FILE, OMIT_DIR, PRIVATE, SENSITIVE, safeName, identity, regular, readText, restore, verifyParents } = guardedFiles;
const { clip } = require('./context.cjs');

const definitions = [
  ['write_file', 'Create a new UTF-8 text file in this workspace. Use a relative slash-separated path. Missing parent folders are created. Existing files are never overwritten.', ['path','content']],
  ['edit_file', 'After read_file this turn, replace one exact, non-empty and unique oldText from the excerpt with newText. Preserve line endings. Read again before another edit.', ['path','oldText','newText']],
].map(([name, description, required]) => ({
  type: 'function', function: { name, description, parameters: { type: 'object', required,
    properties: Object.fromEntries(required.map(k => [k, { type: 'string' }])) } },
}));
const names = definitions.map(d => d.function.name);
const statOptions = { bigint: true, throwIfNoEntry: false };
const failed = text => ({ text, failed: true });
const badPath = 'Choose a regular UTF-8 text file inside the workspace. Hidden, private, generated, linked and binary paths are excluded.';
const changed = 'The file changed or has not been read this turn. Call read_file again before editing.';
const textFile = /(?:\.(?:txt|md|mdx|rst|tex|bib|csv|tsv|json|jsonl|jsonc|xml|yaml|yml|toml|ini|html?|css|s[ac]ss|less|svg|[cm]?[jt]sx?|vue|svelte|astro|py|r|sql|rs|go|java|kt|swift|cs|[ch](?:pp|xx)?|rb|php|lua|sh|graphql|prisma|mjs|cjs|log|mmd)|^(?:readme|license|makefile|dockerfile))$/i;

function validPath(rel) {
  if (typeof rel !== 'string' || rel.length > 512 || !rel.isWellFormed()) return false;
  const parts = rel.split('/');
  return parts.length <= 20 && textFile.test(parts.at(-1)) && parts.every(part =>
    safeName(part) && part.length <= 240 && !part.startsWith('.') && !OMIT_DIR.test(part) &&
    !PRIVATE.test(part) && !/[<>"?|~\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(part) &&
    !/^(?:conin\$|conout\$|com[0¹²³]|lpt[0¹²³]) *(?:\.|$)/i.test(part));
}

function checkDir(dir) {
  const info = fs.lstatSync(dir, statOptions);
  if (!info?.isDirectory() || info.isSymbolicLink() || path.relative(dir, fs.realpathSync.native(dir))) {
    throw new Error(badPath);
  }
  return identity(info);
}

class WorkspaceFiles {
  constructor(cwd) {
    this.root = path.resolve(cwd);
    this.rootId = checkDir(this.root);
    this.reads = new Map();
  }

  // Never use recursive mkdir through unexamined ancestors. Revalidate the complete
  // chain immediately before committing, including the original workspace identity.
  directories(rel, create) {
    if (checkDir(this.root) !== this.rootId) throw new Error(badPath);
    const dirs = new Map([['', this.rootId]]);
    let parent = '', dir = this.root;
    for (const part of rel.split('/').slice(0, -1)) {
      parent = parent ? parent + '/' + part : part;
      dir = path.join(this.root, parent);
      if (create && !fs.lstatSync(dir, statOptions)) {
        verifyParents(this.root, parent, dirs);
        fs.mkdirSync(dir, { mode: 0o700 });
      }
      dirs.set(parent, checkDir(dir));
    }
    return dirs;
  }

  // Bind authorization to the exact version and excerpt returned by a foreground
  // read. A speculative cache entry alone cannot authorize a subsequent edit.
  async observe(rel, text) {
    this.reads.delete(rel);
    if (!validPath(rel)) return;
    try {
      const excerpt = JSON.parse(clip(text));
      if (!excerpt.content || !(excerpt.startLine >= 1)) return;
      const dirs = this.directories(rel, false);
      const target = path.join(this.root, rel);
      const st = fs.lstatSync(target, statOptions);
      if (!st || !regular(st) || path.relative(target, fs.realpathSync.native(target))) return;
      const after = await readText(target, st);
      if (!after || !after.buf.toString('utf8').includes(excerpt.content)) return;
      verifyParents(this.root, rel, dirs);
      this.reads.set(rel, { dirs, after, excerpt: excerpt.content });
    } catch { /* A non-editable file can still be inspected via the read-only runtime. */ }
  }

  apply(name, args, signal) {
    const spec = definitions.find(d => d.function.name === name)?.function.parameters;
    if (!spec || !args || Object.keys(args).length !== spec.required.length ||
        !spec.required.every(k => typeof args[k] === 'string' && args[k].isWellFormed() && !args[k].includes('\0'))) {
      return failed('Invalid arguments. Supply exactly the required UTF-8 strings.');
    }
    const rel = args.path;
    if (!validPath(rel)) return failed(badPath);
    const create = name === 'write_file';
    const prior = this.reads.get(rel);
    let content = args.content;
    if (!create) {
      if (!prior) return failed(changed);
      const { oldText, newText } = args;
      const original = prior.after.buf.toString('utf8');
      const pos = original.indexOf(oldText);
      if (!oldText || !prior.excerpt.includes(oldText) || pos < 0 || pos !== original.lastIndexOf(oldText)) {
        return failed('oldText must match exactly once and be in the latest read_file excerpt. Read the relevant lines again.');
      }
      if (oldText === newText) return failed('The replacement makes no change.');
      content = original.slice(0, pos) + newText + original.slice(pos + oldText.length);
    }
    const buf = Buffer.from(content);
    if (buf.length > MAX_FILE || SENSITIVE.test(content)) {
      return failed('Text exceeds 256 KiB or may contain private information.');
    }
    signal.throwIfAborted();
    let reason;
    try {
      const dirs = create ? this.directories(rel, true) : prior.dirs;
      // Reuse the reviewer’s atomic no-replace installer, in the opposite direction.
      // An externally edited file or a competing create wins, even during commit.
      const before = { buf, mode: create ? 0o600 : prior.after.mode };
      reason = restore(this.root, { path: rel, before, after: create ? undefined : prior.after }, dirs);
    } catch {
      return failed(badPath);
    }
    this.reads.delete(rel);
    if (reason) return failed(create ? 'Cannot create this file. If it exists, read it and use edit_file.' : changed);
    return { text: JSON.stringify({ path: rel, status: create ? 'created' : 'edited', byteLength: buf.length }),
      source: create ? 'workspace_created' : 'workspace_edited' };
  }
}

module.exports = { WorkspaceFiles, definitions, names };
