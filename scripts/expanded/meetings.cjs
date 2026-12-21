'use strict';
// Query-based meeting retrieval. The gold spans are used for scoring only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const sum=a=>a.reduce((s,x)=>s+x,0);
const sha=x=>createHash('sha256').update(x).digest('hex');
const source={
  train:'55964a968e4b4c1c9da2434678f213f3b70c0c3d3cf609f5cd4ecd44cc8d2427',
  val:'fc7444e241bdbe6997c01720d07f1a58b7357284acb73f909766e5a4700db49f'
};
const archive=path.join(__dirname,'../../docs/meetings.json');
const budgets=[3200,5880];
const columns=['gold','regions',...budgets.flatMap(b=>['before','candidate'].flatMap(w=>
  ['chars','intersection','touched','spans','used'].map(m=>[b,w,m].join('.'))))];

function regions(pairs,offsets){
  const merged=[];
  for(const [i,j]of pairs.map(p=>p.map(Number)).sort((a,b)=>a[0]-b[0])){
    assert(Number.isSafeInteger(i)&&Number.isSafeInteger(j)&&i>=0&&i<=j&&j+1<offsets.length);
    const a=offsets[i],b=offsets[j+1]-1;
    if(merged.length&&merged.at(-1)[1]>a)merged.at(-1)[1]=Math.max(merged.at(-1)[1],b);
    else merged.push([a,b]);
  }
  assert(merged.length);
  return merged;
}
function measure(text,limit,spans,labels){
  let end=0,chars=0,hit=0;
  const touched=new Set();
  for(const s of spans){
    assert(Number.isInteger(s.offset)&&s.offset>=end&&s.text);
    end=s.offset+s.text.length;
    assert.equal(text.slice(s.offset,end),s.text);
    chars+=s.text.length;
    for(const label of labels){
      const overlap=Math.max(0,Math.min(label[1],end)-Math.max(label[0],s.offset));
      if(overlap){touched.add(label);hit+=overlap;}
    }
  }
  assert(chars+2*Math.max(0,spans.length-1)<=limit);
  return [chars,hit,touched.size,spans.length];
}
function collect(split){
  const {buildIndex,selectEvidence}=require('../../desktop/context-policy.cjs');
  const {selectTranscript}=require('../../desktop/transcript.cjs');
  const bytes=fs.readFileSync(split+'.jsonl');
  assert.equal(sha(bytes),source[split]);
  const meetings=bytes.toString('utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s));
  assert.equal(meetings.length,split==='val'?35:162);
  const result={};
  for(const [i,m] of meetings.entries()){
    const lines=m.meeting_transcripts.map(u=>u.speaker+': '+u.content);
    const text=lines.join('\n');
    if(text.length<=27000||text.length>400000)continue;
    const offsets=[0];
    for(const line of lines)offsets.push(offsets.at(-1)+line.length+1);
    const index=buildIndex(text);
    for(const [j,q]of m.specific_query_list.entries()){
      const labels=regions(q.relevant_text_span,offsets);
      const row=[sum(labels.map(([a,z])=>z-a)),labels.length];
      for(const budget of budgets){
        const input={text,query:q.query,budget};
        const old=selectEvidence(input,index);
        const selected=selectTranscript(input,index);
        if(selected)assert.deepEqual(selected,selectTranscript(input));
        row.push(...measure(text,budget,old.spans,labels),0);
        row.push(...measure(text,budget,(selected||old).spans,labels),Number(!!selected));
      }
      result[i+'-'+j]=row;
    }
  }
  return result;
}

const fresh=()=>({precision:0,recall:0,f1:0,all:0,chars:0,hits:0,used:0});
function recount(rows){
  const totals={queries:Object.keys(rows).length,meetings:new Set(Object.keys(rows).map(x=>x.split('-')[0])).size};
  assert(totals.queries>0&&totals.meetings>1);
  for(const b of budgets)totals[b]={before:fresh(),candidate:fresh()};
  for(const [id,row]of Object.entries(rows)){
    assert(/^\d+-\d+$/.test(id)&&Array.isArray(row)&&row.length===columns.length);
    assert(row.every(n=>Number.isSafeInteger(n)&&n>=0));
    const [gold,regions]=row;
    assert(gold>0&&gold<=400000&&regions>0);
    let j=2;
    for(const b of budgets)for(const k of ['before','candidate']){
      const [chars,hit,touched,spans,used]=row.slice(j,j+5);
      assert(chars>0&&spans>0&&chars+2*(spans-1)<=b&&hit<=chars&&hit<=gold);
      assert(touched<=regions&&!!hit===!!touched&&used<=Number(k==='candidate'));
      if(k==='candidate'&&!used)assert.deepEqual(row.slice(j-5,j),row.slice(j,j+5));
      const t=totals[b][k];
      t.precision+=hit/chars;t.recall+=hit/gold;t.f1+=2*hit/(chars+gold);
      t.all+=Number(touched===regions);
      t.chars+=chars;t.hits+=hit;t.used+=used;
      j+=5;
    }
  }
  for(const b of budgets){
    const {before:a,candidate:z}=totals[b];
    for(const t of [a,z])for(const k of ['precision','recall','f1'])t[k]=+(100*t[k]/totals.queries).toFixed(5);
    totals[b].passed=z.f1>=a.f1+1&&z.recall>a.recall&&z.precision>a.precision&&
      z.all>=a.all-.02*totals.queries&&z.chars<=1.02*a.chars;
  }
  totals.passed=budgets.every(b=>totals[b].passed);
  return totals;
}
function main([mode,out]){
  if(mode==='--check'){
    const value=JSON.parse(fs.readFileSync(archive));
    assert.equal(value.source,source.val);
    assert.deepEqual(columns,value.columns);
    assert.deepEqual(value.totals,recount(value.rows));
    console.log(value.totals);
    return;
  }
  assert(mode==='--train'||mode==='--val');
  const rows=collect(mode.slice(2)),totals=recount(rows);
  console.log(totals);
  if(out){
    assert(mode==='--val');
    fs.writeFileSync(out,JSON.stringify({source:source.val,columns,totals,rows})+'\n',{flag:'wx'});
  }
}
if(require.main===module)main(process.argv.slice(2));
module.exports={regions,measure,collect,recount};
