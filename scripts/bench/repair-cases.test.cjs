'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {cases}=require('./repair-cases.cjs');
const {inspect}=require('../../desktop/delivery.cjs');
const {parseRules,verify}=require('../../desktop/verification.cjs');
const rows=cases();

test('predeclared recovery tasks expose only short instructions and filenames to the client',()=>{
  assert.equal(rows.length,8);
  assert.equal(new Set(rows.map(t=>t.fixture.id)).size,8);
  assert.equal(rows.filter(t=>t.control).length,2);
  for(const kind of ['sum','quote','unique','refs']){
    const tasks=rows.filter(t=>t.kind===kind);
    assert.equal(tasks.length,2);
    assert(tasks.some(t=>!t.control));
  }
  for(const {fixture,rules,damaged,kind} of rows){
    assert.deepEqual(Object.keys(fixture).sort(),['files','id','text']);
    assert(fixture.text.length<450&&damaged.length<120);
    assert(!fixture.text.includes('<<<FILE')&&!fixture.text.includes(rules));
    assert.match(fixture.text,/No tools/);
    assert.deepEqual(parseRules(rules,fixture.files).map(r=>r.op),[kind]);
  }
  assert.equal(createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
    'a7d730f10b43f4a0d8ef947f8bfd17f1694cce925732cab4a845b9e24e2dd042');
});

function grade(t,text){
  const {fixture:f}=t;
  const check=inspect(text,f.files);
  assert.equal(check.valid,true,f.id);
  const proof=verify(parseRules(t.rules,f.files),check.artifacts,f.text);
  assert.equal(proof.total,1);
  assert(!proof.issues.some(s=>s.includes('unavailable')));
  return {rule:proof.valid,oracle:t.accept(check)};
}
test('drafts all pass file transport, six fail their designated assertion, two controls pass',()=>{
  for(const t of rows){
    assert.deepEqual(grade(t,t.damaged),{rule:t.control,oracle:t.control},t.fixture.id);
    assert.equal(t.accept(inspect(t.damaged+'\n<<<FILE extra.csv>>>\nx',t.fixture.files)),false);
    assert.equal(t.accept({valid:true,artifacts:{}}),false);
    assert.equal(t.accept(null),false);
  }
});

test('independently corrected values meet the business keys and the local assertions',()=>{
  const corrections={
    deposits:s=>s.replace('388',String(361-81+27)),
    stock:s=>s.replace('S8,9','S8,-9'),
    depots:s=>s.replace('West,A,','West,B,'),
    permits:s=>s.replace('K2,Renewal takes 14','K2,Renewal takes 41'),
    parcels:s=>s.replace('P3,green\nP9,blue','P3,green\nP2,blue'),
    routing:s=>s.replace('J8,T3','J8,T4')
  };
  for(const t of rows){
    const fix=corrections[t.fixture.id.slice(7)];
    assert.equal(!!fix,!t.control);
    const clean=fix?fix(t.damaged):t.damaged;
    assert.deepEqual(grade(t,clean.replaceAll('\n','\r\n')+'\r\n'),{rule:true,oracle:true},t.fixture.id);
  }
});

test('a superficially consistent rewrite can still fail independent grading in every domain',()=>{
  const evasions={
    deposits:s=>s.replace('D4,27','D4,108'), // incorrect amount to fit the incorrect sum
    stock:s=>s.replace('68','86'),
    depots:s=>s.replace('West opens at noon.','East opens at dawn.'),
    permits:s=>s.replace('K2,','K1,'),
    parcels:s=>s.replace('P3,green\nP9,blue','P3,green\nP4,blue'),
    badges:s=>s.replace('07,south','07,north'),
    routing:s=>s.replace('J8,T3','J8,T2'),
    shelves:s=>s.replace('B4,R2','B4,R5')
  };
  for(const t of rows){
    const rewritten=evasions[t.fixture.id.slice(7)](t.damaged);
    assert.deepEqual(grade(t,rewritten),{rule:true,oracle:false},t.fixture.id);
  }
});
test('grading does not accept ambiguous JSON or a value rounded to the key by the JS parser',()=>{
  const t=rows[0];
  for(const value of ['"total":9,"total":307','"total":307.00000000000000001','"total":"307"','"total":307,"ignored":1']){
    const check=inspect(t.damaged.replace('"total":388',value),t.fixture.files);
    assert(check.valid&&!t.accept(check));
  }
  assert(t.accept(inspect(t.damaged.replace('{"total":388}','{\n  "total": 307\n}'),t.fixture.files)));
});
