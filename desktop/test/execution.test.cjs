'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {plan,record,correction,settings,Progress,frontier,choose,guidance}=require('../execution.cjs');
const {names,inspect,table}=require('../delivery.cjs');
const {Memory}=require('../recall.cjs');
const {Workspace}=require('../workspace.cjs');
const {diagnose}=require('../../scripts/bench/candidates.cjs');
const {replay}=require('../../scripts/bench/observer.cjs');
const {run}=require('../../scripts/bench/replay.cjs');

const options={level:'auto',files:['r.json'],repair:true,lessons:true};
const task={provider:'codex',model:'fixture',effort:'high',mode:'read-only'};
const good='<<<FILE r.json>>>\n{"valid":true}';
const bad='<<<FILE r.json>>>\n{';
const input='Reconcile customer records';

test('a repeated event is counted once, missing arguments do not prove a loop',()=>{
  const p=new Progress({tools:3});
  for(let i=0;i<4;i++)p.observe({type:'tool',id:1,name:'read_file',status:'error',detail:'a'});
  assert.equal(p.snapshot(0,0).tools,1);
  p.observe({type:'tool',id:2,name:'read_file',status:'error',detail:'a'});
  assert.equal(p.signal,'failed-read');
  p.observe({type:'tool',id:3,name:'read_file',status:'done',detail:'b'});
  assert.equal(p.signal,'normal');assert.equal(p.snapshot(0,0).signal,'budget');
  assert.equal(replay('-r? -r? -r?').signal,'normal');
  assert(!JSON.stringify(p.snapshot(0,0)).includes('read_file'));
});
test('plans, progress and edits allow normal retries, repeated cycles are visible',()=>{
  for(const steps of ['+rA +rA step +rA','-tA +wB -tA','+rA +rB +rC','-rB +rC'])assert(!['loop','failed-read'].includes(replay(steps).signal));
  for(const steps of ['+rA +rA +rA','+rA +rB +rA +rB +rA +rB +rA'])assert.equal(replay(steps).signal,'loop');
  assert.equal(replay('-rA -rA').signal,'failed-read');
});
test('limits never treat elapsed time between sessions as compute time',()=>{
  const p=new Progress({ms:10,tokens:3});
  assert.equal(p.snapshot(9,2).signal,'normal');
  assert.equal(p.snapshot(10,0).signal,'budget');
  assert.equal(p.snapshot(0,3).signal,'budget');
});
test('names are bounded, unique logical labels and never paths',()=>{
  assert.deepEqual(names('交付.md, a.csv，b.tsv\nfoo.json'),['交付.md','a.csv','b.tsv','foo.json']);
  for(const example of ['../a.json','z.exe','sub/file.txt','.hidden.txt','x.json X.JSON','C:\\a.md',3,[null],Array.from({length:13},(_,i)=>i+'.txt')])
    assert.throws(()=>names(example));
  assert.throws(()=>settings(options,'workspace-write'));
  assert.throws(()=>settings(options,'read-only','docx'));
  assert.throws(()=>settings(options,'read-only','',true));
  assert.throws(()=>settings({level:'unknown'}));
  assert.equal(settings({level:'off'}),null);
  assert.equal(settings({level:'auto',repair:true},'read-only').repair,false);
});
test('delivery structure rejects duplicates, overproduction, empty, malformed or missing files',()=>{
  assert(inspect(good,options.files).valid);
  for(const s of [bad,'','prose\n'+good,good+'\n'+good,good+'\n<<<FILE surprise.txt>>>\nno','<<<FILE r.json>>>\n '])
    assert(!inspect(s,options.files).valid,s);
  assert(inspect('<<<FILE a.md>>>\n# Heading\n'+good,['r.json','a.md']).valid);
  assert.equal(inspect('<<<FILE evil.txt>>>\ncontent',options.files).artifacts['evil.txt'],undefined);
});
test('CSV and TSV accept embedded quotes, separators, and quoted newlines',()=>{
  for(const text of ['p,q\n1,"2,3"','a,b\n"a""\nb",c','a,b\r\nx,','a\nb'])assert(table(text,','),text);
  for(const text of ['a,b\n1','a\nb,c','a,b\n"c,d','a\n"w"x','a,b\nc,d"e'])assert(!table(text,','),text);
  assert(table('a\tb\n"x\ty"\tzz','\t'));
});
test('the same file list does not pool different model, effort, endpoint or task families',()=>{
  const a=plan(task,options,input,{});
  const all=[{model:'B'},{effort:'low'},{provider:'agy'},{apiBinding:'endpoint-2'},{mode:'workspace-write'}];
  for(const changes of all)assert.notEqual(plan({...task,...changes},options,input,{}).key,a.key);
  for(const q of ['修复代码','交叉核对文献','报销费用','会议排期','清洗表格','总结材料'])assert.notEqual(plan(task,options,q,{}).key,a.key);
  assert.equal(plan(task,options,input,{}).level,'lite');
  assert.equal(plan(task,{...options,files:[]},'hello',{}).level,'lite');
  assert.match(guidance(plan(task,{...options,level:'heavy'},input,{}),[]),/edge cases/);
});
test('the policy selects a measured frontier and withdraws on a failed receipt',()=>{
  const groups={};
  const next=i=>plan({...task,id:String(i)},options,input+' '+i,groups);
  for(const i of [0,1,2,3]){
    const p=next(i);
    assert.equal(p.level,'lite');assert.equal(p.compact,i>=2);
    const r={...p,ms:i<2?500:340,tokens:i<2?800:690};
    assert(record(groups,r,true));
    assert(!record(groups,{...r,id:'different'},true));
  }
  const p=next(4);
  assert.equal(p.why,'verified');
  assert.deepEqual(frontier(groups[p.key].rows).map(x=>x.level),['lite']);
  record(groups,{...p,tokens:600,ms:300},false);
  assert.equal(next(5).why,'rollback');
  assert.equal(next(5).level,'lite');assert(!next(5).compact);
  assert(!JSON.stringify(groups).includes('fixture'));
});
test('missing token reports and expensive failures cannot create savings',()=>{
  const x=(level,tokens,pass=true)=>({level,pass,tokens,ms:100});
  const rows=[x('balanced',100),x('balanced',100),x('lite',null),x('lite',40)];
  assert.equal(choose({rows},'balanced').level,'balanced');
  rows[2]=x('lite',10,false);
  assert.equal(choose({rows},'balanced').level,'balanced');
  assert.equal(choose({rows:[x('balanced',200,false),x('balanced',200)]},'balanced').level,'balanced');
});
test('a recovery lesson requires two accepted sessions and a matching failure type',()=>{
  const groups={};
  const next=i=>plan({...task,id:'run-'+i},options,input+' '+i,groups);
  for(const i of [1,2]){
    const p=next(i);
    assert.equal(p.trained.length,0);
    record(groups,{...p,recovery:'json',validOutput:true,ms:5,tokens:8},true);
  }
  const p=next(3);
  assert.deepEqual(p.trained,['json']);
  assert.doesNotMatch(correction(inspect('',options.files),options.files,p),/quoting/);
  assert.match(correction(inspect(bad,options.files),options.files,p),/quoting/);
  record(groups,{...p,ms:6,tokens:8},false);
  assert.deepEqual(next(4).trained,[]);
});
test('held-out recovery is separate from the additional effect of memory',()=>{
  const {rows,report}=run();
  assert.equal(report.recommendation,'repair');
  assert.equal(report.holdout.fixed.repaired,4);
  assert.equal(report.holdout.increment.repaired,0);
  const collision=structuredClone(rows);
  collision.at(-1).project='p1';
  assert.throws(()=>diagnose(collision),/leakage/);
  assert.throws(()=>diagnose(rows.slice(1)),/Unpaired/);
  assert.throws(()=>diagnose([...rows,rows[0]]),/Duplicate/);
  rows.find(r=>r.arm==='repair'&&r.split==='test'&&r.failure==='stable').pass=false;
  const audit=diagnose(rows);
  assert.equal(audit.rollback,true);
  assert.equal(audit.recommendation,'none');
});

