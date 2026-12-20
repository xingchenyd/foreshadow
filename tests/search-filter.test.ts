import assert from 'node:assert/strict';
import { promises as disk } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, type TestContext } from 'node:test';
import { SearchFilter } from '../src/containment/search-filter.js';
import { executeGrepPass, type NormalizedGrepOp } from '../src/containment/projections.js';
import { PathGuard, createDirectMcp, SwanContainmentLattice } from '../src/index.js';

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

it('a view can supply a later literal match without widening the requested ranges or skipping a new search',async t=>{
  const {root,guard}=await setup(t);
  const file=join(root,'sample.ts');
  const body='one\r\ntwo\n三\n😀\n';
  await disk.writeFile(file,body);
  const lattice=new SwanContainmentLattice(guard);
  lattice.disableCompletedScanCache();
  lattice.enableExpandedReadWindows();
  const saved=await lattice.resolveReadFile({kind:'read_file',path:'sample.ts',startLine:1,endLine:1});
  assert.equal(saved.result.content,'one\r\n');
  const search=(pattern:string,opts:object={})=>lattice.resolveGrepSearch({
    kind:'grep_search',pattern,path:'sample.ts',...opts
  });
  const [a,b]=await Promise.all([search('三',{contextLines:1}),search('two')]);
  assert.equal(a.result.matches[0].lineNumber,3);
  assert.equal(b.result.matches[0].lineNumber,2);
  assert.equal(lattice.searchReuse().reusedSearchInputs,1);
  assert.equal((await search('two',{includeGlob:'*.py'})).result.matches.length,0);
  assert.equal((await search('三',{isRegex:true})).result.totalMatches,1);
  assert.equal((await search('三',{path:''})).result.totalMatches,1);
  assert.equal(lattice.searchReuse().reusedSearchInputs,1);
  const stamp=(await disk.stat(file)).mtime;
  await disk.rename(file,file+'.original');
  await disk.writeFile(file,body.replace('三','六'));
  await disk.utimes(file,stamp,stamp);
  assert.equal((await search('三')).result.matches.length,0);
  assert.equal((await search('六')).result.matches.length,1);
  assert.equal(lattice.searchReuse().reusedSearchInputs,1);
});

it('only adaptive keeps one matching, explicitly searched source and credits it once, separately from a predicted disk read',async t=>{
  const {root}=await setup(t);
  const body='π 😀\r\nline 2\nline 3';
  for(const file of ['alpha.ts','beta.ts'])await disk.writeFile(join(root,file),body);
  for(const prefetch of ['adaptive','off'] as const){
    const peer=createDirectMcp({workspaceRoot:root,prefetch,onStats:s=>{
      if(s.event!=='summary')return;
      assert.equal(s.predictionHits??0,0);
      assert.equal(s.attempted,0);
      assert.equal(s.retainedSearchSources??0,prefetch==='adaptive'?2:0);
      assert.equal(s.retainedSearchBytes??0,prefetch==='adaptive'?Buffer.byteLength(body)*2:0);
      assert.equal(s.reusedFileViews??0,prefetch==='adaptive'?1:0);
    }});
    const invoke=async(name:string,args:object)=>{
      const reply=await peer.server.handleJsonRpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
      assert(reply?.result&&!reply.error);
      return (reply.result as {structuredContent:{source:string;result:{content:string};prediction?:unknown}}).structuredContent;
    };
    try{
      for(const file of ['alpha.ts','beta.ts']){
        await invoke('grep_search',{pattern:'line 2',path:file});
        await peer.waitForPrefetch();
      }
      const first=await invoke('read_file',{path:'alpha.ts'});
      const next=await invoke('read_file',{path:'beta.ts',startLine:1,endLine:2});
      const final=await invoke('read_file',{path:'beta.ts'});
      assert.equal(first.source,'direct_execution');
      assert.equal(next.source,prefetch==='adaptive'?'swan_completed_hit':'direct_execution');
      assert.equal(next.prediction,undefined);
      assert.equal(final.prediction,undefined);
      assert.equal(next.result.content,'π 😀\r\nline 2\n');
      assert.equal(final.result.content,body);
    }finally{await peer.close();}
  }
});

it('a search receipt rejects invalid text, misses, racy updates and changed bytes before a view',async t=>{
  const {root,guard,realTime}=await setup(t);
  const lattice=new SwanContainmentLattice(guard);
  lattice.disableCompletedScanCache();
  lattice.enableExpandedReadWindows();
  lattice.enableSearchReuse(()=>true);
  const file=join(root,'code.py');
  const find=(pattern='needle')=>lattice.resolveGrepSearch({kind:'grep_search',path:'code.py',pattern});
  for(const bytes of [Buffer.from('nothing'),Buffer.from('\0needle'),Buffer.from('needle�'),Buffer.concat([Buffer.from('needle'),Buffer.from([255])]),
    Buffer.from('needle\n'+'x'.repeat(524288)),Buffer.from('needle\n'+'\n'.repeat(16384))]){
    await disk.writeFile(file,bytes);
    await find();
    assert(!lattice.keptFromSearch('code.py'));
  }
  await disk.writeFile(file,'needle here');
  await find();
  assert(lattice.keptFromSearch('code.py'));
  const stamp=(await disk.stat(file)).mtime;
  await disk.writeFile(file,'change here');
  await disk.utimes(file,stamp,stamp);
  const read=await lattice.resolveReadFile({kind:'read_file',path:'code.py'});
  assert.equal(read.result.content,'change here');
  assert.equal(read.source,'direct_execution');
  assert.equal(lattice.searchReuse().reusedFileViews,0);
  realTime();
  await disk.writeFile(file,'needle here');
  await find();
  assert(!lattice.keptFromSearch('code.py'));
});

it('indexed search agrees with a fresh scan on sparse and dense matches, caps, unusual folds and context',async t=>{
  const {root,guard,query}=await setup(t);
  const file=join(root,'indexed.py');
  const rows=['Hi','first Hi Hi','',...Array.from({length:3010},(_,i)=>i%53===0?'find hi':'line'),'HI'];
  for(const extra of ['', ' İ I ı 😁', '\rhiΣΣ', '中文 Hi😁\n']){
    const text=rows.map((s,i)=>i%4===1?s+'\r':s).join('\n')+extra;
    await disk.writeFile(file,text);
    const lattice=new SwanContainmentLattice(guard);
    lattice.disableCompletedScanCache();
    lattice.enableExpandedReadWindows();
    await lattice.resolveReadFile({kind:'read_file',path:'indexed.py',startLine:2,endLine:4});
    for(const [i,pattern] of ['Hi','hi','HI','Hi Hi','first','line','hi\n','ΣΣ','find','😄','😁','中文','\r','\n',''].entries()){
      const opts={caseSensitive:i%3===0,contextLines:i%3,maxResults:i%2===0?5:3100};
      const [fresh]=await executeGrepPass([query(pattern,{...opts,absDir:file,canonicalDir:'indexed.py'})],guard);
      const r=await lattice.resolveGrepSearch({kind:'grep_search',path:'indexed.py',pattern,...opts});
      assert.deepEqual(r.result,fresh);
    }
    assert.equal(lattice.searchReuse().reusedSearchInputs,15);
  }
});
