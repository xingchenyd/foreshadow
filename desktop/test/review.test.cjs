'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { beginReview } = require('../review.cjs');

function fixture(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'foreshadow-review-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 }));
  const cwd = path.join(base, 'project');
  fs.mkdirSync(cwd);
  const file = name => path.join(cwd, name);
  return { cwd, file, base,
    put(name, bytes) {
      fs.mkdirSync(path.dirname(file(name)), { recursive: true });
      fs.writeFileSync(file(name), bytes);
    },
    read: name => fs.readFileSync(file(name), 'utf8'),
  };
}
const find = (view, name) => view.files.find(item => item.path === name);

test('review compares working bytes, preserves line endings and resolves one file at a time', async t => {
  const { cwd, put, read, file } = fixture(t);
  const original = '\ufeff用户的修改\r\nold\r\nend';
  put('src/中文.ts', original);
  put('gone.md', 'remove\nme');
  put('keep.md', 'first');
  put('unchanged.md', 'never appears in serialized state');
  if (process.platform !== 'win32') fs.chmodSync(file('src/中文.ts'), 0o755);
  const review = await beginReview(cwd);
  await assert.rejects(review.resolve('x', 'undo'));
  put('src/中文.ts', '\ufeff用户的修改\r\nnew\r\nend');
  put('keep.md', 'second');
  put('new/path.txt', 'one\ntwo\n');
  fs.unlinkSync(file('gone.md'));
  const view = await review.finish();
  const row = find(view, 'src/中文.ts');
  assert.equal(view.files.length, 4);
  assert.doesNotMatch(JSON.stringify(view), /never appears|before|Buffer/);
  assert.deepEqual([row.kind, row.status, row.added, row.removed], ['modified', 'pending', 1, 1]);
  assert.match(row.diff, /@@ -1,3 \+1,3 @@[\s\S]*-old\r\n\+new\r\n end\n\\ No newline/);
  assert.equal(find(view, 'gone.md').kind, 'deleted');
  assert.equal(find(view, 'gone.md').removed, 2);
  assert.equal(find(view, 'new/path.txt').kind, 'added');
  assert.equal(find(view, 'new/path.txt').added, 2);
  row.path = '../different';
  row.canUndo = false;
  await assert.rejects(review.resolve('../different', 'undo'));
  await assert.rejects(review.resolve(row.id, 'write'));
  const responses = await Promise.allSettled([review.resolve(row.id, 'undo'), review.resolve(row.id, 'undo')]);
  assert.equal(responses.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(find(review.state(), 'src/中文.ts').status, 'undone');
  assert.equal(read('src/中文.ts'), original);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file('src/中文.ts')).mode & 0o777, 0o755);
  for (const name of ['new/path.txt','gone.md']) {
    assert.equal(find(await review.resolve(find(view, name).id, 'undo'), name).status, 'undone');
  }
  assert.equal(read('gone.md'), 'remove\nme');
  assert.equal(fs.existsSync(file('new/path.txt')), false);
  assert.deepEqual(fs.readdirSync(file('new')), []);
  const kept = find(view, 'keep.md');
  await review.resolve(kept.id, 'keep');
  assert.equal(read('keep.md'), 'second');
  assert.equal(find(await review.finish(), 'keep.md').status, 'kept');
  await assert.rejects(review.resolve(kept.id, 'undo'));
  assert.deepEqual(fs.readdirSync(file('src')), ['中文.ts']);
});

test('Git includes dirty and untracked files, preserves index, ignores files with unknown baselines', async t => {
  const { cwd, put, read } = fixture(t);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  git('init', '-q');
  put('.gitignore', 'hidden/\ncache.txt\n');
  put('source.md', 'index');
  git('add', '--', 'source.md');
  const index = git('ls-files', '--stage');
  put('source.md', 'my own edits');
  put('extra.md', 'unstaged');
  put('cache.txt', 'invisible');
  put('hidden/file.txt', 'ignored');
  const review = await beginReview(cwd);
  put('source.md', 'model');
  put('extra.md', 'changed');
  put('cache.txt', 'junk');
  put('.gitignore', 'cache.txt\n');
  const view = await review.finish();
  assert.match(view.note, /Git/);
  assert.deepEqual(view.files.map(r => r.path), ['.gitignore', 'extra.md', 'source.md']);
  await review.resolve(find(view, 'source.md').id, 'undo');
  assert.equal(read('source.md'), 'my own edits');
  assert.equal(git('ls-files', '--stage'), index);
});

test('post-task changes prevent restore, deletion or replacement and permit keep', async t => {
  const { cwd, put, read, file } = fixture(t);
  put('existing', 'old');
  put('gone', 'before');
  const review = await beginReview(cwd);
  put('existing', 'new');
  put('added', 'new');
  fs.unlinkSync(file('gone'));
  const view = await review.finish();
  assert.equal(view.files.length, 3);
  for (const row of view.files) {
    put(row.path, 'now');
    const failed = find(await review.resolve(row.id, 'undo'), row.path);
    assert.equal(failed.canUndo, false);
    assert.ok(failed.reason);
    assert.equal(failed.status, 'pending');
    assert.equal(read(row.path), 'now');
    await review.resolve(row.id, 'keep');
  }
});