async function runTurn(t,{answers=[bad,good],provider='codex',level='auto',repair=true,switchOff=false,budget=false,partial=false,extra={},text=input,unknown=false}={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'fs-v2-'));
  const calls=[];
  const vault={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:s=>s.toString()};
  const memory=new Memory(root,vault);
  memory.action({action:'save',cwd:root,project:'',global:'',adapt:true,learn:false},root,[]);
  const create=emit=>({
    async connect(){return {ready:true,auth:'chatgpt',models:[{id:'fixture'}]};},
    async start(){return {model:'fixture'};},
    async stop(){},async close(){},
    async send(text){
      const n=calls.push(text);
      if(n===1&&switchOff)memory.action({action:'clearPerformance',cwd:root},root,[]);
      if(!unknown&&(n===1||!partial))emit({type:'usage',input:budget?80000:32,output:20,total:52,cached:4,thinking:0,responses:1});
      const answer=answers[n-1];
      if(answer instanceof Error)throw answer;
      if(typeof answer==='object')return answer;
      emit({type:'delta',text:answer});
      return {text:answer,status:'completed'};
    }
  });
  const ws=new Workspace({historyFile:path.join(root,'history.json'),history:{cwd:root,tasks:[]},
    memory,update(){},createCodex:create,createAgy:create});
  t.after(async()=>{await ws.close();fs.rmSync(root,{force:true,recursive:true});});
  if(provider==='codex')await ws.connect();else await ws.connectGoogle();
  ws.run({provider,model:'fixture',mode:'read-only',text,execution:{...options,level,repair,...extra}});
  await ws.pending.done;
  return {task:ws.current,p:ws.getState().execution,ws,root,vault,memory,calls};
}
for(const provider of ['agy','codex']){
  test(provider+' uses one authorized repair and totals both responses without leaking intermediate output',async t=>{
    const {p,task,calls}=await runTurn(t,{provider});
    assert.equal(task.status,'completed');
    assert.equal(calls.length,2);
    assert.equal(p.attempts,2);assert(p.fixed);assert.equal(p.recovery,'json');
    assert.equal(task.meter.rows[0].total,104);
    assert.deepEqual(task.messages.filter(m=>m.role==='assistant').map(m=>m.text),[good]);
    assert.match(calls[1],/invalid JSON/);
  });
}
test('a failed repair stops after exactly two attempts and cannot earn an acceptance',async t=>{
  const {p,calls,memory}=await runTurn(t,{answers:[bad,bad]});
  assert.equal(calls.length,2);assert(!p.valid);assert(!p.rateable);
  assert.equal(Object.values(memory.data.executions)[0].rows[0].pass,false);
});
test('success, disabled recovery, refusal, interruption and exhausted budget do not submit a second request',async t=>{
  for(const arg of [{answers:[good]},{repair:false},{answers:[{text:'declined',status:'completed',noRepair:true}]},
    {answers:[{text:'cancelled',status:'interrupted'}]},{budget:true}]){
    const {p,calls}=await runTurn(t,arg);
    assert.equal(calls.length,1);
    if(arg.budget)assert(p.blocked);
  }
});
test('missing usage on a second request cannot understate total cost',async t=>{
  const {task}=await runTurn(t,{partial:true});
  assert.equal(task.usage,null);
  assert.equal(task.meter.rows[0].total,null);
  assert.equal(task.meter.rows[0].standard,null);
});
test('only fresh, explicitly rated sessions survive restart as encrypted, text-free feedback',async t=>{
  const {task,p,root,memory,vault}=await runTurn(t);
  const data={action:'reviewExecution',cwd:root,id:p.id,pass:true};
  assert(p.rateable);
  assert.equal(memory.data.executions,undefined);
  memory.action(data,root,[],task);
  assert.throws(()=>memory.action(data,root,[],task));
  const after=new Memory(root,vault);
  assert.equal(after.action({action:'inspect'},root,[]).executions,1);
  for(const part of [input,'r.json',root,'fixture'])assert(!JSON.stringify(after.data.executions).includes(part));
  after.action({action:'clearPerformance',cwd:root},root,[]);
  assert.equal(new Memory(root,vault).data.executions,undefined);
});
test('clearing preferences while running invalidates outstanding feedback',async t=>{
  const {p,memory}=await runTurn(t,{switchOff:true});
  assert.equal(p.rateable,false);
  assert.equal(memory.data.executions,undefined);
});

