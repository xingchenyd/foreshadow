import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { it, type TestContext } from 'node:test';
import { createDirectMcp, initialPaths, type DirectStats } from '../src/index.js';
import { parseTaskHints } from '../src/mcp/task-hints.js';

it('derives bounded source-only hints without copying user text', () => {
  const tag = 'precise private wording';
  const data = initialPaths(tag+' see @src/orders.ts#L20, also "lib/pay.js:20".');
  assert.deepEqual(data,[{path:'src/orders.ts',source:'path'},{path:'lib/pay.js',source:'path'}]);
  assert(!JSON.stringify(data).includes(tag));
  assert.deepEqual(initialPaths('https://github.com/owner/project/blob/main/core/x.rs#L7'),[{path:'core/x.rs',source:'path'}]);
  assert.deepEqual(initialPaths('from alpha.beta import c'),[]);
  assert.deepEqual(initialPaths('排查@src/orders.ts问题，以及“lib/pay.js”'),data);
  assert.deepEqual(initialPaths('orders.forms.LineItem'),[]);
  assert.deepEqual(initialPaths('orders.forms.LineItem and users.forms.User'),[]);
  assert.deepEqual(initialPaths('https://hosts.orders.forms/A and x@staff.forms.User'),[]);
  assert.equal(initialPaths('from alpha.beta.gamma import Example')[0].source,'module');
  assert.deepEqual(initialPaths('from alpha.beta.gamma import C\nfrom pkg.alpha.delta import F'),[]);
  assert.deepEqual(initialPaths('C:\\private\\x.py /temp/user/x.py ../a.ts ./x/.hidden/y.ts node_modules/foo/bar.ts data/secrets.py'),[]);
  assert.equal(initialPaths(Array(30).fill(0).map((_,i)=>'src/f'+i+'.js').join(' ')).length,4);
  assert.deepEqual(parseTaskHints('[]'),[]);
  assert.deepEqual(parseTaskHints('unparseable'),[]);
  assert.deepEqual(parseTaskHints(JSON.stringify([{path:'../a.js',source:'path'},{path:'a.ts',source:'bad'},{},null])),[]);
});

it('prioritizes explicit references, then innermost Python frames, and rejects ambiguous cues', () => {
  const traceback = [
    'File "/env/site-packages/wrappers/io.py", line 18',
    'File "/env/site-packages/storage/query.py", line 11',
    'File "/env/site-packages/storage/sql.py", line 44',
  ].join('\n');
  assert.deepEqual(initialPaths(traceback).map(h => h.path), ['storage/sql.py','storage/query.py','wrappers/io.py']);
  assert.equal(initialPaths(traceback + '\n@src/store/data.py')[0].path, 'src/store/data.py');
  assert.equal(initialPaths('File "env/lib/python3/site-packages/store/items.py", line 26')[0].path, 'store/items.py');
  for (const text of ['\x60app.shop.forms\x60','[app.shop.forms]','app.shop.forms.LineItem']) {
    assert.deepEqual(initialPaths(text)[0], {path:'app/shop/forms.py', source:'module'});
  }
  for (const text of ['[docs.example.org]', '[repo.tools.secrets]', 'app.shop.forms.A and a.b.c.D',
    'xxx https://docs.example.com/a.py', '[foo.bar.txt]', '[foo.bar.js]','[foo.bar.private]']) {
    assert.deepEqual(initialPaths(text), [], text);
  }
});

async function setup(t:TestContext) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hint-session-'));
  const workspaceRoot=await fs.realpath(dir);
  await fs.mkdir(path.join(workspaceRoot,'lib'));
  await fs.writeFile(path.join(workspaceRoot,'lib','sum.ts'),'const n=42\nprivate line');
  t.after(()=>fs.rm(workspaceRoot,{recursive:true,force:true,maxRetries:3}));
  return workspaceRoot;
}
it('prepares a path before the first action, respects original line ranges and credits it only once',async t=>{
  const workspaceRoot=await setup(t);
  const events:DirectStats[]=[];
  const peer=createDirectMcp({workspaceRoot,prefetch:'adaptive',taskPaths:initialPaths('look at @lib/sum.ts'),onStats:e=>events.push(e)});
  t.after(()=>peer.close());
  await peer.waitForPrefetch();
  assert.equal(events[0].prediction?.reasons[0],'task-path');
  assert.doesNotMatch(JSON.stringify(events),/sum\.ts|private line/);
  const request={jsonrpc:'2.0' as const,id:1,method:'tools/call',params:{name:'read_file',arguments:{path:'lib/sum.ts',endLine:1}}};
  const first=(await peer.server.handleJsonRpc(request))?.result as any;
  assert.match(first.content[0].text,/42/);
  assert.doesNotMatch(first.content[0].text,/private line/);
  assert.equal(first.structuredContent.prediction?.reasons[0],'task-path');
  const second=(await peer.server.handleJsonRpc({...request,id:2}))?.result as any;
  assert(!second.structuredContent.prediction);
});
it('does not activate from hints in off, balanced or smart mode, nor on invalid inputs',async t=>{
  const workspaceRoot=await setup(t);
  for(const prefetch of ['off','balanced','smart','adaptive'] as const){
    const events:DirectStats[]=[];
    const peer=createDirectMcp({workspaceRoot,prefetch,taskPaths:prefetch==='adaptive'?
      [{path:'../lib/sum.ts',source:'path'}]:initialPaths('@lib/sum.ts'),onStats:e=>events.push(e)});
    await peer.waitForPrefetch();
    await peer.close();
    assert.equal(events.at(-1)?.attempted,0);
  }
});
it('a stale request hint cannot claim a hit or return an out-of-date reply',async t=>{
  const workspaceRoot=await setup(t);
  const peer=createDirectMcp({workspaceRoot,prefetch:'adaptive',taskPaths:initialPaths('lib/sum.ts')});
  t.after(()=>peer.close());
  await peer.waitForPrefetch();
  await fs.writeFile(path.join(workspaceRoot,'lib/sum.ts'),'changed');
  const res=(await peer.server.handleJsonRpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'read_file',arguments:{path:'lib/sum.ts'}}}))?.result as any;
  assert.match(res.content[0].text,/changed/);
  assert(!res.structuredContent.prediction);
});