test('parent directory replacement by a link blocks undo and traversal during scan', async t => {
  const { cwd, put, base, file } = fixture(t);
  const outside = path.join(base, 'other');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'file'), 'new');
  const link = name => fs.symlinkSync(outside, file(name), process.platform === 'win32' ? 'junction' : 'dir');
  link('initial');
  put('src/file', 'old');
  const review = await beginReview(cwd);
  put('src/file', 'new');
  fs.writeFileSync(path.join(outside, 'another'), 'external');
  const view = await review.finish();
  assert.deepEqual(view.files.map(r => r.path), ['src/file']);
  fs.renameSync(file('src'), file('moved'));
  link('src');
  const result = await review.resolve(view.files[0].id, 'undo');
  assert.equal(result.files[0].canUndo, false);
  assert.match(result.files[0].reason, /目录/);
  assert.equal(fs.readFileSync(path.join(outside, 'file'), 'utf8'), 'new');
  await assert.rejects(beginReview(file('src')));
});

test('excluded files and uncertain baselines cannot become additions or deletions', async t => {
  const { cwd, put, file } = fixture(t);
  put('binary', Buffer.from([0, 1, 2]));
  put('larger', 'x'.repeat(256 * 1024 + 1));
  put('nowbinary', 'initial');
  put('single', 'initial');
  fs.linkSync(file('single'), file('alias'));
  const review = await beginReview(cwd);
  put('binary', 'now text');
  put('larger', 'small');
  put('nowbinary', Buffer.from([0, 1, 2]));
  put('alias', 'changed');
  for (const name of ['.env.local', 'credentials.json', 'id_rsa', 'key.pem', '.ssh/config', 'node_modules/p/index.js']) put(name, 'skip');
  put('settings.json', '{"api_key": "fixture"}');
  assert.deepEqual((await review.finish()).files, []);
});

test('hitting the byte cap does not turn an existing file into a removable addition', async t => {
  const { cwd, put } = fixture(t);
  const block = Buffer.alloc(256 * 1024);
  for (let i = 0; i < 50; i++) put('sample' + i, block);
  const review = await beginReview(cwd);
  for (let i = 0; i < 50; i++) put('sample' + i, 'text');
  const view = await review.finish();
  assert.match(view.note, /扫描上限/);
  assert.deepEqual(view.files, []);
});

test('large previews are bounded and do not truncate the recovery bytes', async t => {
  const { cwd, put, read } = fixture(t);
  put('many.txt', 'x\n'.repeat(20000));
  const review = await beginReview(cwd);
  put('many.txt', 'y\n'.repeat(20000));
  const [row] = (await review.finish()).files;
  assert.equal(row.removed, 20000);
  assert.equal(row.added, 20000);
  assert.ok(row.diff.length <= 32000);
  assert.match(row.diff, /截断/);
  await review.resolve(row.id, 'undo');
  assert.equal(read('many.txt'), 'x\n'.repeat(20000));
});

test('same bytes at a different file identity do not authorize removing the replacement', async t => {
  const { cwd, file, put, read } = fixture(t);
  const review = await beginReview(cwd);
  put('new.txt', 'after');
  const [row] = (await review.finish()).files;
  fs.renameSync(file('new.txt'), file('backup'));
  put('new.txt', 'after');
  const [failed] = (await review.resolve(row.id, 'undo')).files;
  assert.equal(failed.canUndo, false);
  assert.equal(read('new.txt'), 'after');
  assert.equal(read('backup'), 'after');
});

test('a moved file is never automatically removed, and absent parent directories are not recreated', async t => {
  const { cwd, file, put, read } = fixture(t);
  put('sub/old.txt', 'existing');
  const review = await beginReview(cwd);
  fs.renameSync(file('sub/old.txt'), file('renamed.txt'));
  fs.rmdirSync(file('sub'));
  const view = await review.finish();
  assert.equal(view.files.length, 2);
  for (const row of view.files) {
    assert.equal(row.canUndo, false);
    assert.ok(row.reason);
    await review.resolve(row.id, 'undo');
  }
  assert.equal(read('renamed.txt'), 'existing');
  assert.equal(fs.existsSync(file('sub')), false);
});

test('cancelling preflight stops a scan, cancelling later still reviews all pending batches',async t=>{
  const {cwd,put}=fixture(t);
  for(let i=0;i<23;i++)put('notes/'+i+'.txt','item '+i+'\n');
  const first=new AbortController();
  first.abort();
  await assert.rejects(beginReview(cwd,null,first.signal),{name:'AbortError'});
  const second=new AbortController();
  const pending=beginReview(cwd,null,second.signal);
  setImmediate(()=>second.abort());
  await assert.rejects(pending,{name:'AbortError'});
  const live=new AbortController();
  const active=await beginReview(cwd,null,live.signal);
  for(let i=0;i<23;i++)put('notes/'+i+'.txt','updated '+i+'\n');
  live.abort();
  const result=await active.finish();
  assert.equal(result.files.length,23);
  assert(result.files.every(f=>f.status==='pending'&&f.canUndo));
});
