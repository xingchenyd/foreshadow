'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {cases}=require('./transfer-fixtures.cjs');
const delivery=require('../../desktop/delivery.cjs');
const execution=require('../../desktop/execution.cjs');
const tasks=cases();

test('transfer projects, split sizes, execution families and client boundaries',()=>{
  assert.equal(tasks.length,24);
  const inputs=tasks.map(({fixture,family,split,project})=>({fixture,family,split,project}));
  const digest=require('node:crypto').createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
  assert.equal(digest,'1952c75b63d0cfc2c4c46d8a44e69c9d042d0ea77ca4cbf0f5be4b619550c940');
  for(const property of [t=>t.project,t=>t.fixture.id,t=>t.fixture.text])
    assert.equal(new Set(tasks.map(property)).size,24);
  for(const family of ['audit','planning','research','engineering']){
    const group=tasks.filter(t=>t.family===family);
    assert.equal(group.filter(t=>t.split==='train').length,2);
    assert.equal(group.filter(t=>t.split==='test').length,4);
    assert.equal(group.filter(t=>t.minReads>0).length,1);
    for(const {fixture:f,minReads,split} of group){
      const fields=['id','files','text',...(minReads?['sources']:[])];
      assert.deepEqual(Object.keys(f).sort(),fields.sort());
      assert.deepEqual(f.files,['result.json']);
      assert.equal(execution.plan({provider:'codex',mode:'read-only'},
        {files:f.files,level:'auto'},f.text).category,family);
      assert(f.text.length>400&&f.text.length<=850);
      if(!minReads)continue;
      assert.equal(minReads,2);
      assert.equal(split,'test');
      assert.equal(Object.keys(f.sources).length,2);
      for(const [name,source] of Object.entries(f.sources)){
        assert.match(name,/^[a-z]+\.(txt|csv)$/);
        assert(f.text.includes('@'+name));
        assert(source.length>0&&!f.text.includes(source));
      }
    }
  }
});

const sum=xs=>xs.reduce((a,b)=>a+b,0);
const clock=n=>[Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':');
const span=(a,b,step=1)=>Array.from({length:Math.floor((b-a)/step)+1},(_,i)=>a+i*step);
const overlaps=(start,end,blocks)=>blocks.some(([a,b])=>a<end&&b>start);
const findPaths=(edges,seed)=>{
  const affected=new Set(seed);
  let prev=0;
  while(affected.size!==prev){
    prev=affected.size;
    for(const [id,parents] of Object.entries(edges))if([...parents].some(p=>affected.has(p)))affected.add(id);
  }
  return [...affected].sort();
};

