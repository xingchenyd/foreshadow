'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {parseRules,verify}=require('../verification.cjs');
const {contract,inspect}=require('../delivery.cjs');

const files=['a.csv','b.tsv','c.json','材料.甲.JSON','摘要.md'];
function check(text,artifacts,source){
  return verify(parseRules(text,files),artifacts,source);
}
function fails(text,artifacts,source){
  const result=check(text,artifacts,source);
  assert.equal(result.valid,false,text);
  assert.equal(result.passed,0,text);
  assert.equal(result.total,1,text);
  assert.match(result.issues[0],/^rule 1 \([a-z]+\)/);
  return result;
}

test('an omitted assertion list leaves existing delivery behavior alone',()=>{
  for(const text of [undefined,'',' \t\n']){
    assert.deepEqual(parseRules(text),[]);
    assert.deepEqual(verify([],{}),{valid:true,issues:[],passed:0,total:0});
  }
  assert.deepEqual(parseRules(' rows  a.csv\t0 \r\n\r\n type 材料.甲.JSON.状态 string ',files),
    [{op:'rows',args:['a.csv','0']},{op:'type',args:['材料.甲.JSON.状态','string']}]);
});
test('accept only explicit names and supported rules, no paths, expressions or extra arguments',()=>{
  for(const text of [
    null,{},['unique a.csv.id'],'type absent.json.id string','type C.json.id string','type c.json.id unknown',
    'type c.json.child.id number','type c.json. number','type c.json.id string or null','type a.csv.id number',
    'enum c.json.state','enum c.json.state open open','enum c.json.state ok;run()',
    'enum 摘要.md.value hello','enum c.json.a '+Array.from({length:17},(_,i)=>'v'+i).join(' '),
    'unique a.csv','unique c.json.id','unique a.csv.x y','unique a.csv.*','unique a.csv.'+'x'.repeat(61),
    'rows a.csv -1','rows a.csv 1.5','rows c.json 1','rows a.csv 4097','rows a.csv 00','rows a.csv 1e2',
    'count a.csv.id c.json.total','sum a.csv.id a.csv.total','sum a.csv.id c.json.x ignore-null',
    'refs b.tsv.x b.tsv.y','refs a.csv.x c.json.ids','quote a.csv.x b.tsv.src','quote a.csv.x a.csv.x',
    'quote b.tsv.text ../a.csv.id','unique ../a.csv.id','unique a.csv.id\nunique  a.csv.id',
    'lookup a.csv.id http://example.com','__proto__ c.json.id','constructor',' '.repeat(2049),
    Array.from({length:17},(_,i)=>'unique a.csv.a'+i).join('\n')
  ])assert.throws(()=>parseRules(text,files),/验收规则/);
  assert.throws(()=>parseRules('unique ../a.csv.id',['../a.csv']));
  assert.throws(()=>parseRules('rows a.csv 1'));
  const wanted=Array.from({length:16},(_,i)=>'unique a.csv.a'+i).join('\n');
  assert.equal(parseRules(wanted,files).length,16);
});
test('an invalid untrusted policy cannot authorize acceptance or appear in a diagnostic',()=>{
  for(const rules of [undefined,null,{},[{}],[null],[{op:'quote',args:[null]}],[{op:'rows',args:{}}],
    [{op:'evil payload',args:[]}],[{op:'rows',args:['../a.csv','2']}],Array(17).fill({op:'rows',args:['a.csv','2']})]){
    const receipt=verify(rules,{});
    assert.equal(receipt.valid,false);
    assert.deepEqual(receipt.issues,['unavailable - invalid rule set']);
  }
});