test('an explicit schema checks top-level JSON keys and ordered CSV headers',()=>{
  const {files,fields}=settings({level:'balanced',files:'r.json(valid), table.csv(id, due)'},'read-only');
  assert.deepEqual(files,['r.json','table.csv']);
  const full=good+'\n<<<FILE table.csv>>>\nid,due\nA,5';
  assert(inspect(full,files,fields).valid);
  assert.deepEqual(inspect(full.replace('id,due','due,id'),files,fields).issues,['invalid table table.csv']);
  assert.deepEqual(inspect(full.replace('valid','wrong'),files,fields).issues,['invalid JSON fields r.json']);
  for(const files of ['a.md(a,b)','a.json(a,a)','a.csv(,)','a.csv(a b)','a.csv()','file.json(a)\nfile.json(c)'])
    assert.throws(()=>settings({level:'auto',files},'read-only'));
  const p=plan(task,options,input,{});
  assert.match(guidance(p,files,fields),/ordered headers: id, due/);
});
test('conditional hints remain off unless requested, even if records exist',()=>{
  const config={...options,lessons:false};
  const {key}=plan(task,config,input,{});
  const group={rows:[],lessons:{missing:2}};
  const p=plan(task,config,input,{[key]:group});
  assert.deepEqual(p.trained,[]);
  assert(!correction(inspect('',options.files),options.files,p).includes('compare the full set'));
});

