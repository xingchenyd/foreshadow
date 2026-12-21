import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { it, type TestContext } from 'node:test';
import { createDirectMcp, PathGuard, SwanContainmentLattice } from '../src/index.js';
import { decodeCompactToolText } from '../src/mcp/compact.js';
import type { GrepSearchResult } from '../src/types.js';

async function setup(t: TestContext, files: Record<string,string>, options: { searchContext?: boolean } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'foreshadow-search-'));
  t.after(() => fs.rm(root,{recursive:true,force:true,maxRetries:3}));
  for (const [file,text] of Object.entries(files)) {
    await fs.writeFile(path.join(root,file),text);
  }
  const peer = createDirectMcp({workspaceRoot:root,prefetch:'off',...options});
  t.after(() => peer.close());
  const reply = await peer.server.handleJsonRpc({id:0,jsonrpc:'2.0',method:'tools/list'});
  const manifest = reply?.result as {tools:Array<{name:string;inputSchema:{properties:Record<string,unknown>}}>};
  const props = manifest.tools.find(tool => tool.name==='grep_search')!.inputSchema.properties;
  assert.equal(Object.hasOwn(props,'contextLines'), options.searchContext!==false);
  async function request(args: object) {
    const reply = await peer.server.handleJsonRpc({id:1,jsonrpc:'2.0',method:'tools/call',
      params:{name:'grep_search',arguments:args}});
    if (reply?.error) throw new Error(reply.error.message);
    const data = reply?.result as {content:[{text:string}];structuredContent:{result:GrepSearchResult}};
    const actual = data.structuredContent.result;
    assert.deepEqual(decodeCompactToolText('grep_search',data.content[0].text),JSON.parse(JSON.stringify(actual)));
    return actual;
  }
  return { root, request };
}

it('preserves original contiguous lines, CRLF, empty first line, emoji and unterminated final line',async t=>{
  const data='\r\nalpha\r\nabc\nalpha 🙂\r\nomega';
  const {request}=await setup(t,{'sample.txt':data});
  const result=await request({pattern:'alpha',contextLines:1});
  assert.deepEqual(result.context,[{file:'sample.txt',startLine:1,endLine:5,content:data}]);
  assert.equal(result.matches.length,2);
  const raw=await request({pattern:'alpha',contextLines:0});
  assert(!Object.hasOwn(raw,'context'));
  assert.deepEqual(raw.matches,result.matches);
});

it('same-pass requests cannot borrow neighboring lines, matches, paths or scope',async t=>{
  const {request}=await setup(t,{'a.txt':'one\ntarget\nthree\n','b.txt':'more\ntarget\nprivate\n','c.txt':'other'});
  const params={pattern:'target',maxResults:1};
  const [first,plain,second,none]=await Promise.all([
    request({...params,contextLines:1}),request(params),
    request({pattern:'target',contextLines:2,includeGlob:'b.txt'}),
    request({pattern:'does not exist',contextLines:2})]);
  assert(first.isTruncated);
  assert.deepEqual(first.context,[{file:'a.txt',startLine:1,endLine:3,content:'one\ntarget\nthree\n'}]);
  assert(!JSON.stringify(first).includes('private'));
  assert(!Object.hasOwn(plain,'context'));
  assert.deepEqual(second.context,[{file:'b.txt',startLine:1,endLine:3,content:'more\ntarget\nprivate\n'}]);
  assert.deepEqual(none.context,[]);
});

it('the context budget never splits a line, widens a radius, or duplicates a range',async t=>{
  const lines=Array.from({length:220},(_,i)=>i===100?'x'.repeat(3000):'line '+i+' '+(i%10===0?'needle':'target')+'中'.repeat(85));
  const content=lines.join('\n');
  const {request}=await setup(t,{'cost.txt':content});
  for(const contextLines of [1,2,4,7,12]){
    const {context=[],matches}=await request({pattern:'nee.le',contextLines,isRegex:true});
    assert(context.length>0&&context.length<=4);
    assert(context.reduce((n,x)=>n+x.content.length,0)<=3200);
    const used=new Set();
    for(const x of context){
      assert.equal(x.content,lines.slice(x.startLine-1,x.endLine).join('\n')+(x.endLine<lines.length?'\n':''));
      for(let n=x.startLine;n<=x.endLine;n++){
        assert(!used.has(n));used.add(n);
        assert(matches.some(m=>Math.abs(m.lineNumber-n)<=contextLines));
      }
    }
  }
});

it('context cannot be synthesized from a cached bare search or leak into a later narrow request',async t=>{
  const {root}=await setup(t,{'a.txt':'before\ntarget\nafter\n'});
  const lattice=new SwanContainmentLattice(new PathGuard(root));
  const req={kind:'grep_search' as const,pattern:'target'};
  await lattice.resolveGrepSearch(req);
  const result=await lattice.resolveGrepSearch({...req,contextLines:1});
  assert.equal(result.source,'direct_execution');
  assert.equal(result.result.context?.[0].content,'before\ntarget\nafter\n');
  const plain=await lattice.resolveGrepSearch(req);
  assert(!Object.hasOwn(plain.result,'context'));
});

it('checks integer radius and declines context on clients that did not expose it',async t=>{
  const {request}=await setup(t,{'x.py':'x\n'});
  for(const contextLines of [null,'5',-1,1.1,13])await assert.rejects(request({pattern:'x',contextLines}),/contextLines/);
  const legacy=await setup(t,{'a.txt':'x\n'},{searchContext:false});
  await assert.rejects(legacy.request({pattern:'x',contextLines:1}),/contextLines/);
});

it('direct CLI advertises an optional radius and can omit its schema for older clients',()=>{
  const input=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})+'\n';
  for(const args of [[],['--no-search-context']]){
    const result=spawnSync(process.execPath,[path.join(__dirname,'../src/cli.js'),'direct',
      '--workspace',__dirname,'--prefetch','off',...args],{input,encoding:'utf8',timeout:15000});
    assert.equal(result.status,0,result.stderr);
    const tools=JSON.parse(result.stdout).result.tools;
    assert.equal(tools.length,3);
    const schema=tools.find((tool:{name:string})=>tool.name==='grep_search').inputSchema;
    if(args.length)assert(!Object.hasOwn(schema.properties,'contextLines'));
    else {
      assert.equal(schema.properties.contextLines.maximum,12);
      assert(!schema.required?.includes('contextLines'));
    }
  }
});
