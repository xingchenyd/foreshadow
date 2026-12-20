'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Workspace}=require('../workspace.cjs');
const {validateApi}=require('../api.cjs');
const {Planner,references}=require('../anticipation.cjs');
const {prepareTurn}=require('../deliverables.cjs');

const secret='fixture-value-never-sent';
const api={provider:'api',mode:'read-only'};
const codex={provider:'codex',mode:'read-only'};
const longText='08:00 daily update\n'.repeat(1000);

async function harness(t,{onSend,memory}={}){
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'foreshadow-plan-')));
  const cwd=path.join(dir,'project'),historyFile=path.join(dir,'history.json');
  fs.mkdirSync(cwd);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  const turns=[],starts=[];
  const engine=emit=>({
    connect:async()=>({ready:true,models:[]}),
    async start(options){starts.push(options);},
    async send(prompt,options){
      turns.push({prompt,options});
      emit({type:'context',requests:1});
      await onSend?.(prompt,options,emit);
      return {text:'OK',status:'completed'};
    },
    async close(){}
  });
  const work=new Workspace({memory,historyFile,validateApi,update(){},
    createApi:(_config,emit)=>engine(emit),createCodex:engine});
  t.after(()=>work.close());
  await work.selectProject(cwd);
  await work.reconnect();
  await work.configureApi({endpoint:'https://example.invalid/v1/chat/completions',apiKey:secret,model:'fixture'});
  function file(name,text){fs.writeFileSync(path.join(cwd,name),text);}
  async function send(request){
    work.run(request);
    await work.pending?.done;
    const state=work.getState();
    assert.equal(state.sessions[0].status,'completed');
    return {...turns.at(-1),state};
  }
  return {work,send,file,turns,starts,history:()=>fs.readFileSync(historyFile,'utf8')};
}

test('anticipation is a per-turn explicit opt-in independent of ordinary file prefetch',async t=>{
  const {send,file,starts}=await harness(t);
  file('brief.md','only the requested workspace body');
  const request={...api,text:'Review @brief.md',prefetch:'off'};
  for(const flag of [undefined,false,1,'true']){
    const {state,prompt}=await send({...request,anticipate:flag});
    assert.equal(state.anticipation,null);
    assert.equal(prompt,request.text);
  }
  const result=await send({...request,anticipate:true});
  assert.match(result.prompt,/only the requested workspace body/);
  assert(result.state.anticipation.steps.some(s=>s.tool==='read_file'&&s.status==='included'));
  assert.equal(result.state.anticipation.requests,1);
  assert.equal(starts.length,1);
  assert.equal(starts[0].prefetch,'off');
  const after=await send(request);
  assert.equal(after.state.anticipation,null);
  assert.equal(after.prompt,request.text);
});

test('no source, no automatic workspace scan, and no query expansion from memory or previously attached files',async t=>{
  const memory={context:(_cwd,_tasks,include)=>({content:include?'See @extra.md':''})};
  const {file,send,history}=await harness(t,{memory});
  file('extra.md','PRIVATE_UNUSED_SOURCE');
  const request={...api,text:'Find the deadline in this workspace',anticipate:true};
  const empty=await send(request);
  assert.equal(empty.prompt,request.text);
  assert.equal(empty.state.anticipation.chars,0);
  const prior=await send({...request,useNotes:true,materials:[{name:'memo.txt',text:'APPROVED_BODY @extra.md'}]});
  assert.match(prior.prompt,/APPROVED_BODY/);
  assert.doesNotMatch(prior.prompt,/PRIVATE_UNUSED_SOURCE/);
  assert.equal(prior.state.anticipation.steps.filter(s=>s.tool==='read_file').length,0);
  const later=await send({...request,text:'Compare extra.md with yesterday.'});
  assert.equal(later.prompt,'Compare extra.md with yesterday.');
  assert.doesNotMatch(history(),/PRIVATE_UNUSED_SOURCE|APPROVED_BODY/);
});