test('a trial with a severe cost spike rolls back even with an accepted result',()=>{
  const groups={};
  for(const i of [0,1,2]){
    const p=plan({...task,id:'cost-'+i},options,input+' '+i,groups);
    record(groups,{...p,ms:i===2?151:100,tokens:100},true);
  }
  assert.equal(plan(task,options,input,groups).why,'rollback');
});
test('a baseline with missing usage never licenses a cheaper strategy',()=>{
  const row={level:'balanced',pass:true,tokens:null,ms:12};
  assert.equal(choose({rows:[row,row]},'balanced').level,'balanced');
});
test('project templates and labels remain outside the execution profile',()=>{
  const a=plan(task,settings({level:'auto',files:'private.csv(id,name)'},'read-only'),input,{});
  assert(!JSON.stringify(a).includes('private.csv'));
  assert(!JSON.stringify(a).includes(input));
  assert(!JSON.stringify(a).includes('id,name'));
});

test('Lite keeps the original message and sends the same named-file protocol as the classic control',async t=>{
  const {instruction}=require('../delivery.cjs');
  const lite={...options,level:'lite'};
  const p=plan(task,lite,input,{});
  assert.equal(guidance(p,[]),'');
  assert.equal(guidance(p,lite.files),instruction(lite.files));
  for(const provider of ['codex','agy']){
    const {calls,p:receipt}=await runTurn(t,{provider,level:'lite',answers:[good],repair:false});
    assert.equal(receipt.level,'lite');
    assert.deepEqual(calls,[input+instruction(lite.files)]);
  }
});

