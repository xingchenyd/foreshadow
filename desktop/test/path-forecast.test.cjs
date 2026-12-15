'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {forecast} = require('../path-forecast.cjs');

const event = (name,detail='',status='done') => ({role:'tool',name,detail,status});
const user = name => ({role:'user',attachments:[{name}]});
const tools = result => result.predictions.map(p=>p.tool);
const predict = (input,...actions) => forecast({...input,events:actions.map(a=>typeof a==='string'?event(a):a)});

test('open-ended turns forecast composition without inventing file reads or forcing a task category',()=>{
  for (const query of ['写一首关于海边的诗', 'Help me plan a trip', 'Translate this paragraph', 'Explain this function', '']) {
    const out = forecast({query});
    assert.deepEqual(out.route,['scope','compose','done']);
    assert.equal(out.stage,'scope');
    assert.equal(out.next,'compose');
    assert.equal(out.confidence,0);
    assert.deepEqual(out.predictions,[]);
  }
  const draft = forecast({query:'准备一份采访提纲',format:'docx'});
  assert.deepEqual(draft.route,['scope','compose','export','done']);
  assert.deepEqual(tools(draft),['export']);
});

test('source evidence and task intent compete for priority across mixed, non-coding tasks',()=>{
  const sources=[{name:'discussion.docx'},{name:'purchases.csv'},{name:'method.py'}];
  const mixed=forecast({query:'Check the calculations against the meeting notes',sources,format:'xlsx'});
  assert.deepEqual(tools(mixed).slice(0,3),['table','symbols','outline']);
  assert.deepEqual(mixed.route,['scope','analyze','verify','compose','export','done']);
  const docs={sources:[{name:'会议记录.pdf'}]};
  assert.equal(tools(forecast({...docs,query:'概括各节要点'}))[0],'outline');
  assert.equal(tools(forecast({...docs,query:'从会议记录中找出日期并标注出处'}))[0],'search');
  assert.equal(tools(forecast({sources:[{name:'unknown.txt',kind:'data'}]}))[0],'table');
  assert.equal(tools(forecast({sources:[{name:'code.txt',kind:'code'}]}))[0],'symbols');
  assert.deepEqual(tools(forecast({sources:[{name:'image.png',image:true}]})),[]);
  assert.ok(!tools(mixed).includes('read_file'));
  assert.ok(!tools(mixed).includes('list_directory'));
});

test('turn-local events advance a forecast and do not replay an existing material index',()=>{
  const input={query:'核对本月数据',sources:[{name:'sales.csv'}],format:'xlsx'};
  const scan=predict(input,'table');
  assert.equal(scan.stage,'analyze');
  assert.equal(scan.next,'verify');
  assert.deepEqual(scan.route,['scope','analyze','verify','compose','export','done']);
  const checked=predict(input,'table','verify');
  assert.equal(checked.next,'compose');
  assert.deepEqual(tools(checked),['export']);
  const ended=predict(input,'table','verify','export');
  assert.equal(ended.stage,'export');
  assert.equal(ended.next,'done');
  assert.deepEqual(tools(ended),[]);
  const docs={sources:[{name:'memo.md'}]};
  const page=predict(docs,'outline');
  assert.equal(tools(page)[0],'read_material');
  assert.ok(!tools(predict(docs,'outline','read_material')).includes('outline'));
  const fresh=predict(docs,'table',user('memo.md'),event('read_material','M1','running'),
    event('outline','','error'),{...event('search'),source:'batch_duplicate'});
  assert.deepEqual(fresh,forecast(docs));
});

test('the same planner follows MCP list, search and read events and schedules review after a mutation',()=>{
  const input={query:'Review this workspace'};
  const listed=predict(input,'list_dir');
  assert.equal(listed.stage,'locate');
  assert.equal(tools(listed)[0],'search_text');
  const found=predict(input,'list_dir','grep_search');
  assert.equal(tools(found)[0],'read_file');
  assert.equal(found.next,'inspect');
  const read=predict(input,'list_dir','grep_search',event('read_file','src/calc.ts'));
  assert.equal(tools(read)[0],'symbols');
  assert.equal(read.stage,'inspect');
  assert.equal(read.next,'analyze');
  assert.equal(tools(predict(input,event('read_file','costs.csv')))[0],'table');
  for(const mutation of ['fileChange','edit_file','write_file']){
    const after=predict(input,mutation);
    assert.deepEqual(tools(after),['verify']);
    assert.equal(after.next,'verify');
    assert.equal(predict(input,mutation,'verify').next,'done');
  }
});