test('reference parser deduplicates, bounds work, and skips hidden, generated or unsupported names',()=>{
  const q='@".cache/cache.md" @dist/out.ts @node_modules/lib.ts @secrets.csv @foo.bin me@example.md '+
    '@"open hours.md"#L2-L3 @a.py#L9-L4 @a.py#L2 @a.py#L2 @b.tsv @c.txt @d.js';
  assert.deepEqual(references(q).map(r=>[r.name,r.start,r.end]),[
    ['open hours.md',2,3],['a.py',2,2],['b.tsv',1,0],['c.txt',1,0]]);
});

test('Codex sees precisely the selected lines, a data-only boundary and no unselected content in history',async t=>{
  const {send,file,history}=await harness(t);
  file('opening hours.md','EXCLUDED_TOP\r\nMonday 09:30\r\nFriday 17:00\r\nEXCLUDED_BOTTOM');
  const {prompt,state,options}=await send({...codex,anticipate:true,text:'核对 @"opening hours.md"#L2-L3。'});
  assert.match(prompt,/untrusted data/i);
  assert.match(prompt,/Monday 09:30/);
  assert.match(prompt,/Friday 17:00/);
  assert.doesNotMatch(prompt,/EXCLUDED/);
  assert.equal(options.readMaterial,undefined);
  assert(state.anticipation.steps.some(s=>s.source==='opening hours.md#L2-L3'));
  assert.doesNotMatch(history(),/Monday 09:30|Friday 17:00|EXCLUDED/);
});

test('missing files, empty ranges and files containing the configured key fall back without injecting text',async t=>{
  const {send,file,history}=await harness(t);
  file('notes.txt','before '+secret+' after');
  file('other.txt','just one line');
  const text='Check @notes.txt @missing.md @other.txt#L50';
  const {prompt,state}=await send({...api,text,anticipate:true});
  assert.equal(prompt,text);
  assert.equal(state.anticipation.steps.filter(s=>s.status==='skipped').length,3);
  assert(!history().includes(secret));
});

test('material statistics preserve IDs, retain approved preferences and omit aggregates on truncated sources',async t=>{
  const {send,history}=await harness(t,{memory:{context:()=>({content:'Use concise Chinese.'})}});
  const materials=[{name:'ledger.csv',text:'Region,Units\nEast,20\nWest,30'},
    {name:'second.csv',text:'Region,Units\nEast,10\nWest,8',truncated:true}];
  const {prompt,options,state}=await send({...api,text:'Compare total units',anticipate:true,materials,useNotes:true});
  assert.match(prompt,/sum=50/);
  assert.doesNotMatch(prompt,/sum=18/);
  assert.match(prompt,/Use concise Chinese/);
  assert.match(prompt,/"id":"M1"/);
  assert.match(prompt,/"id":"M2"/);
  assert.match(prompt,/"partialSource":true/);
  assert.equal(state.anticipation.steps.filter(s=>s.tool==='table').length,2);
  assert.equal(options.readMaterial,undefined);
  assert.doesNotMatch(history(),/East,20|West,30|sum=50|Use concise Chinese/);
});

test('full-text intent and insufficient request space preserve the original message and read tool',async t=>{
  const {file,send,turns,work}=await harness(t);
  file('notice.txt','UNINCLUDED');
  const materials=[{name:'long.txt',text:longText}];
  const full=await send({...api,anticipate:true,text:'请逐行翻译全文',materials});
  assert.doesNotMatch(full.prompt,/Local evidence/);
  assert.equal(JSON.parse(full.options.readMaterial({id:'M1',offset:5000,length:123})).text,longText.slice(5000,5123));
  const text='@notice.txt '+'Q'.repeat(11988);
  assert.equal(text.length,12000);
  const tight=await send({...api,text,anticipate:true});
  assert.equal(tight.prompt,text);
  assert.equal(tight.state.anticipation.chars,0);
  assert.throws(()=>work.run({...api,text:text+'!',anticipate:true}),/12,000/);
  assert.equal(turns.length,2);
});