// A second calculation checks the hand-scored keys with independent arithmetic,
// enumeration and graph traversal. No answer or grading code enters the fixture.
const solve={
  clinic(){
    const left={},short=[];
    let paid=0;
    for(const [id,day,n] of [['A','J1',26],['B','A1',46],['D','J1',25],['E','J2',18],['F','A1',4]]){
      const amount=Math.min(n,left[day]??45);
      if(amount<n)short.push(id);
      paid+=amount;left[day]=(left[day]??45)-amount;
    }
    return {paid,short};
  },
  harbor:()=>({fee:sum([11,5,6].map(x=>8+3*Math.ceil(x/5))),active:['H2','H3','H4']}),
  orchard(){
    const ceilings=[14,12,9],net=[14-3+6-1,10-2+7-1,13-4];
    return {due:7*sum(net.map((n,i)=>Math.min(n,ceilings[i]))),
      overflow:net.flatMap((n,i)=>n>ceilings[i]?['L'+(i+1)]:[])};
  },
  kiln(){
    const units=[9981-9960,10000+12-9981,47-12];
    return {units,charge:sum(units.map((n,i)=>n*[4,3,2][i]))};
  },
  expedition(){
    const crews=Object.entries({A:3,B:4,C:2,D:3});
    const days=sum(crews.map(pair=>pair[1]));
    const amounts=Object.fromEntries(crews.map(([name,n])=>[name,Math.floor(101*n/days)]));
    let left=101-sum(Object.values(amounts));
    for(const [name] of crews.sort((a,b)=>(101*b[1]%days)-(101*a[1]%days))){
      if(left--<=0)break;
      amounts[name]++;
    }
    return amounts;
  },
  theatre:()=>({paid:Math.min(80,88-30)+Math.min(90,93-2),orphan:['T3'],over:['B']}),
  museum(){
    const occupied=[[540,560],[605,630],[585,600],[640,670]];
    const t=span(540,720-35).find(x=>!overlaps(x,x+35,occupied));
    return {start:clock(t),end:clock(t+35)};
  },
  bakery(){
    const pending=[['R',0,8],['P',3,4],['Q',3,4],['S',7,2],['T',13,3]];
    let finish=0;
    const order=[];
    while(pending.length){
      const job=pending.filter(([,r])=>r<=finish).sort((a,b)=>a[2]-b[2]||a[0].localeCompare(b[0]))[0];
      pending.splice(pending.indexOf(job),1);order.push(job[0]);finish+=job[2];
    }
    return {order,finish};
  },
  consulate(){
    const east=[13*60,18*60,14*60,14*60+45].map(t=>t-330);
    const west=[210,480,360,390].map(t=>t+240);
    return {starts:span(0,1439,30).filter(t=>[east,west].every(([a,b,x,y])=>
      t>=a&&t+45<=b&&!overlaps(t,t+45,[[x,y]]))).map(clock)};
  },
  pressroom(){
    const durations={B:5,D:3,F:1,J:2,P:4,S:2,W:6};
    function finishTime({B,D,F,J,P,S,W}){
      const afterJ=J+Math.max(B,W);
      return F+Math.max(afterJ+S,P+Math.max(afterJ,B+D));
    }
    const finish=finishTime(durations);
    const critical=Object.keys(durations).filter(k=>finishTime({...durations,[k]:durations[k]+1})>finish);
    return {finish,critical};
  },
  lifeboat(){
    const prices={M:[1,1,3,2],N:[2,Infinity,1,2],P:[2,2,2,4]};
    const options=[];
    function walk(roster,cost){
      if(roster.length===4){options.push({roster,cost});return;}
      for(const [name,fees] of Object.entries(prices)){
        if(roster.at(-1)!==name&&roster.filter(x=>x===name).length<2)
          walk([...roster,name],cost+fees[roster.length]);
      }
    }
    walk([],0);
    return options.sort((a,b)=>a.cost-b.cost||a.roster.join('').localeCompare(b.roster.join('')))[0];
  },
  ferry(){
    const choices=[];
    for(const [r,dep,arr] of [['R1',480,540],['R2',505,552],['R3',515,565]])
      for(const [s,onward,end] of [['S2',565,665],['S3',585,680]])
        if(onward-arr>=12)choices.push({r,s,dep,end});
    const {r,s,end}=choices.sort((a,b)=>a.end-b.end||b.dep-a.dep)[0];
    return {legs:[r,s],arrival:clock(end)};
  },
  forest:()=>({corroborated:['C1','C2','C3'].filter(id=>['C1 C3','C2 C3','C2'].filter(s=>s.includes(id)).length>=2)}),
  atlas:()=>({wrong:['R1','R4'],unknown:['R3']}),
  observatory(){
    const result={supported:[],contradicted:[],uncertain:[]};
    [[9,12,n=>n<12],[12,12,n=>n<=12],[13,15,n=>n<13],[12,12,n=>n>12],[9,12,n=>n>=9],[13,15,n=>n>14]]
      .forEach(([a,b,f],i)=>result[f(a)!==f(b)?'uncertain':f(a)?'supported':'contradicted'].push('J'+(i+1)));
    return result;
  },
  archives(){
    const records=[['A',7,'FGHI'],['B',3,'FGJ'],['C',4,'HIK'],['D',1,'JK'],['E',2,'FIK'],['F',3,'GHJ']];
    const available=span(1,2**records.length-1).map(mask=>records.filter((r,i)=>mask&(1<<i)))
      .filter(set=>new Set(set.map(r=>r[2]).join('')).size===6)
      .map(set=>({records:set.map(r=>r[0]),price:sum(set.map(r=>r[1]))}));
    return available.sort((a,b)=>a.records.length-b.records.length||a.price-b.price||
      a.records.join('').localeCompare(b.records.join('')))[0];
  },
  council:()=>({sources:['E','E','C'],errors:['North','East','South'].filter((_,i)=>[8,9,9][i]!==[9,9,6][i])}),
  journal(){
    const unusable=findPaths({C:'A',D:'CB',F:'D',G:'E'},'A');
    const flagged=['BF','EG','C','AE','B'].flatMap((s,i)=>[...s].some(k=>unusable.includes(k))?['P'+(i+1)]:[]);
    return {unusable,flagged};
  },
  linker:()=>({rebuild:findPaths({M:'K',A:'M',V:'AP',S:'W'},'K')}),
  themes(){
    const result={scale:2,dark:true,size:8,sync:true};
    for(const layer of [{scale:0,size:null,dark:false},{size:4,sync:null}])
      for(const [name,value] of Object.entries(layer)){
        if(value===null)delete result[name];
        else result[name]=value;
      }
    return result;
  },
  gateway(){
    const cases={R:{count:2,tag:'z'},S:{count:true,tag:'x'},T:{count:10,tag:'a',retry:false},U:{count:0,tag:'a'},
      V:{count:5,tag:''},W:{count:3,tag:'ok',old:0},X:{count:7,tag:'b',retry:null}};
    const reject=Object.keys(cases).filter(k=>{
      const {count,tag,retry,...extra}=cases[k];
      return !Number.isInteger(count)||count<1||count>10||!tag||
        retry!==undefined&&typeof retry!=='boolean'||Object.keys(extra).length;
    });
    return {reject,accepted:Object.keys(cases).length-reject.length};
  },
  cache(){
    const final=[],evicted=[];
    let misses=0;
    for(const op of 'A B C A D -C B D E -A B C D'.split(' ')){
      const key=op.at(-1),i=final.indexOf(key);
      if(i!==-1)final.splice(i,1);
      if(op.startsWith('-'))continue;
      if(i===-1)misses++;
      final.unshift(key);
      if(final.length>3)evicted.push(final.pop());
    }
    return {misses,evicted,final};
  },
  migration(){
    const needs={A:'L',B:'A',C:'BD',D:'L',E:'F',F:'E',G:'EC',H:'D'};
    const rounds=[],done=new Set(['L']);
    for(;;){
      const next=Object.keys(needs).filter(k=>!done.has(k)&&[...needs[k]].every(t=>done.has(t)));
      if(!next.length)break;
      rounds.push(next);
      next.forEach(k=>done.add(k));
    }
    return {rounds,blocked:Object.keys(needs).filter(k=>!done.has(k))};
  },
  editor(){
    const excess=[],missing=[];
    for(const [id,bits] of Object.entries({H:'1010',J:'1110',K:'1001',M:'0010',N:'0011',P:'1101'})){
      const [active,suspended,paid,trial]=[...bits].map(x=>x==='1');
      const policy=active&&!suspended&&(paid||trial);
      const actual=(active&&paid)||(trial&&!suspended&&paid);
      if(actual!==policy)(actual?excess:missing).push(id);
    }
    return {missing,excess};
  }
};

