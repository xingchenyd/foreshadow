'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {prepareTurn}=require('../deliverables.cjs');
const {failure}=require('../table-tool.cjs');

const table={name:'sales.csv',text:'区,价格,units,SKU,备注\n南区,0.10,10,001,"A,B"\n北区,0.2,0,002,=1+2\n南区,-0.3,,003,备注\n北区,8.1,10,004,"""Q"""'};
const prepare=(file=table,provider='codex')=>prepareTurn([file],'',provider,'','Check sales');
function read(data=prepare()){
  return request=>JSON.parse(data.queryTable({id:'M1',...request}));
}

test('filters and ranks rows on exact visible fields, retaining ties, source lines and pagination',()=>{
  const query=read();
  const args={action:'rows',select:['区','units','SKU','备注'],orderBy:'Units',descending:true,limit:2};
  const page=query(args);
  assert.equal(page.matched,4);
  assert.deepEqual(page.fields,['source line','区','units','SKU','备注']);
  assert.deepEqual(page.data,[[2,'南区','10','001','A,B'],[5,'北区','10','004','"Q"']]);
  assert.equal(page.next,2);
  const more=query({...args,offset:page.next});
  assert(!('next' in more));
  assert.deepEqual(more.data,[[3,'北区','0','002','=1+2'],[4,'南区','','003','备注']]);
  for(const [op,n] of [['gt',0],['ge',2],['lt',1],['le',3],['eq',2],['ne',2]]){
    const result=query({action:'count',where:[{column:'units',op,value:'10'}]});
    assert.equal(result.matched,n);
    assert.equal(result.data[0][0],String(n));
  }
  const result=query({action:'count',where:[{column:'区',op:'contains',value:'区'},
    {column:'价格',op:'lt',value:'0.11'},{column:'SKU',op:'ne',value:'003'}]});
  assert.equal(result.matched,1);
});

test('stable numeric groups, empty totals, precise arithmetic and unambiguous labels',()=>{
  const query=read();
  assert.deepEqual(query({action:'sum',column:'价格',groupBy:'区'}).data,[['北区','8.3',2,2],['南区','-0.2',2,2]]);
  assert.deepEqual(query({action:'count',column:'units'}).data,[['3',3,4]]);
  assert.deepEqual(query({action:'count',groupBy:'区'}).data,[['南区','2',2,2],['北区','2',2,2]]);
  assert.equal(query({action:'distinct',column:'units'}).data[0][0],'2');
  assert.equal(query({action:'mean',column:'units'}).rounding,'nearest 0.000001');
  assert.equal(query({action:'mean',column:'units'}).data[0][0],'6.666667');
  assert.deepEqual(query({action:'max',column:'units',where:[{column:'units',op:'eq',value:''}]}).data,[[null,0,1]]);
  assert.equal(query({action:'median',column:'价格'}).data[0][0],'0.15');
  assert.equal(query({action:'median',column:'units'}).data[0][0],'10');
  assert.equal(query({action:'min',column:'价格'}).data[0][0],'-0.3');
  assert.equal(query({action:'max',column:'价格'}).data[0][0],'8.1');
  const exact=read(prepare({name:'table.tsv',text:'k\tamount\nA\t999999999999.999999\nB\t999999999999.999998'}));
  assert.equal(exact({action:'sum',column:'amount'}).data[0][0],'1999999999999.999997');
  const visible=read(prepare({name:'sheet.xlsx',text:'[工作表 Q1]\nA4=销量\tB4=区\nA5=1\tB5=西\nA6=3\tB6=东'}));
  const result=visible({action:'sum',column:'销量'});
  assert.equal(result.source,'visible cells');
  assert.equal(result.data[0][0],'4');
});

test('tables have no access to other paths, non-table files, truncated data, text formulas or permissive fallbacks',()=>{
  for(const file of [{...table,truncated:true},{...table,ocr:true},{...table,name:'table.md'},{...table,text:'x'.repeat(320001)}]){
    const inputs=prepare(file);
    assert.equal(inputs.queryTable,undefined);
    assert.doesNotMatch(inputs.instructions,/query_table/);
  }
  assert.equal(prepare(table,'agy').queryTable,undefined);
  for(const text of ['u,v\nx,13\ny','u,U\nx,13','u,v\n"multi\nline",6','u,v\nx,13\ny,=SUM(A1:A3)','u,v\nx,100\n合计,100']){
    const run=read(prepare({name:'report.csv',text}));
    assert.throws(()=>run({action:'sum',column:'v'}));
  }
  const query=read();
  for(const request of [{id:'M2'},{id:'sales.csv'},{action:'eval'},{path:'sales.csv'},{column:'secret'},
    {action:'sum',column:'SKU'},{where:[{column:'区',op:'like',value:'区'}]},
    {where:[{column:'区',op:'ge',value:'1'}]},{where:{}},{limit:41},{offset:-1},{limit:0},
    {select:['区']},{action:'rows',orderBy:'区'},{action:'rows',select:['SKU','sku']}]){
    assert.throws(()=>query({action:'count',...request}));
  }
  assert.doesNotMatch(failure(new Error('never disclose this message')),/never disclose/);
});

test('page bounds preserve UTF-16 and table reads spend the same per-turn budget as text',()=>{
  const data=prepare({name:'big.csv',text:'x,y\n'+('a,'+'🙂'.repeat(400)+'\n').repeat(60)});
  const query=read(data);
  const page=query({action:'rows',limit:40});
  assert.equal(page.total,60);
  assert.equal(page.next,3);
  assert(JSON.stringify(page).length<=3000);
  for(let i=0;i<59;i++)data.readMaterial({id:'M1',offset:0,length:1});
  assert.throws(()=>query({action:'count'}),/budget/);
  const next=read(prepare({name:'new.csv',text:'x,y\na,b'}));
  assert.equal(next({action:'count'}).matched,1);
});

test('high-precision exports retain signed values, exact threshold comparisons and unrounded group order',()=>{
  const query=read(prepare({name:'precise.csv',text:'region,amount\nA,0.000000000000000001\nA,0\nA,0\nB,0.000000000000000001\nB,0\nC,-0.000000001'}));
  assert.equal(query({action:'sum',column:'amount'}).data[0][0],'-0.000000000999999998');
  const means=query({action:'mean',column:'amount',groupBy:'region'});
  assert.equal(means.rounding,'nearest 0.000000000000000001');
  assert.deepEqual(means.data,[['B','0.000000000000000001',2,2],['A','0',3,3],['C','-0.000000001',1,1]]);
  const ties=read(prepare({name:'six.csv',text:'g,x\na,0.000001\na,0\na,0\nb,0.000001\nb,0\nb,0\nb,0\nc,0.000001\nc,0\nc,0\nc,0\nd,0.000002\nd,0\nd,0\nd,0\nd,0'}));
  const values=ties({action:'mean',column:'x',groupBy:'g'}).data;
  assert.deepEqual(values.map(r=>r[0]),['d','a','b','c']);
  assert(values.every(r=>r[1]==='0'));
  assert.equal(query({action:'count',where:[{column:'amount',op:'lt',value:'0.000000000000000001'}]}).matched,4);
  assert.equal(query({action:'max',column:'amount'}).data[0][0],'0.000000000000000001');
  const exact=read(prepare({name:'precise.tsv',text:'a\tb\nX\t-0.0000001\nY\t-0.0000002'}));
  assert.equal(exact({action:'median',column:'b'}).data[0][0],'-0.00000015');
  assert.throws(()=>query({action:'count',where:[{column:'amount',op:'le',value:'0.0000000000000000001'}]}));
});