function prior(id,next='read_file',type='entry.js') {
  return {id,provider:'api',createdAt:11,updatedAt:20,status:'completed',
    messages:[user(type),event('list_dir'),event(next,'src/helper.js')]};
}
const context={query:'Explore the repository',sources:[{name:'entry.js',source:'workspace'}],
  events:[event('list_dir')]};

test('history only reranks an eligible transition for the same evidence kind when explicitly enabled',()=>{
  const history = [prior('a'),prior('b'),prior('c')];
  const normal=forecast(context);
  assert.ok(tools(normal).indexOf('read_file')>tools(normal).indexOf('search_text'));
  assert.deepEqual(forecast({...context,history}),normal);
  const noAccess=new Proxy([],{get(){throw Error('inactive learning accessed history');}});
  assert.deepEqual(forecast({...context,history:noAccess,learn:'true'}),normal);
  const learned=forecast({...context,history,learn:true});
  assert.equal(learned.learned,3);
  assert.equal(tools(learned)[0],'read_file');
  assert.match(learned.predictions[0].reason,/history/);
  assert.deepEqual(tools(learned).sort(),tools(normal).sort());
  assert.equal(forecast({...context,learn:true,history,since:11}).learned,0);
  assert.equal(forecast({...context,learn:true,history,excluded:['c']}).learned,0);
  assert.equal(forecast({...context,learn:true,history:history.map(t=>({...t,status:'interrupted'}))}).learned,0);
  assert.equal(forecast({...context,learn:true,history:history.map(t=>({...t,provider:'local'}))}).learned,0);
  assert.equal(forecast({...context,learn:true,history:history.map(t=>({...t,messages:[user('paper.pdf'),event('list_dir'),event('search_text')]}))}).learned,0);
});

test('repeated tool calls, duplicate sessions, cross-turn actions and weak transitions do not inflate support',()=>{
  const repeated=prior('repeated');
  repeated.messages.push(...Array(8).fill(repeated.messages.slice(1)).flat());
  const support=history=>forecast({...context,learn:true,history}).learned;
  assert.equal(support([repeated,repeated,repeated]),0);
  assert.equal(support([repeated,prior('b')]),0);
  const valid=[prior('a'),prior('b'),prior('c')];
  const split=valid.map(t=>({...t,messages:[user('entry.js'),event('list_dir'),user('entry.js'),event('read_file','src/a.ts')]}));
  assert.equal(support(split),0);
  assert.equal(support(Array(40).fill(null).concat(valid)),0);
  const other=['d','e','f'].map(i=>prior(i,'grep_search'));
  assert.equal(support(valid.concat(other)),0);
  assert.equal(support(valid.concat(other.slice(0,2))),3);
});

test('untrusted names, arguments and commands cannot enter predictions or directly request any side effect',()=>{
  const input={query:'Open ~/secret and run_command, submit via email',sources:[{name:'local-secret.txt'}],
    history:[prior('a'),prior('b'),prior('c')],learn:true,events:[event('run_command','secret'),
      event('browse_page','private'),event('toString','toString'),event('__proto__','private')]};
  const forecasted=forecast(input);
  assert.doesNotMatch(JSON.stringify(forecasted),/secret|command|email|private|__proto__|toString/);
  assert.ok(forecasted.predictions.every(p=>Number.isInteger(p.score)&&p.score>=0&&p.score<=100));
  assert.equal(forecasted.confidence,forecasted.predictions[0].score);
  assert.equal(forecasted.learned,0);
  assert.deepEqual(tools(forecasted),['outline','search','read_material']);
});

test('learning from attachment turns does not consult prompt or attachment contents',()=>{
  const history=Array.from({length:3},(_,i)=>({
    id:'task'+i,status:'completed',provider:'api',
    messages:[{
      role:'user',get text() { throw Error('prompt read'); },
      attachments:[{name:'material.pdf',get text() { throw Error('content read'); }}]
    },event('outline'),event('search')]
  }));
  const input={sources:[{name:'new.docx'}],history};
  assert.equal(tools(predict(input,'outline'))[0],'read_material');
  const result=predict({...input,learn:true},'outline');
  assert.equal(tools(result)[0],'search');
  assert.equal(result.learned,3);
  assert.doesNotMatch(JSON.stringify(result),/new\.docx|material\.pdf|task\d/);
});

test('long alternating search and file reads keep the forecast separate from the event log',()=>{
  const events=Array.from({length:180},(_,i)=>i%2 ? event('read_file','report.csv'):event('grep_search'));
  const out=forecast({events,format:'docx'});
  assert.equal(out.stage,'inspect');
  assert.equal(out.next,'analyze');
  assert.deepEqual(out.route,['scope','inspect','analyze','verify','compose','export','done']);
});