for(const {project,fixture,accept,content,minReads} of tasks){
  test('transfer grade '+project+' separates correctness, evidence and transport',()=>{
    const answer=solve[project]();
    const wrap=raw=>delivery.inspect('<<<FILE result.json>>>\n'+raw,fixture.files);
    const good=wrap(JSON.stringify(answer,null,2));
    assert(content(good));
    assert(accept(good,minReads));
    const names=Object.keys(fixture.sources??{});
    assert(accept(good,new Set(names)));
    if(minReads){
      assert(!accept(good,minReads-1));
      assert(!accept(good,[names[0],names[0]]));
    }
    const prefix=delivery.inspect('comment\n<<<FILE result.json>>>\n'+JSON.stringify(answer),fixture.files);
    assert(content(prefix)&&!accept(prefix,minReads));
    const wrong={...answer};
    const k=Object.keys(wrong)[0],v=wrong[k];
    wrong[k]=Array.isArray(v)?v.slice(1):typeof v==='number'?v+1:'altered';
    const mismatch=wrap(JSON.stringify(wrong));
    assert(mismatch.valid&&!content(mismatch)&&!accept(mismatch,minReads));
    const duplicated=wrap('{"'+k+'":null,'+JSON.stringify(answer).slice(1));
    assert(duplicated.valid&&!content(duplicated));
    assert(!content(wrap(JSON.stringify({...answer,irrelevant:true}))));
    assert(!content(wrap('{"')));
    assert(!accept(null,minReads));
  });
}