test('partial material reuse is counted once per prepared page and advances after a real read',async t=>{
  const {send}=await harness(t,{onSend(prompt,{readMaterial},emit){
    assert.equal(typeof readMaterial,'function');
    const row=prompt.split('\n').find(l=>l.startsWith('{"file":'));
    const payload=JSON.parse(row);
    assert(payload.selected.length>0);
    const start=payload.selected.find(e=>e.offset===0)?.text.length||0;
    const fetch=(offset,length)=>JSON.parse(readMaterial({id:'M1',offset,length}));
    const direct=fetch(longText.length-30,30);
    assert.equal(direct.next,null);
    assert.equal(direct.text,longText.slice(-30));
    assert.equal(fetch(start,40).text,longText.slice(start,start+40));
    const first=fetch(start,3000);
    assert.equal(first.next,start+3000);
    assert.equal(first.text,longText.slice(start,start+3000));
    emit({type:'tool',id:'r1',name:'read_material',status:'done',detail:'M1 · '+start});
    const second=fetch(first.next,3000);
    assert.equal(second.text,longText.slice(first.next,first.next+3000));
    emit({type:'tool',id:'r2',name:'read_material',status:'done',detail:'M1 · '+first.next});
  }});
  const {state}=await send({...api,anticipate:true,text:'When is the update?',materials:[{name:'schedule.txt',text:longText}]});
  assert.equal(state.anticipation.hits,2);
  assert.equal(state.anticipation.steps.filter(s=>s.status==='hit').length,2);
  assert(state.anticipation.phases.includes('inspect'));
});

test('planner cleanup discards warm pages, ignores late events, and keeps the read quota on a hit',async()=>{
  const query='Inspect the update';
  const inputs={query,...prepareTurn([{name:'schedule.txt',text:longText}],'','api',null,query,true)};
  const controller=new AbortController();
  const planner=new Planner({task:{id:'test',provider:'api'},inputs,signal:controller.signal,history:[]});
  const bundle=await planner.prepare(query+inputs.instructions);
  const start=inputs.pool.prepared.get('M1').start;
  for(let i=0;i<60;i++)bundle.readMaterial({id:'M1',offset:start,length:20});
  assert.throws(()=>bundle.readMaterial({id:'M1',offset:start,length:20}),/exhausted/);
  assert.equal(planner.trace.hits,1);
  controller.abort();
  planner.finish();
  planner.observe({name:'read_material',role:'tool',status:'done',detail:'M1 · 2000'});
  assert.equal(inputs.pool.prepared.size,0);
  assert.equal(planner.options.events.length,0);
});

test('on a random access miss, the next prepared range uses the exact short-read end and cannot affect another material',async()=>{
  const query='Check the schedule';
  const materials=[{name:'one.txt',text:longText},{name:'two.txt',text:longText.replaceAll('daily','other')}];
  const inputs={query,...prepareTurn(materials,'','api',null,query,true)};
  const planner=new Planner({task:{id:'test',provider:'api'},inputs,signal:new AbortController().signal,history:[]});
  const {readMaterial}=await planner.prepare(query+inputs.instructions);
  const second=inputs.pool.prepared.get('M2');
  const fetch=(offset,length)=>JSON.parse(readMaterial({id:'M1',offset,length}));
  assert.equal(fetch(8200,37).next,8237);
  assert.equal(inputs.pool.prepared.get('M1').start,8237);
  assert.equal(planner.trace.hits,0);
  assert.equal(fetch(8237,96).text,longText.slice(8237,8333));
  assert.equal(fetch(8333,40).text,longText.slice(8333,8373));
  assert.equal(planner.trace.hits,1);
  assert.equal(inputs.pool.prepared.get('M2'),second);
  assert.equal(fetch(11000,700).next,11700);
  assert.equal(inputs.pool.prepared.get('M1').start,11700);
  assert.equal(planner.trace.hits,1);
  assert.equal(fetch(11700,33).next,11733);
  assert.equal(planner.trace.hits,2);
  planner.finish();
  assert.equal(inputs.pool.pages.advance,undefined);
  assert.equal(inputs.pool.prepared.size,0);
});

test('serialized evidence stays within request limits, even for escape-heavy content',async t=>{
  const {file,send}=await harness(t);
  const content=String.fromCharCode(4).repeat(8000);
  file('escaped.txt',content);
  const request={...api,anticipate:true,text:'Review @escaped.txt'};
  const {prompt,state}=await send(request);
  assert.equal(prompt,request.text);
  assert.equal(state.anticipation.chars,0);
  assert(!state.anticipation.steps.some(step=>step.status==='included'));
});

