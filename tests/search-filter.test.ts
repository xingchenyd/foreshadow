import assert from 'node:assert/strict';
import { promises as disk } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, type TestContext } from 'node:test';
import { SearchFilter } from '../src/containment/search-filter.js';
import { executeGrepPass, type NormalizedGrepOp } from '../src/containment/projections.js';
import { PathGuard, createDirectMcp } from '../src/index.js';

async function setup(t: TestContext) {
  const root = await disk.mkdtemp(join(await disk.realpath(tmpdir()), 'fs-filter-'));
  t.after(() => disk.rm(root, {recursive:true,force:true,maxRetries:3}));
  const guard = new PathGuard(root);
  const index = new SearchFilter();
  const clock = Date.now;
  let offset = 60000;
  t.mock.method(Date, 'now', () => clock() + offset);
  const query = (pattern:string, args:Partial<NormalizedGrepOp>={}):NormalizedGrepOp =>
    ({kind:'grep_search',canonicalDir:'',absDir:root,pattern,isRegex:false,caseSensitive:false,maxResults:100,...args});
  async function check(...queries:NormalizedGrepOp[]) {
    const results = await executeGrepPass(queries, guard, index);
    assert.deepEqual(results, await executeGrepPass(queries,guard));
    return results;
  }
  return {root, guard, index, check, query, realTime:()=>{offset=0;}};
}

it('excludes only definite negatives from all related searches, never supplies a positive match', async t => {
  const {root, index, check, query}=await setup(t);
  const file=join(root,'report.txt');
  await disk.writeFile(file,'Title\r\n\n变化金额说明\nİnput KEYWord 👋\nfooter');
  await check(query('header'));
  const [first,second]=await check(query('absent'),query('金额说明',{contextLines:2}));
  assert.equal(first.matches.length,0);
  assert.equal(second.matches.length,1);
  assert.equal(index.skipped,0);
  await check(query('Entirely different'),query('missing'));
  assert.equal(index.skipped,1);
  await check(query('keyword',{caseSensitive:true}));
  await check(query('KEYWord',{contextLines:2}));
  await check(query('def'));
  await check(query('İnput'));
  await check(query('nothing',{isRegex:true}));
  assert.equal(index.skipped,1);
});

it('rebuilds the scope on edits, replacements, deletion, creation and changes during the timestamp guard', async t=>{
  const {root, index, check, query,realTime}=await setup(t);
  const file=join(root,'app.js');
  await disk.writeFile(file,'abcdef');
  const stamp=(await disk.stat(file)).mtime;
  const task=query('needle');
  await check(task);
  await check(task);
  assert.equal(index.skipped,1);
  await disk.writeFile(file,'needle');
  await disk.utimes(file,stamp,stamp);
  assert.equal((await check(task))[0].totalMatches,1);
  await disk.rename(file,join(root,'moved.js'));
  await disk.writeFile(file,'abcdef');
  assert.equal((await check(task))[0].totalMatches,1);
  await disk.unlink(file);
  await disk.writeFile(file,'needle');
  await disk.utimes(file,stamp,stamp);
  assert.equal((await check(task))[0].totalMatches,2);
  await disk.unlink(join(root,'moved.js'));
  await disk.writeFile(join(root,'extra.js'),'a needle');
  assert.equal((await check(task))[0].totalMatches,2);
  realTime();
  const skipped = index.skipped;
  await check(query('nothing'));
  assert.equal(index.skipped,skipped);
});

it('keeps ordinary reads available on metadata errors and after a changed file size', async t=>{
  const {root, index, check, query}=await setup(t);
  const file=join(root,'app.js');
  await disk.writeFile(file,'short');
  const task=query('longer');
  await check(task);
  await disk.writeFile(file,'this is longer');
  const stat=disk.stat.bind(disk);
  const mock=t.mock.method(disk,'stat',async (...args:Parameters<typeof stat>)=>{
    if(args[0]===file)throw new Error('unavailable');
    return stat(...args);
  });
  assert.equal((await check(task))[0].totalMatches,1);
  assert.equal(index.skipped,0);
  mock.mock.restore();
  await check(query('second'));
  await disk.writeFile(file,'second');
  assert.equal((await check(query('second')))[0].totalMatches,1);
});

it('preserves Unicode, CRLF, repeated lines, exact caps, include globs and real directories',async t=>{
  const {root, check, query}=await setup(t);
  await disk.mkdir(join(root,'src'));
  const text='TestAbCd 你说什么 \r\nζη İK🙂\nlong string (enabled)\n中文混合文本';
  for(let i=0;i<4;i++)await disk.writeFile(join(root,'src','f'+i+'.js'),text.repeat(50+i));
  await disk.writeFile(join(root,'bin.txt'),Buffer.from([0,1,2,3,4,5]));
  await disk.writeFile(join(root,'large.txt'),text.repeat(4000));
  const names=['你说什么','你说什麽','eNaBLed','TEXT','testabcd','string','斯文混合文本','LONG STR','中文混合','TestAbCd','K🙂','(enabled)'];
  for(let i=0;i<names.length;i++){
    const args={contextLines:i%4,maxResults:i+1,caseSensitive:i%3===0,includeGlob:i%2?'src/*.js':undefined};
    await check(query(names[i],args),query('absent'+i,args));
  }
});

it('limits the filter to one adaptive session and keeps skips out of prediction counts',async t=>{
  const {root}=await setup(t);
  await disk.writeFile(join(root,'a.md'),'only notes');
  for(const prefetch of ['adaptive','off','balanced','smart','adaptive'] as const){
    let skipped=0;
    const peer=createDirectMcp({workspaceRoot:root,prefetch,onStats:s=>{
      if(s.event==='summary'){
        assert.equal(s.predictionHits??0,0);
        assert.equal(s.attempted,0);
        skipped=s.skippedFileReads??0;
      }
    }});
    try {
      for(const pattern of ['absent','different']){
        const reply=await peer.server.handleJsonRpc({jsonrpc:'2.0',id:1,method:'tools/call',
          params:{name:'grep_search',arguments:{pattern}}});
        assert(reply?.result&&!reply.error);
      }
    } finally { await peer.close(); }
    assert.equal(skipped,prefetch==='adaptive'?1:0);
  }
});
