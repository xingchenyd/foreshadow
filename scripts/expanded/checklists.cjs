'use strict';
// Group existing questions for one source. No future turns or answer text
// enter either selector. Keep only question counts, offsets verified in situ.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const hash=s=>createHash('sha256').update(s).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(p));
const budgets=[3200,5880];
const baseline='fd90da4438ac761913830bab533ae76d18e3e203';
const digest='f1e55bd667e6a90202959f79771f89b63e8d6a41f9fb4e1ade224a229de7d39e';
const fields=['any','all','chars','matched'];
const columns=['queries',...budgets.flatMap(b=>['before','candidate'].flatMap(k=>fields.map(f=>b+'.'+k+'.'+f)))];
const archive=path.resolve(__dirname,'../../docs/checklists.json');

function collect(data,before,after){
  const rows={};
  for(const {key,documents,turns} of data.qasper){
    if(turns.length<2)continue;
    assert(!Object.hasOwn(rows,key)&&documents.length===1);
    const text=documents[0],goals=turns.slice(0,5);
    assert(text.length>12000&&text.length<=400000);
    const query='Check these points against the paper.\n'+goals.map((t,i)=>(i+1)+'. '+t.query).join('\n');
    const index=after.buildIndex(text);
    const row=rows[key]=[goals.length];
    for(const budget of budgets)for(const engine of [before,after]){
      const selection=engine.selectEvidence({text,query,budget},index);
      const {spans}=selection;
      let end=0,all=0,any=0;
      assert.equal(selection.text,spans.map(s=>s.text).join('\n\n'));
      assert(selection.text.length<=budget);
      for(const s of spans){
        assert(Number.isInteger(s.offset)&&s.offset>=end&&s.text);
        end=s.offset+s.text.length;
        assert.equal(s.text,text.slice(s.offset,end));
      }
      function matched([n,excerpt]){
        assert(n===0&&excerpt);
        return spans.some(s=>s.text.includes(excerpt));
      }
      for(const {references} of goals){
        assert(references.length&&references.every(r=>r.length));
        any+=Number(references.some(r=>r.some(matched)));
        all+=Number(references.some(r=>r.every(matched)));
      }
      row.push(any,all,selection.text.length,Number(!!selection.facets));
    }
  }
  return rows;
}
function recount(rows){
  const papers=Object.keys(rows).length;
  assert(papers>0);
  const out={papers,questions:0};
  const get=()=>({any:0,all:0,complete:0,chars:0,matched:0});
  for(const b of budgets)out[b]={before:get(),candidate:get()};
  for(const [id,row] of Object.entries(rows)){
    assert(/^[a-f0-9]{64}$/.test(id)&&row.length===columns.length);
    assert(row.every(n=>Number.isSafeInteger(n)&&n>=0));
    const n=row[0];assert(2<=n&&n<=5);
    out.questions+=n;
    let j=1;
    for(const b of budgets)for(const k of ['before','candidate']){
      const [any,all,chars,used]=row.slice(j,j+4);
      assert(any<=n&&all<=any&&chars>0&&chars<=b&&used<=Number(k==='candidate'));
      const t=out[b][k];
      t.any+=any;t.all+=all;t.complete+=Number(all===n);
      t.chars+=chars;t.matched+=used;
      if(k==='candidate'&&!used)assert.deepEqual(row.slice(j-4,j),row.slice(j,j+4));
      j+=4;
    }
  }
  for(const b of budgets){
    const {before:a,candidate:z}=out[b];
    out[b].passed=z.any>=a.any&&z.all>a.all&&z.complete>=a.complete&&z.chars<=1.01*a.chars;
  }
  out.minimum=out[5880].passed?(out[3200].passed?3200:5880):null;
  return out;
}
function main([mode,file,previous,output]){
  if(mode==='--check'){
    const data=read(archive);
    const evidence=read(path.resolve(__dirname,'../../docs/grounding.json'));
    assert.equal(data.baseline,baseline);
    assert.equal(data.sourceSHA256,evidence.sourceSHA256);
    assert.deepEqual(data.columns,columns);
    const ids=Object.entries(evidence.rows.qasper).filter(([,row])=>row[0]>=2);
    assert.deepEqual(Object.keys(data.rows).sort(),ids.map(([id])=>id).sort());
    for(const [id,row]of ids)assert.equal(data.rows[id][0],Math.min(row[0],5));
    assert.deepEqual(recount(data.rows),data.totals);
    console.log(data.totals);
    return;
  }
  assert(['--held','--train'].includes(mode)&&file&&previous);
  assert.equal(path.basename(file),mode.slice(2)+'.json');
  const raw=fs.readFileSync(file);
  assert.equal(hash(fs.readFileSync(previous,'utf8').replaceAll('\r','')),digest);
  const rows=collect(JSON.parse(raw),require(path.resolve(previous)),require('../../desktop/context-policy.cjs'));
  const totals=recount(rows);
  console.log(totals);
  if(output){
    assert.equal(mode,'--held');
    const data={baseline,sourceSHA256:hash(raw),columns,totals,rows};
    fs.writeFileSync(output,JSON.stringify(data)+'\n',{flag:'wx'});
  }
}
if(require.main===module)main(process.argv.slice(2));
module.exports={collect,recount};
