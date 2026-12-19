'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createInterface}=require('node:readline');
const {createHash}=require('node:crypto');
const baseline='c2ef05d551172750aa4865d42c89fe5441dc2a89';
const report=path.join(__dirname,'../../docs/linked.json');
const sizes={distractor:[1600,2400],hotpotqa:[3500,5600],'2wikimqa':[3500,5600],musique:[3500,5600]};
const normalize=s=>s.trim().replace(/\s+/g,' ').toLowerCase();
const sourceHash='32ff8bb6190a8aef7069d108990cd2fd5dc69c34ff1339bcf3a193066e7fb02c';

function score(policy,item,budget) {
  const {text,query,targets,suite,answers}=item;
  const index=text.length>=32000?policy.buildIndex(text):undefined;
  const {spans,linked}=policy.selectEvidence({text,query,budget},index);
  let last=0,chars=0;
  const windows=spans.map(({offset,text:part})=>{
    assert(part&&offset>=last&&text.startsWith(part,offset));
    chars+=part.length;
    last=offset+part.length;
    return [offset,last];
  });
  assert(chars+Math.max(0,spans.length-1)*2<=budget);
  const hits=targets.filter(choices=>choices.some(([lo,hi])=>{
    assert(lo>=0&&hi>lo&&hi<=text.length);
    // LongBench used another Wikipedia revision, so only measure source
    // coverage there. Headings on their own never count as body text.
    const needed=suite==='distractor'?hi-lo:Math.min(80,hi-lo);
    return windows.some(([a,b])=>Math.min(hi,b)-Math.max(lo,a)>=needed);
  })).length;
  const relevant=answers.map(normalize).filter(s=>s.length>=3&&!['yes','no'].includes(s));
  const appears=where=>relevant.some(alias=>normalize(where).includes(alias));
  const available=relevant.length&&appears(text);
  const found=available&&spans.some(s=>appears(s.text));
  return {hits,chars,linked:+!!linked,available:+available,found:+found,bytes:Buffer.byteLength(JSON.stringify(spans))};
}

function sum(rows){
  const t={cases:0,targets:0,eligible:0,used:0,better:0,worse:0};
  for(const [signature,totals] of Object.entries(rows)){
    const [count,old,now,linked]=signature.split('/').map(Number);
    assert([count,old,now,linked].every(Number.isSafeInteger)&&count>0&&old>=0&&now>=0&&old<=count&&now<=count&&linked<=1);
    const [n,eligible,c1,c2,b1,b2,a1,a2]=totals;
    assert(totals.length===8&&totals.every(x=>x>=0&&Number.isSafeInteger(x)));
    assert(n>0&&eligible<=n&&a1<=eligible&&a2<=eligible&&b1>=c1&&b2>=c2);
    if(!linked)assert(old===now&&a1===a2&&c1===c2&&b1===b2);
    t.cases+=n;t.targets+=count*n;t.eligible+=eligible;t.used+=linked*n;
    if(old<count&&now===count)t.better+=n;
    if(old===count&&now<count)t.worse+=n;
    for(const [key,hits,chars,bytes,literal] of [['before',old,c1,b1,a1],['after',now,c2,b2,a2]]){
      const col=t[key]??={all:0,any:0,hits:0,chars:0,bytes:0,literal:0};
      col.all+=n*Number(hits===count);
      col.any+=n*Number(hits>0);
      col.hits+=hits*n;col.chars+=chars;col.bytes+=bytes;col.literal+=literal;
    }
  }
  return t;
}

function decision(totals){
  const markdown=sizes.distractor.every(b=>{
    const {before,after,cases}=totals['distractor/'+b];
    return after.all>before.all&&after.any>=before.any-cases*.01&&after.bytes<=before.bytes;
  });
  if(!totals['hotpotqa/3500'])return {markdown};
  const numbered=sizes.hotpotqa.every(b=>{
    const all=['hotpotqa','2wikimqa','musique'].map(s=>totals[s+'/'+b]);
    const gain=(k)=>all.reduce((n,r)=>n+r.after[k]-r.before[k],0);
    return all.filter(r=>r.after.all>r.before.all).length>=2&&gain('all')>0&&
      gain('literal')>=-.02*all.reduce((n,r)=>n+r.eligible,0);
  });
  return {markdown,numbered};
}

async function evaluate(mode) {
  const old=path.resolve('old-policy.cjs');
  assert.equal(createHash('sha256').update(fs.readFileSync(old,'utf8').replaceAll('\r','')).digest('hex'),sourceHash);
  const before=require(old),after=require('../../desktop/context-policy.cjs');
  const stream=fs.createReadStream('linked-'+mode+'.jsonl');
  const raw=createHash('sha256'),result=createHash('sha256');
  const bins={};
  const reader=createInterface({input:stream,crlfDelay:Infinity});
  for await(const line of reader){
    raw.update(line+'\n');
    const item=JSON.parse(line);
    for(const budget of sizes[item.suite]){
      const key=item.suite+'/'+budget;
      const a=score(before,item,budget),b=score(after,item,budget);
      const row=[1,a.available,a.chars,b.chars,a.bytes,b.bytes,a.found,b.found];
      const group=[item.targets.length,a.hits,b.hits,b.linked].join('/');
      const bucket=(bins[key]??={})[group]??=row.map(()=>0);
      row.forEach((v,i)=>bucket[i]+=v);
      result.update(JSON.stringify([item.id,key,group,row])+'\n');
    }
  }
  const totals=Object.fromEntries(Object.entries(bins).map(([k,rows])=>[k,sum(rows)]));
  return {baseline,input:raw.digest('hex'),result:result.digest('hex'),bins,totals,accepted:decision(totals)};
}

async function main(){
  const mode=process.argv[2];
  assert(['--check','--train','--held'].includes(mode));
  const data=mode==='--check'?JSON.parse(fs.readFileSync(report)):await evaluate(mode.slice(2));
  assert.equal(data.baseline,baseline);
  if(mode!=='--train'){
    const counts={distractor:7204,hotpotqa:200,'2wikimqa':200,musique:199};
    for(const [suite,n] of Object.entries(counts))for(const b of sizes[suite]){
      const key=suite+'/'+b;
      const t=sum(data.bins[key]);
      assert.equal(t.cases,n);
      assert.deepEqual(t,data.totals[key]);
    }
  }
  for(const [name,t] of Object.entries(data.totals))
    console.log(name,t.cases,'used',t.used,'all',t.before.all,t.after.all,'any',t.before.any,t.after.any,
      'literal',t.before.literal,t.after.literal,'of',t.eligible,'bytes',t.before.bytes,t.after.bytes);
  assert.deepEqual(data.accepted,decision(data.totals));
  console.log(data.accepted);
  if(mode==='--held')fs.writeFileSync('linked.json',JSON.stringify(data)+'\n',{flag:'wx'});
}
main().catch(e=>{console.error(e);process.exitCode=1;});