test('structurally valid files can still violate multiple independent business constraints',()=>{
  const manifest=contract('a.csv(id,price),c.json(total,count,status)');
  const output='<<<FILE a.csv>>>\nid,price\nA,12.3\nA,1\n<<<FILE c.json>>>\n{"total":12.30,"count":2,"status":"paused"}';
  const result=inspect(output,manifest.files,manifest.fields);
  assert(result.valid);
  const rules=parseRules('unique a.csv.id\nsum a.csv.price c.json.total\ncount a.csv c.json.count\n'+
    'enum c.json.status ready closed\ntype c.json.total number',manifest.files);
  const review=verify(rules,result.artifacts);
  assert.equal(review.passed,2);
  assert.equal(review.total,5);
  assert.deepEqual(review.issues,['rule 1 (unique) invalid or duplicate id','rule 2 (sum) total mismatch',
    'rule 4 (enum) value outside allowed set']);
  result.artifacts['a.csv']='id,price\nA,12.3\nB,1';
  result.artifacts['c.json']='{"total":13.30,"count":2,"status":"ready"}';
  assert(verify(rules,result.artifacts).valid);
});
test('typed checks use exact own keys, distinguish null, arrays, booleans and numbers',()=>{
  const fields={a:1,b:'x',c:null,d:false,e:[],f:{},g:0,h:'通过'};
  const artifacts={'材料.甲.JSON':JSON.stringify(fields)};
  for(const [i,type] of ['integer','string','null','boolean','array','object','number'].entries()){
    const key=Object.keys(fields)[i];
    assert(check('type 材料.甲.JSON.'+key+' '+type,artifacts).valid);
    fails('type 材料.甲.JSON.'+key+' '+(type==='string'?'number':'string'),artifacts);
  }
  assert(check('enum 材料.甲.JSON.h 通过 驳回',artifacts).valid);
  fails('enum 材料.甲.JSON.a 1 2',artifacts);
  fails('type 材料.甲.JSON.toString string',artifacts);
  fails('type 材料.甲.JSON.__proto__ object',artifacts);
  assert(check('type c.json.__proto__ boolean',{'c.json':'{"__proto__":false}'}).valid);
  for(const value of ['1.2','true','1e999','9007199254740992','1.000000000000000001'])
    fails('type c.json.a integer',{'c.json':'{"a":'+value+'}'});
  fails('type c.json.a number',{'c.json':'{"a":1e999}'});
});
test('duplicate and escaped keys, invalid JSON and nested substitutes cannot pass',()=>{
  for(const text of ['{"a":"wrong","a":3}','{"a":1,"\\u0061":3}','{"a":3,"nested":{"b":2,"b":3}}',
    '{"nested":{"a":3}}','{"a":3,}','[{"a":3}]','null','3']){
    fails('type c.json.a number',{'c.json':text});
  }
  const text='{"b":"} \\"a\\": 99","nested":[{"a":6},{"a":7}], "\\u0061" : \n 3.0}';
  assert(check('sum a.csv.n c.json.a',{'c.json':text,'a.csv':'n\n1\n2'}).valid);
});

test('sum compares decimal lexemes including refunds, zeros and a difference below machine precision',()=>{
  const sum='sum a.csv.amount c.json.total';
  const examples=[
    ['0.1\n0.20','0.30'],['0.1\n0.2','0.300000000000000001',false],['2.5\n-0.03','2.47'],
    ['+1\n-1','0'],['-0.000000000000000001','-0.000000000000000001'],
    ['999999999999.123456789123456789','999999999999.123456789123456788',false],
    ['"0.2"\n"0.3"','0.5'],['0','"0"',false],['0','null',false],['1e3','1000',false],['1000','1e3',false],
    ['1,000','1000',false],['"1,000"','1000',false],['1\n""','1',false],[' 4','4',false],
    ['=1+1','2',false],['+3%','0.03',false],['00','0',false],['1234567890123','1234567890123',false],
    ['0.1234567891234567891','0.1234567891234567891',false]
  ];
  for(const [column,total,expected=true] of examples){
    const result=check(sum,{'a.csv':'amount\n'+column,'c.json':'{"total":'+total+'}'});
    assert.equal(result.valid,expected,column+' => '+total);
  }
});
test('rows and count compare data records, not physical lines, with explicit zero supported',()=>{
  const assertions='rows a.csv 2\ncount a.csv c.json.n\nunique a.csv.id\nenum a.csv.state hold done';
  const artifacts={'a.csv':'\uFEFF"id","state","note"\r\nx,done,"a,b"\r\n\r\ny,hold,"said ""yes""\r\nok"\r\n',
    'c.json':'{"n":2}'};
  assert(check(assertions,artifacts).valid);
  fails('count a.csv c.json.n',{...artifacts,'c.json':'{"n":"2"}'});
  fails('count a.csv c.json.n',{...artifacts,'c.json':'{"n":2.000000000000000001}'});
  assert(check('rows a.csv 0\ncount a.csv c.json.n',{'a.csv':'id,status\n','c.json':'{"n":0}'}).valid);
  fails('enum a.csv.state done',{'a.csv':'state\n'});
  fails('rows a.csv 0',{'a.csv':''});
});
test('malformed tables, ambiguous headers or identifiers fail without coercion',()=>{
  for(const text of ['id,id\nx,y',',id\ny,x','id, \nx,y','id, id\nx,y','id\nx\nx','id\nx\n""','id\n x',
    'id\n"x\t"','id\nx\n"y','id\n"x"x','id\nx""','id\nx,y','id,q\nx','other\nx']){
    fails('unique a.csv.id',{'a.csv':text});
  }
  assert(check('unique a.csv.id',{'a.csv':'id\n01\n1\nＡ\nA\na'}).valid);
  fails('enum a.csv.status pending paid',{'a.csv':'status\npending\nPAID'});
});
test('references allow many claims per id but require every edge and a unique, nonblank index',()=>{
  const rule='refs a.csv.src b.tsv.id';
  const artifacts={'a.csv':'claim,src\nx,X\ny,Y\nz,Y','b.tsv':'id\ttitle\nX\t"x\ty"\nY\twhy'};
  assert(check(rule,artifacts).valid);
  for(const wrong of ['id\nX','id\nX\nY\nY','id\nX\nY\n""','id\nX\ny','id\nX\nY ','id\nX\nY\n Y'])
    fails(rule,{...artifacts,'b.tsv':wrong});
  for(const claims of ['src','src\n""','src\nX;Y','src\nY\nx'])fails(rule,{...artifacts,'a.csv':claims});
});
const sources='secret preamble\n<<<SOURCE A>>>\r\n本季度回款 20 万元。\r\n<<<END SOURCE>>>\r\n'+
  'outside the source\n<<<SOURCE B>>>\nThe ledger says "paid".\nNext item\n<<<END SOURCE>>>';
