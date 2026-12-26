'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {run,parse,advice,bound,clip}=require('../long-task.cjs');
const {minutes,install,recovery}=require('../turn-budget.cjs');
const {plan,settings}=require('../execution.cjs');
const {fileName,manifest}=require('../../scripts/terminal.cjs');
const fence=String.fromCharCode(96).repeat(3);
const command=s=>fence+'bash\n'+s+'\n'+fence;
const goal='collect artifacts',dir='/work';
async function trial(answers,options={}){
  const prompts=[],events=[],scripts=[];
  let fresh=0,stopped=0,ms=0;
  const client={
    async ask(p){
      prompts.push(p);
      ms+=10;
      const x=answers.shift();
      if(x instanceof Error)throw x;
      return typeof x==='string'?{text:x,tokens:75}:x;
    },
    async fresh(){fresh++;ms+=50;},async stop(){stopped++;}
  };
  const result=await run({budget:5000,goal,dir,clock:()=>ms,client,
    record:e=>events.push(e),execute:async cmd=>{scripts.push(cmd);ms+=20;return {code:0,text:'output',ms:20};},...options});
  return {result,events,scripts,prompts,fresh,stopped};
}
test('the parser requires a complete outer fence without separate blocks',()=>{
  assert.deepEqual(parse(command('echo abc')),{command:'echo abc'});
  assert.deepEqual(parse(' DONE '),{done:true});
  for(const s of [null,'ok','done now','echo hello',command('a')+'\n'+command('b'),
    'intro '+command('echo'),command('echo')+' extra',command(' '),command('x\0'),command('x'.repeat(65000))]){
    assert.equal(parse(s),null);
  }
  assert.equal(clip('abcdef',6),'abcdef');
  assert.match(clip('abcdef',4),/^ab.*\n.*omitted.*\nef$/);
});
test('action journal precedes side effects and keeps tool text out of receipts',async()=>{
  const r=await trial([command('printf private'),'DONE']);
  assert.deepEqual(r.events.map(e=>e.kind),['send','pending','observed','send','end']);
  assert.deepEqual(r.scripts,['printf private']);
  assert.equal(r.result.tokens,150);
  assert.equal(r.result.stop,'done');
  assert(!JSON.stringify(r.result).includes('private'));
  assert.equal(r.result.ms,40);
});
test('declining to persist the intent prevents execution',async()=>{
  const r=await trial([command('echo unsafe')],{async record(e){if(e.kind==='pending')throw Error('disk full');}});
  assert.equal(r.scripts.length,0);
  assert.equal(r.result.stop,'client');
});
test('ambiguous tool execution is not retried',async()=>{
  let count=0;
  const r=await trial([command('publish'),'DONE'],{execute:async()=>{count++;throw Error('shell-infra');}});
  assert.equal(count,1);assert.equal(r.result.pending,true);
  assert.equal(r.stopped,1);assert.equal(r.fresh,0);assert.equal(r.result.stop,'shell-infra');
});
test('one client disconnect resumes from observed evidence, aggregate costs stay unknown',async()=>{
  const r=await trial([command('step-one'),Error('ECONNRESET'),'DONE']);
  assert.equal(r.fresh,1);assert.equal(r.result.ms,100);
  assert.equal(r.result.reported,150);assert.equal(r.result.tokens,null);
  assert.equal(r.result.completed,true);assert.match(r.prompts[2],/step-one/);
  assert.equal(r.scripts.length,1);
  assert.equal((await trial([Error('transport'),Error('transport')])).fresh,1);
  assert.equal((await trial([Error('quota')])).fresh,0);
  assert.equal((await trial([Error('permission')])).fresh,0);
});
test('a controlled reset is symmetric and uses the original deadline',async()=>{
  for(const arm of ['base','guard']){
    const a=await trial([command('check'),command('step-two'),'DONE'],{resetAfter:2,arm});
    assert.equal(a.result.forced,1);assert.equal(a.fresh,1);
    assert.equal(a.result.sends,3);assert.equal(a.result.ms,120);
    assert.equal(a.prompts[2].includes('step-two'),arm==='guard');
    assert.equal(a.prompts[2].includes('output'),true);
    const b=await trial([command('check'),'DONE'],{resetAfter:1,arm,budget:265});
    assert.equal(b.result.stop,'done');
  }
});
test('protocol errors, step limit, late reply and pre-cancel are distinct',async()=>{
  const a=await trial(['no','no','no','DONE']);
  assert.equal(a.result.stop,'protocol');assert.equal(a.scripts.length,0);
  const b=await trial([command('pwd')],{maxTurns:1});
  assert.equal(b.result.stop,'turns');assert.equal(b.result.completed,false);
  const c=await trial([command('no')],{budget:9});
  assert.equal(c.result.stop,'deadline');assert.equal(c.scripts.length,0);
  const d=await trial(['DONE'],{signal:AbortSignal.abort()});
  assert.equal(d.result.stop,'cancelled');assert.equal(d.prompts.length,0);
  await assert.rejects(bound(()=>new Promise(()=>{}),8),/deadline/);
});
test('only identical, nonempty observations yield a repeat hint',async()=>{
  const script=command('check');
  for(const [text,truncated,expected] of [['',false,0],['output',true,0],['output',false,1]]){
    const r=await trial([script,script,'DONE'],{execute:async()=>({text,truncated,code:0})});
    assert.equal(r.result.repeats,expected);
    assert.equal(r.prompts[2].includes('identical evidence'),expected===1);
  }
  const a=advice({left:5,ms:1000,budget:4000,avg:900});
  assert.equal(a.urgent,true);
  const b=advice({left:5,ms:1000,budget:4000,avg:100,timed:true});
  assert.match(b.text,/partial changes/);
});
test('desktop deadline is explicit, bounded and isolated from learning history',()=>{
  for(const x of [1,'3',-1,60,null])assert.throws(()=>minutes(x));
  assert.equal(minutes(undefined),0);
  const p=n=>plan({provider:'codex',mode:'read-only',model:'x'},settings({level:'auto',minutes:n}),'test').key;
  assert.equal(p(),p(0));assert.notEqual(p(3),p(9));assert.notEqual(p(),p(6));
});
function schedule(provider='codex'){
  let now=0;
  const calls=[],timers=[],notes=[];
  const task={messages:notes,provider};
  const job={task,policy:{minutes:3,attempts:1},started:0,submitted:1,monitor:{signal:'loop'},
    engine:{canSteer:true,async steer(text){calls.push(text);}}};
  const work={pending:job,trace(){},notify(){},async stop(){job.cancelled=true;}};
  const b=install(work,job,{clock:()=>now,schedule:(fn,ms)=>{const t={fn,ms};timers.push(t);return t;},clear:t=>t.cleared=true});
  return {work,job,b,calls,notes,timers,advance:i=>{now=timers[i].ms;timers[i].fn();}};
}
test('desktop has one in-turn steer at most and explicitly stops at expiry',async()=>{
  const s=schedule();s.b.inspect({type:'tool'});await s.job.steering;
  assert.equal(s.calls.length,1);
  s.advance(0);await s.job.steering;assert.equal(s.calls.length,1);
  assert.equal(s.b.left(),45000);s.advance(1);
  assert(s.job.policy.expired&&s.job.cancelled);
  assert.equal(s.b.left(),0);s.b.close();assert(s.timers.every(t=>t.cleared));
});
test('timers cannot steer a replacement, a stopped job, or a non-steerable provider',async()=>{
  for(const kind of ['agy','api','replaced','closed','stopped','repair']){
    const s=schedule(['agy','api'].includes(kind)?kind:'codex');
    if(kind==='replaced')s.work.pending={};
    if(kind==='closed')s.b.close();
    if(kind==='stopped')s.job.cancelled=true;
    if(kind==='repair')s.job.policy.attempts=2;
    s.advance(0);await s.job.steering;
    assert.deepEqual(s.calls,[]);
  }
});
test('restoration does not send tool commands, plan contents, or local output',()=>{
  const t={status:'interrupted',execution:{minutes:6},messages:[
    {role:'user',text:'question'},{role:'tool',status:'error',detail:'private'},
    {role:'plan',steps:[{status:'completed',step:'secret'}]}]};
  assert.match(recovery(t),/uncertain events: 1/);
  assert(!/private|secret|question/.test(recovery(t)));
  assert.equal(recovery({...t,status:'completed'}),'');
});
test('the production runner takes only explicit, bounded virtual files',()=>{
  for(const file of ['../notes','foo/.','a//b','/tmp/x','c:/secret','dir\\f','x\0'])assert.equal(fileName(file),false);
  assert.equal(fileName('src/样例.txt'),true);
  const a={provider:'codex',goal:'analyze'};
  assert.equal(manifest(a).minutes,10);
  for(const extra of [{minutes:0},{turns:90},{provider:'shell'},{files:{'../x':'x'}},{files:{f:4}}])
    assert.throws(()=>manifest({...a,...extra}));
});
