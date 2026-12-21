'use strict';
// Evidence only. No account, model, or remote service needed.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const baseline='45bb773091caa9ff3f8ee8c7b0d322e13c74cfb3';
const kinds=['comparison','inference','temporal'];
const normalize=s=>s.trim().replace(/\s+/gu,' ');
const sha=data=>createHash('sha256').update(data).digest('hex');
const released=path.resolve(__dirname,'../../docs/news.json');
const methods=['ordinary','perFile','together'];
const columns=['id','kind','facts','length','pooled',...methods.flatMap(m=>['matched','excerptChars','promptBytes'].map(x=>m+'.'+x))];

function verifyPrevious(){
  const dir=path.resolve('old-agent/desktop');
  const hash=createHash('sha256');
  for(const file of fs.readdirSync(dir).filter(k=>k.endsWith('.cjs')).sort())
    hash.update(file).update(fs.readFileSync(path.join(dir,file),'utf8').replaceAll('\r',''));
  assert.equal(hash.digest('hex'),'fdf5668a3b0873235283ca9b450e1b231465e1c83690bcc287820f0c3b437dc0');
  return require(path.join(dir,'anticipation.cjs'));
}

async function preview(items,query,implementation) {
  const {prepareTurn}=require('../../desktop/deliverables.cjs');
  const data=prepareTurn(items,'','codex',null,query,true);
  const original=query+data.instructions;
  const opening=data.attachments.map((a,i)=>{
    const {text}=items[i];
    const spans=[text.slice(0,a.included)];
    if(a.focus)spans.push(text.slice(a.focus.offset,a.focus.offset+a.focus.chars));
    return spans;
  });
  const start={spans:opening,prompt:original};
  if(!implementation)return start;
  const p=new implementation.Planner({
    inputs:{query,...data},history:[],signal:new AbortController().signal,
    task:{provider:'codex',model:'gpt-6.3-astra',status:'completed',messages:[]}
  });
  const out=await p.prepare(original);
  if(!out)return start;
  const spans=p.excerpts.map((s,i)=>{
    const {text}=items[i];
    if(!s)return [text];
    const parsed=JSON.parse(s);
    assert.equal(parsed.id,'M'+(i+1));
    let last=0;
    return parsed.spans.map(v=>{
      assert(v.offset>=last&&text.startsWith(v.text,v.offset)&&v.text.length&&v.text.isWellFormed());
      last=v.offset+v.text.length;
      return v.text;
    });
  });
  assert.equal(spans.length,items.length);
  return {spans,prompt:out.prompt,pooled:p.trace.policy.reason==='collection'};
}

async function replay({cases,docs},previous){
  const current=require('../../desktop/anticipation.cjs');
  const rows=[];
  for(const {id,q,docs:ids,facts,kind} of cases){
    const items=ids.map((k,i)=>({name:'source-'+(i+1)+'.md',text:docs[k]}));
    const row=[id,kind,facts.length,items.reduce((a,d)=>a+d.text.length,0),0];
    for(const implementation of [null,previous,current]){
      const {spans,prompt,pooled}=await preview(items,q,implementation);
      if(pooled)row[4]=1;
      const matching=facts.filter(([k,body])=>spans[k].some(s=>normalize(s).includes(body)));
      row.push(matching.length,spans.flat().reduce((a,s)=>a+s.length,0),Buffer.byteLength(prompt));
    }
    rows.push(row);
  }
  return rows;
}

function recount(rows){
  const result={};
  let prior=-1;
  for(const row of rows){
    const [id,kind,facts,length,pooled]=row;
    assert.equal(row.length,columns.length);
    assert(kinds.includes(kind)&&row.every((n,i)=>i===1||Number.isSafeInteger(n)&&n>=0));
    assert(id>prior&&id<2556&&facts>=2&&facts<=4&&pooled<=1);
    prior=id;
    for(const group of ['all',kind]){
      const total=result[group]??={questions:0,pooled:0,facts:0,length:0};
      total.questions++;total.pooled+=pooled;total.facts+=facts;total.length+=length;
      for(const [i,method] of methods.entries()){
        const t=total[method]??={complete:0,any:0,matched:0,excerptChars:0,promptBytes:0};
        const [matched,chars,bytes]=row.slice(5+3*i);
        assert(matched<=facts&&chars>0&&chars<=length&&bytes>=chars);
        t.complete+=Number(matched===facts);
        t.any+=Number(matched>0);
        t.matched+=matched;t.excerptChars+=chars;t.promptBytes+=bytes;
      }
    }
  }
  return result;
}

function accept({all:{ordinary,perFile,together}}){
  return [ordinary,perFile].every(m=>m.complete<together.complete&&m.matched<together.matched&&m.promptBytes>=together.promptBytes);
}

async function main(){
  const mode=process.argv[2];
  if(mode==='--check'){
    const data=JSON.parse(fs.readFileSync(released));
    assert.equal(data.baseline,baseline);
    assert.equal(data.rows.length,849);
    assert.deepEqual(data.columns,columns);
    assert.equal(data.digest,sha(JSON.stringify(data.rows)));
    assert.deepEqual(data.totals,recount(data.rows));
    assert.equal(data.accepted,accept(data.totals));
    console.log(data.totals.all);
    return;
  }
  assert(['--train','--held'].includes(mode));
  const source=fs.readFileSync(mode==='--train'?'news.train.json':'news.test.json');
  const rows=await replay(JSON.parse(source),verifyPrevious());
  const totals=recount(rows);
  const accepted=accept(totals);
  console.log(totals.all,accepted);
  if(mode==='--held'){
    assert.equal(rows.length,849);
    fs.writeFileSync('news.json',JSON.stringify({baseline,source:sha(source),columns,rows,digest:sha(JSON.stringify(rows)),totals,accepted})+'\n',{flag:'wx'});
  }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={recount,accept};