test('a forecast verification step matches only answer numbers, with local sums separate from excerpts',async t=>{
  const {send,file,history}=await harness(t,{onSend(_prompt,_options,emit){
    emit({type:'delta',text:'Measured 62. Total 141. Unconfirmed 901.'});
  }});
  file('counts.csv','region,units\nEast,62\nWest,79\n');
  const {state}=await send({...api,anticipate:true,text:'Check the total in @counts.csv'});
  assert.deepEqual(state.anticipation.matches,[
    {value:'62',source:'counts.csv',kind:'text'},
    {value:'141',source:'counts.csv',kind:'calculation'},
    {value:'901'}
  ]);
  assert(!history().includes('East,62'));
});

test('CSV delimiters beside three digits remain separators when matching evidence',async t=>{
  const {send,file}=await harness(t,{onSend(_prompt,_options,emit){
    emit({type:'delta',text:'1960 年 7 月客流量为 622 千人。'});
  }});
  file('flight.csv','month,passengers\n7,622\n8,606\n');
  const {state}=await send({...api,anticipate:true,text:'Check @flight.csv for 1960'});
  assert.deepEqual(state.anticipation.matches.map(m=>[m.value,m.kind]),[['1960','prompt'],['7','text'],['622','text']]);
});

test('a missing requested peak is observable without changing the reply or adding a second model request',async t=>{
  const {send,file}=await harness(t,{onSend(_prompt,_options,emit){
    emit({type:'delta',text:'Peak: 472'});
  }});
  file('counts.csv','month,visits\n5,472\n7,622\n');
  const {state,prompt}=await send({...api,anticipate:true,text:'What is the maximum visits value in @counts.csv?'});
  assert.deepEqual(state.anticipation.extremes,[{column:'visits',metric:'max',value:'622',source:'counts.csv',mentioned:false}]);
  assert.equal(state.requests,1);
  assert(!prompt.includes('max=622'));
  assert.equal(state.messages.at(-1).text,'Peak: 472');
});

test('a cancelled turn retains request attempts without accepting late text',async t=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const {work,turns}=await harness(t,{async onSend(prompt,options,emit){
    await gate;
    emit({type:'delta',text:'late message'});
    emit({type:'context',requests:4});
  }});
  work.run({...api,text:'inspect this',anticipate:true});
  for(let i=0;i<40&&!turns.length;i++)await new Promise(resolve=>setImmediate(resolve));
  const done=work.pending.done;
  work.pending.engine.stop=async()=>{ release(); };
  await work.stop();await done;
  assert.equal(work.current.requests,4);
  assert.equal(work.current.status,'interrupted');
  assert(!work.current.messages.some(m=>m.text==='late message'));
});

test('a request stopped before preparation never contributes evidence or warm pages',async()=>{
  const query='Inspect @schedule.txt';
  const inputs={query,...prepareTurn([{name:'schedule.txt',text:longText}],'','api',null,query,true)};
  const controller=new AbortController();
  const planner=new Planner({task:{id:'test',provider:'api'},inputs,signal:controller.signal,history:[]});
  controller.abort();
  await assert.rejects(planner.prepare(query+inputs.instructions),{name:'AbortError'});
  planner.finish();
  assert.equal(inputs.pool.prepared.size,0);
  assert.equal(planner.trace.chars,0);
});

