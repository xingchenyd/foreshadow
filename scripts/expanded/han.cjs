'use strict';
// Offline passage selection. No model or answers, no chapter/session recall.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {createInterface}=require('node:readline');
const digest=value=>createHash('sha256').update(value).digest('hex');
const snapshots={t2:['cf5360985aa9fd51554920301c085f1a39da125bab29f91a5a9a6f675bb2f68c',3678],
  mm:['33196349beec3171646ecb3259c0ecf98d229ccbe58b59707f47f16883433591',100]};
const revision='1e1ba1b2fd245591fb7381aaa32b06503ac7afa2';
const oldHashes={'context-policy':'17adede8e2d5fdebef77172d0d3360fa089d54e16666a8c5224757cc17f5875c',
  'linked-passages':'18e0700b25440cb295342d78e5c3b84b4c6e32599cb8802bb8bbe156b07d7f73'};
const output=path.join(__dirname,'../../docs/han.json');
const sizes=[1800,5600];
const fields=['any','complete','recallPPM','coveragePPM','chars','bytes','positives','paragraphs'];
const columns=['queries','positives',...sizes.flatMap(b=>['before','after'].flatMap(side=>fields.map(k=>b+'.'+side+'.'+k)))];

function score({text,query,gold},reader,budget,index){
  const result=reader.selectEvidence({text,query,budget},index);
  let stop=0,whole=0,coverage=0,positives=0;
  for(const {offset,text:part} of result.spans){
    assert(offset>=stop&&part.length&&part.isWellFormed());
    stop=offset+part.length;
    assert.equal(text.slice(offset,stop),part);
  }
  assert(result.text.length<=budget);
  for(const [a,b] of gold){
    assert(a>=0&&b<=text.length&&b>a);
    let captured=0;
    for(const {offset,text:part} of result.spans)
      captured+=Math.max(0,Math.min(b,offset+part.length)-Math.max(a,offset));
    whole+=Number(captured===b-a);
    coverage+=captured/(b-a);
    positives+=captured;
  }
  return [Number(whole>0),whole,Math.round(1e6*whole/gold.length),Math.round(1e6*coverage/gold.length),
    result.text.length,Buffer.byteLength(JSON.stringify(result.spans)),positives,Number(!!result.paragraphs)];
}

function add(acc,values){
  assert(values.length===columns.length&&values.every(v=>Number.isSafeInteger(v)&&v>=0));
  for(let i=0;i<values.length;i++)acc[i]+=values[i];
}
const zero=()=>columns.map(()=>0);
async function run(name,split,before){
  const file=name+'-'+split+'.jsonl';
  const hash=createHash('sha256'),stream=fs.createReadStream(file);
  stream.on('data',chunk=>hash.update(chunk));
  const readers=[before,require('../../desktop/context-policy.cjs')];
  const groups=Array.from({length:32},zero);
  for await(const raw of createInterface({input:stream,crlfDelay:Infinity})){
    const row=JSON.parse(raw);
    const group=parseInt(digest(row.query).slice(0,2),16)%groups.length;
    const indexes=readers.map(m=>row.text.length>=32000?m.buildIndex(row.text):null);
    const values=sizes.flatMap(n=>readers.flatMap((m,i)=>score(row,m,n,indexes[i])));
    add(groups[group],[1,row.gold.length,...values]);
  }
  const sha=hash.digest('hex');
  if(split==='held')assert.equal(sha,snapshots[name][0]);
  return {sha,groups};
}

function count({groups}){
  const out=zero();
  assert.equal(groups.length,32);
  for(const group of groups){
    const obj=Object.fromEntries(columns.map((key,i)=>[key,group[i]]));
    for(const limit of sizes)for(const side of ['before','after']){
      const value=field=>obj[limit+'.'+side+'.'+field];
      assert(value('paragraphs')<=obj.queries&&value('any')<=obj.queries&&value('any')<=value('complete'));
      assert(value('complete')<=obj.positives&&value('positives')<=value('chars'));
      assert(value('chars')<=limit*obj.queries&&value('bytes')>=value('chars'));
      assert(value('recallPPM')<=value('coveragePPM')&&value('coveragePPM')<=1e6*obj.queries);
    }
    add(out,group);
  }
  return Object.fromEntries(columns.map((key,i)=>[key,out[i]]));
}

function finish(rows){
  const totals=Object.fromEntries(Object.entries(rows).map(([k,data])=>[k,count(data)]));
  for(const size of sizes){
    for(const [k,t] of Object.entries(totals)){
      const delta=f=>t[size+'.after.'+f]-t[size+'.before.'+f];
      console.log(k,size,t.queries,'any',t[size+'.before.any'],t[size+'.after.any'],
        'recall change (pp)',(delta('recallPPM')/t.queries/10000).toFixed(3),
        'coverage change (pp)',(delta('coveragePPM')/t.queries/10000).toFixed(3),
        'bytes',(100*delta('bytes')/t[size+'.before.bytes']).toFixed(3));
    }
  }
  const keep=sizes.every(size=>Object.entries(totals).every(([key,t])=>{
    const delta=f=>t[size+'.after.'+f]-t[size+'.before.'+f];
    return delta('any')>=(key==='t2'?.05:-.03)*t.queries&&
      delta('recallPPM')>=(key==='t2'?1:0)&&delta('coveragePPM')>=-20000*t.queries;
  }));
  return {revision,columns,rows,totals,keep};
}
async function main([cmd,prior,destination]){
  if(cmd==='--check'){
    const orig=JSON.parse(fs.readFileSync(output,'utf8'));
    for(const [key,[hash,n]] of Object.entries(snapshots)){
      assert.equal(orig.rows[key].sha,hash);
      assert.equal(orig.totals[key].queries,n);
    }
    assert.deepEqual(orig,finish(orig.rows));
    return;
  }
  assert(['--dev','--held'].includes(cmd)&&prior);
  for(const [name,hash] of Object.entries(oldHashes)){
    const src=fs.readFileSync(path.resolve(prior,name+'.cjs'),'utf8').replaceAll('\r','');
    assert.equal(digest(src),hash);
  }
  const previous=require(path.resolve(prior,'context-policy.cjs'));
  const rows={};
  for(const k of cmd==='--dev'?['t2']:Object.keys(snapshots))rows[k]=await run(k,cmd.slice(2),previous);
  const report=finish(rows);
  console.log('Pass criteria:',report.keep);
  if(cmd==='--held'&&destination)fs.writeFileSync(destination,JSON.stringify(report)+'\n',{flag:'wx'});
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1;});