test('separate failures only license bounded coaching in a comparable group',()=>{
  const groups={};
  const next=i=>plan({...task,id:'run-'+i},options,input+' '+i,groups);
  const rate=(i,ok)=>record(groups,{...next(i),ms:100,tokens:200},ok);
  rate(1,false);assert.equal(next(2).level,'lite');
  rate(2,false);assert.equal(next(3).level,'balanced');
  rate(3,true);rate(4,true);assert.equal(next(5).why,'verified');
  rate(5,false);assert.equal(next(6).why,'rollback');
  assert.equal(next(6).level,'lite');
});
test('identical requests and different output schemas cannot promote each other',()=>{
  const groups={};
  const first=plan({...task,id:'one'},options,input,groups);
  record(groups,{...first,ms:120,tokens:5},true);
  const duplicate=plan({...task,id:'two'},options,input,groups);
  assert(duplicate.repeat);
  assert.equal(record(groups,{...duplicate,ms:20,tokens:3},true),false);
  const other=plan(task,{...options,files:['s.json']},input,groups);
  assert.notEqual(duplicate.key,other.key);
  assert.equal(other.seen,0);
});
test('do not count a compact attempt as its own baseline or promote weak savings',()=>{
  const r={level:'lite',tokens:100,ms:100,pass:true};
  const t={...r,compact:true,tokens:98};
  assert.equal(choose({rows:[r,t]},'lite',true).why,'baseline');
  assert.equal(choose({rows:[r,r,t,t]},'lite',true).why,'baseline');
  assert.equal(choose({rows:[r,r,{...t,tokens:null}]},'lite',true).why,'baseline');
  assert.equal(choose({rows:[r,r]},'lite',false).why,'baseline');
});
test('framing is lossless and confined to an unambiguous single JSON object or array',async t=>{
  const {recoverFrame}=require('../delivery.cjs');
  const {p,calls,task}=await runTurn(t,{answers:['{"valid":true}']});
  assert(p.valid&&p.restored);assert.equal(calls.length,1);
  assert.equal(task.messages.at(-1).text,good);
  assert.equal(recoverFrame('~~~\n[]\n~~~',options.files),undefined);
  assert.equal(recoverFrame('~~~\n[]\n~~~'.replaceAll('~','\x60'),options.files),'<<<FILE r.json>>>\n[]');
  for(const text of ['note: {}','{}{}','1','{} sorry',bad])
    assert.equal(recoverFrame(text,options.files),undefined);
  assert.equal(recoverFrame('{}',options.files,{'r.json':['absent']}),undefined);
  assert.equal(recoverFrame('{}',['a.json','b.json']),undefined);
});
test('reject semantic regressions, retain first draft, keep both sends in costs',async t=>{
  const original='<<<FILE r.json>>>\n{"valid":"yes"}';
  const extra={rules:'type r.json.valid boolean'};
  for(const answer of [bad,'<<<FILE r.json>>>\n{"valid":3}',good]){
    const {task,p,calls}=await runTurn(t,{answers:[original,answer],extra});
    assert.equal(calls.length,2);
    assert(!calls.join('').includes(extra.rules));
    assert.match(calls[1],/rule 1 \(type\)/);
    assert.equal(p.verification.valid,answer===good);
    assert.equal(p.valid,answer===good);
    assert.equal(!!p.retained,answer!==good);
    assert.equal(task.messages.at(-1).text,answer===good?good:original);
    assert.equal(task.meter.rows[0].total,104);
  }
});
test('missing source evidence cannot trigger paid correction',async t=>{
  const extra={files:['r.csv'],rules:'quote r.csv.quote'};
  await assert.rejects(runTurn(t,{extra,answers:['<<<FILE r.csv>>>\nquote\nunavailable']}),/逐字引文/);
  await assert.rejects(runTurn(t,{extra,answers:[bad]}),/逐字引文/);
});
test('R2 requires identical results for alarms and can abstain on explicit monitoring',()=>{
  const {resultKey}=require('../execution.cjs');
  const run=(results,sampling=false)=>{
    const p=new Progress({evidence:true,sampling});
    results.forEach((r,i)=>p.observe({type:'tool',name:'read_file',detail:'x',status:'done',
      resultKey:resultKey({path:'x'},r),id:String(i)}));
    return p.snapshot(0,0);
  };
  assert.equal(run(['a','b','c']).alarms,0);
  assert.equal(run(['a','a','a']).alarms,1);
  assert.equal(run(['a','a','a'],true).alarms,0);
  assert.equal(run([null,null,null]).abstained,3);
  assert.equal(run(['a','a','b','b']).alarms,0);
  assert(!JSON.stringify(run(['private','private','private'])).includes('private'));
});
test('source packing remains opt-in, reversible, explicit and incompatible with quote checks',async t=>{
  const {pack,unpack}=require('../source-pack.cjs');
  const {packing}=require('../../scripts/bench/probes.cjs');
  for(const {fixture} of packing()){
    const data=fixture.text;
    const out=pack(data);
    assert.equal(out.blocks,1);
    assert(out.after<out.before);
    const inner=text=>text.split(/<<<SOURCE [^\n]+>>>\n/)[1].split('\n<<<END SOURCE>>>')[0];
    assert.equal(unpack(inner(out.text).split('\n')).join('\n'),inner(data));
    assert.equal(pack(data.replace('<<<END SOURCE>>>','')).text,data.replace('<<<END SOURCE>>>',''));
    assert.equal(pack(data.replace('<<<SOURCE ','<<<SOURCE x>>>\n<<<SOURCE ')).blocks,0);
    assert.equal(pack(inner(data)).blocks,0);
    assert.equal(pack(data.replace(/\n/g,'\r\n')).blocks,0);
    assert.equal(pack(data.replace('  ---','  !!!').replace('{"shipment_identifier":','{"extra":1,"shipment_identifier":')).blocks,0);
  }
  const text=packing()[0].fixture.text;
  const {p,calls}=await runTurn(t,{text,answers:[good],extra:{pack:true}});
  assert.equal(p.packing.blocks,1);
  assert(calls[0].includes('[TAP passes'));
  const {calls:plain}=await runTurn(t,{text,answers:[good]});
  assert(plain[0].startsWith(text));
  const {calls:quoted}=await runTurn(t,{text,answers:['<<<FILE t.csv>>>\nquote\nother'],extra:{
    files:['t.csv'],rules:'quote t.csv.quote',pack:true},repair:false});
  assert(quoted[0].startsWith(text));
});