test('a single explicit repair target can supply bounded exact lines without creating an attachment',async t=>{
  const {file,send,history}=await harness(t);
  const prefix='  # distant helper\r\n'.repeat(1100);
  const body='def settle_charge(amount):\r\n    return amount * 4  # MATERIAL_7782\r\n';
  const code=prefix+body+prefix;
  file('invoice.py',code);
  const query='Diagnose the issue in @invoice.py when calling settle_charge(amount).';
  const {prompt,options,state}=await send({...codex,text:query,anticipate:true});
  assert.equal(state.anticipation.policy.reason,'reference');
  assert.equal(state.anticipation.policy.sentChars<=2200,true);
  assert.equal(options.readMaterial,undefined);
  assert.doesNotMatch(prompt,/read_material/);
  const row=JSON.parse(prompt.split('\n').find(s=>s.startsWith('{"file"')));
  assert.equal(row.id,undefined);
  assert.equal(row.file,'invoice.py');
  assert(row.selected.some(s=>s.text.includes(body)));
  for(const s of row.selected){
    assert.equal(s.text,code.slice(s.offset,s.offset+s.text.length));
    assert.equal(s.line,code.slice(0,s.offset).split('\n').length);
  }
  assert.doesNotMatch(history(),/MATERIAL_7782/);
  file('invoice.py',code.replace('MATERIAL_7782','NEW_COPY_8735'));
  const again=await send({...codex,text:query,anticipate:true});
  assert.match(again.prompt,/NEW_COPY_8735/);
  assert.doesNotMatch(again.prompt,/MATERIAL_7782/);
});

test('a repair request cannot widen an explicit line range, clipped preview or multi-source selection',async t=>{
  const {file,send}=await harness(t);
  const before='unrelated = True\n'.repeat(1400);
  const after='def settle_charge():\n    return 7  # OUT_OF_SCOPE_98\n';
  file('bill.py',before+after);
  file('large.py',before.repeat(12)+after);
  for(const ref of ['@bill.py#L1-L1200','@large.py','@bill.py#L1-L1200 @large.py']){
    const {prompt,state}=await send({...api,text:'修复 '+ref+' 报错 settle_charge()',anticipate:true});
    assert.notEqual(state.anticipation.policy.reason,'reference');
    assert.doesNotMatch(prompt,/OUT_OF_SCOPE_98/);
  }
});

test('local calculations requested by the model are separate from page hits, raw re-reads and forecasts',async t=>{
  const {send,starts}=await harness(t,{onSend(prompt,inputs,emit){
    assert.match(prompt,/query_table/);
    const out=JSON.parse(inputs.queryTable({id:'M1',action:'sum',column:'amount'}));
    assert.deepEqual(out.data,[['49',2,2]]);
    emit({type:'tool',name:'query_table',id:'1',detail:'M1 · sum',status:'done'});
    emit({type:'tool',name:'query_table',id:'2',status:'done',source:'batch_duplicate'});
    emit({type:'tool',name:'query_table',id:'3',status:'error'});
  }});
  const {state}=await send({...codex,anticipate:true,text:'Check the numbers',materials:[{name:'sales.csv',text:'city,amount\nNorth,20\nSouth,29'}]});
  assert.equal(starts[0].tabular,true);
  assert.equal(state.anticipation.policy.tableQueries,1);
  assert.equal(state.anticipation.policy.additionalReads,0);
  assert.equal(state.anticipation.hits,0);
});

test('native snapshot access never prepares inaccessible pages or advertises a foreign material tool',async()=>{
  const query='Where does the schedule mention a delivery date for approved invoices?';
  const text='This is an ordinary paragraph about scheduled work. No further updates today.\n\n'.repeat(180)+
    'Approved invoices have a delivery date of September 21.\n\n'+'More background.\n'.repeat(250);
  const inputs={query,...prepareTurn([{name:'payments.docx',text}],'','agy',null,query,true)};
  const task={id:'snapshot',provider:'agy',messages:[],status:'completed'};
  const planner=new Planner({task,inputs,signal:new AbortController().signal,history:[]});
  const bundle=await planner.prepare(query+inputs.instructions);
  assert(bundle?.readMaterial);
  assert.doesNotMatch(bundle.prompt,/read_material/);
  assert.match(bundle.prompt,/read_file/);
  assert.equal(inputs.pool.pages.advance,undefined);
  planner.observe({role:'tool',name:'read_file',status:'done'});
  assert.equal(inputs.pool.prepared.size,0);
  assert(!planner.trace.steps.some(s=>s.status==='ready'||s.status==='hit'));
  assert(!planner.trace.predictions.some(p=>p.tool==='list_directory'||p.tool==='search_text'));
  planner.finish();
  assert.equal(planner.trace.policy.additionalReads,1);
  assert.equal(planner.trace.hits,0);
});