const quoted={'a.csv':'src,excerpt\nA,本季度回款 20 万元\nB,"says ""paid"".\nNext item"'};
test('quote checks literal evidence in the stated block, never the instruction or other files',()=>{
  const rule='quote a.csv.excerpt a.csv.src';
  assert(check(rule,quoted,sources).valid);
  const misplaced={'a.csv':quoted['a.csv'].replace('A,本','B,本')};
  assert(check('quote a.csv.excerpt',misplaced,sources).valid);
  fails(rule,misplaced,sources);
  for(const text of ['本季度回款 21 万元','本季度回款20万元','secret preamble','outside the source','<<<SOURCE A>>>',
    '本季度','     abc  ','A'.repeat(513),'本季度.*万元','20 万元。The ledger'])
    fails(rule,{'a.csv':'src,excerpt\nA,'+text},sources);
  fails(rule,{'a.csv':'src,excerpt\nZ,本季度回款'},sources);
  fails(rule,{'a.csv':'src,excerpt\n'},sources);
});
test('missing, nested, repeated and oversized source blocks are unverifiable',()=>{
  for(const source of [undefined,'本季度回款 20 万元',sources+sources,
    '<<<SOURCE A>>>\n'+sources+'\n<<<END SOURCE>>>',sources+'\n<<<SOURCE dangling>>>',
    '<<<END SOURCE>>>\n'+sources,'<<<SOURCE empty>>>\n\n<<<END SOURCE>>>\n'+sources,
    sources.replace('本季度','<<<END SOURCE>>> unreliable\n本季度'),
    sources+' '.repeat(262145)]){
    const receipt=fails('quote a.csv.excerpt a.csv.src',quoted,source);
    assert.match(receipt.issues[0],/unavailable/);
  }
});
test('verification limits fail closed and do not expose private data, file names, or target labels',()=>{
  const cases=[
    ['enum c.json.secret private',{'c.json':'{"secret": "confidential"}'}],
    ['type c.json.secret number',{'c.json':'{"secret": confidential}'}],
    ['unique a.csv.secret',{'a.csv':'secret\nconfidential\nconfidential'}],
    ['type c.json.secret string',Object.create({'c.json':'{"secret":"confidential"}'})],
    ['refs a.csv.secret b.tsv.id',{}]
  ];
  for(const [rule,artifacts] of cases){
    assert.doesNotMatch(JSON.stringify(fails(rule,artifacts)),/confidential|secret|private|c\.json|a\.csv/);
  }
  const excessive=[
    ['rows a.csv 0',{'a.csv':'x'.repeat(262145)}],
    ['rows a.csv 1',{'a.csv':'id\n'+'a\n'.repeat(4097)}],
    ['rows a.csv 0',{'a.csv':Array.from({length:129},(_,i)=>'c'+i).join(',')}],
    ['type c.json.a array',{'c.json':'{"a":'+'['.repeat(32)+']'.repeat(32)+'}'}],
    ['quote a.csv.text',{'a.csv':'text\n'+'test\n'.repeat(200)},
      '<<<SOURCE one>>>\n'+'a'.repeat(200000)+'test\n<<<END SOURCE>>>']
  ];
  for(const [rule,artifacts,source] of excessive)assert.match(fails(rule,artifacts,source).issues[0],/unavailable/);
});
test('paired generated deliveries catch isolated faults even when the transport still passes',()=>{
  const {files,fields}=contract('a.csv(id,cents),c.json(rows,total)');
  const rules=parseRules('unique a.csv.id\ncount a.csv c.json.rows\nsum a.csv.cents c.json.total',files);
  for(let i=1;i<=36;i++){
    const n=4+i%7;
    const amounts=Array.from({length:n},(_,j)=>(j*497+i*53)%130-21);
    const total=amounts.reduce((a,b)=>a+b,0);
    for(const fault of ['clean','duplicate','count','sum']){
      const csv=amounts.map((v,j)=>'A'+(j===1&&fault==='duplicate'?0:j)+','+v).join('\n');
      const json=JSON.stringify({rows:n+(fault==='count'?1:0),total:total+(fault==='sum'?1:0)});
      const result=inspect('<<<FILE a.csv>>>\nid,cents\n'+csv+'\n<<<FILE c.json>>>\n'+json,files,fields);
      assert(result.valid);
      const outcome=verify(rules,result.artifacts);
      assert.equal(outcome.valid,fault==='clean');
      assert.equal(outcome.passed,fault==='clean'?3:2);
    }
  }
});