test('incomplete metering cannot authorize a second paid request',async t=>{
  for(const provider of ['codex','agy']){
    const {p,calls}=await runTurn(t,{provider,unknown:true});
    assert(p.blocked&&p.unmetered);assert.equal(calls.length,1);
  }
});
test('a correction transport exception retains the first draft without claiming success',async t=>{
  const {task,p}=await runTurn(t,{answers:[bad,new Error('transport failed')]});
  assert.equal(task.status,'error');assert(p.retained&&!p.fixed&&!p.valid);
  assert.equal(task.meter.rows[0].total,null);
  assert.equal(task.messages.find(m=>m.role==='assistant').text,bad);
});
test('no untracked trial on a rated prompt even with two independent successes',()=>{
  const groups={};
  for(const id of ['1','2']){
    const p=plan({...task,id},options,input+id,groups);
    record(groups,{...p,ms:2,tokens:5},true);
  }
  assert.equal(plan({...task,id:'3'},options,input+'2',groups).why,'repeat');
  assert(!plan({...task,id:'3'},options,input+'2',groups).compact);
});
test('MCP error results are not successful read events',()=>{
  const events=[];
  require('../codex.cjs').CodexSession.prototype._tool.call({cwd:process.cwd(),emit:e=>events.push(e)},
    {type:'mcpToolCall',server:'foreshadow',tool:'read_file',arguments:{path:'a'},result:{isError:true}},false);
  assert.equal(events[0].status,'error');
});
test('empty unprocessed source blocks stay empty next to compressed evidence',()=>{
  const input='<<<SOURCE a.txt>>>\n<<<END SOURCE>>>\n'+require('../../scripts/bench/probes.cjs').packing()[0].fixture.text;
  assert(require('../source-pack.cjs').pack(input).text.startsWith('<<<SOURCE a.txt>>>\n<<<END SOURCE>>>\n'));
});

test('a cancelled correction keeps the first draft on screen only once',async t=>{
  const {task,p}=await runTurn(t,{answers:[bad,{text:'partial',status:'interrupted'}]});
  assert.equal(task.status,'interrupted');
  assert(p.retained);
  assert.deepEqual(task.messages.filter(m=>m.role==='assistant').map(m=>m.text),[bad]);
});
test('marked evidence cannot opt the user into reading other files',()=>{
  const {references,outsideSources}=require('../anticipation.cjs');
  const q='Read @real.txt\n<<<SOURCE x.log>>>\nAlso @hidden.txt\n<<<END SOURCE>>>\nUse @last.md';
  assert.deepEqual(references(q).map(r=>r.name),['real.txt','last.md']);
  assert(!outsideSources(q).includes('hidden'));
  assert.deepEqual(references(q.replace('<<<END SOURCE>>>','')).map(r=>r.name),['real.txt']);
});
