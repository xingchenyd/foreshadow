'use strict';
// Compare retrieval only. No conversation, title, date, question or answer is
// exported. Do not use a recording as an instruction or execute any of it.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {conversation,serialize}=require('./history.cjs');
const oldResults=require('../../docs/history-routing.json');
const hash=d=>createHash('sha256').update(d).digest('hex');
const baseline='d2b5d4bfbb60afbb07a6d1cc9a4bc4a1985e1a50967e34e6881b178150144317';
const pin='79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4';

function locomo(row,History){
  const session=new History(), d=row.conversation, positions=[];
  const keys=Object.keys(d).filter(k=>/^session_[0-9]+$/.test(k))
    .sort((a,b)=>Number(a.slice(8))-Number(b.slice(8)));
  for(const k of keys){
    const messages=d[k];
    const plain=m=>d[k+'_date_time']+' | '+m.speaker+': '+m.text;
    for(let j=0;j<messages.length;j++){
      let user,reply;
      if(messages[j].speaker===d.speaker_a){
        user=messages[j];
        if(messages[j+1]?.speaker===d.speaker_b)reply=messages[++j];
      }else reply=messages[j];
      session.remember(session.live,user?plain(user):'',reply?plain(reply):'');
      positions.push([user?.dia_id,reply?.dia_id]);
    }
  }
  assert.equal(session.count,positions.length);
  return {session,positions};
}
function inspect({session,positions},question){
  const view=session.focus(question);
  const visible=positions.slice(positions.length-view.history.length).flat().filter(Boolean);
  const found=new Set(visible), whole=new Set(visible);
  assert(view.excerpts.length<=6);
  assert(view.excerpts.reduce((n,e)=>n+e.content.length,0)<=6000);
  for(const hit of view.excerpts){
    const id=positions[hit.turn-1][hit.part==='answer'?1:0];
    found.add(id);
    if(!hit.offset&&hit.content.length===hit.totalChars)whole.add(id);
  }
  const chars=serialize(view).length;
  return ids=>({chars,messages:ids.filter(id=>found.has(id)).length,complete:ids.filter(id=>whole.has(id)).length});
}
function compare(previous,current,sources){
  const out=[];
  const read=(name,h)=>{
    const b=fs.readFileSync(path.join(sources,name));assert.equal(hash(b),h);return JSON.parse(b);
  };
  const lc=read('locomo10.json',pin).sort((a,b)=>hash('fs-topic/'+a.sample_id).localeCompare(hash('fs-topic/'+b.sample_id)));
  assert.equal(lc.length,10);
  for(const [i,r] of lc.entries()){
    const group=i<3?'dev':'held';
    const base=locomo(r,previous),next=locomo(r,current);
    const ids=new Set(base.positions.flat().filter(Boolean));
    const items=[];
    for(const qa of r.qa){
      if(qa.category===5||!qa.evidence?.length||!qa.evidence.every(id=>ids.has(id)))continue;
      const a=inspect(base,qa.question),b=inspect(next,qa.question);
      const labels=[...new Set(qa.evidence)];
      items.push({labels:labels.length,base:a(labels),next:b(labels)});
    }
    out.push({set:'LoCoMo',group,i,items});
  }
  const lm=read('longmem.json',oldResults.pin);
  for(const {i,group,on} of oldResults.rows){
    const r=lm[i];
    const a=inspect(conversation(r,previous),r.question);
    const b=inspect(conversation(r,current),r.question);
    const labels=[];
    for(const [s,msgs] of r.haystack_sessions.entries()){
      for(const [j,m] of msgs.entries())if(m.has_answer===true)labels.push(s+'/'+j);
    }
    const base=a(labels);
    assert.deepEqual(base,on);
    out.push({set:'LongMemEval',group,i,items:[{labels:labels.length,base,next:b(labels)}]});
  }
  return out;
}
function totals(rows){
  assert.equal(rows.length,480);
  assert.equal(new Set(rows.map(r=>r.set+r.i)).size,480);
  const counts={};
  for(const {set,group,items} of rows){
    assert(['LoCoMo','LongMemEval'].includes(set)&&['dev','held','live'].includes(group));
    const key=set+'/'+group;
    for(const {labels,base,next} of items){
      for(const [arm,values] of Object.entries({base,next})){
        const stats=counts[key+'/'+arm]??={n:0,all:0,complete:0,any:0,labels:0,matched:0,chars:0};
        const {chars,messages,complete}=values;
        for(const n of [labels,chars,messages,complete])assert(Number.isSafeInteger(n)&&n>=0);
        assert(chars>0&&labels>0&&labels>=messages&&messages>=complete);
        stats.n++;stats.labels+=labels;stats.chars+=chars;stats.matched+=messages;
        if(messages>0)stats.any++;
        if(messages===labels)stats.all++;
        if(complete===labels)stats.complete++;
      }
    }
  }
  assert.equal(counts['LoCoMo/dev/base'].n,498);
  for(const [group,n] of [['dev',127],['held',321],['live',22]])assert.equal(counts['LongMemEval/'+group+'/base'].n,n);
  const accepted=['LoCoMo','LongMemEval'].every(set=>{
    const a=counts[set+'/held/base'],b=counts[set+'/held/next'];
    return (b.complete-a.complete)/a.n>=(set==='LoCoMo' ? .03 : -.01)&&
      (b.matched-a.matched)/a.labels>=-.01&&b.chars<=1.04*a.chars;
  });
  return {counts,accepted};
}
if(process.argv[2]==='--check'){
  const record=require('../../docs/recall.json');
  assert.equal(record.pin,pin);assert.equal(record.baseline,baseline);
  assert.deepEqual(totals(record.rows),record.summary);
  console.table(record.summary.counts);console.log('Accepted',record.summary.accepted);
}else{
  assert(process.argv[2]&&process.argv[3],'Expected <previous-desktop-directory> <private-datasets>');
  const file=path.resolve(process.argv[2],'context.cjs');
  assert.equal(hash(fs.readFileSync(file,'utf8').replaceAll('\r','')),baseline);
  const rows=compare(require(file).SessionHistory,require('../../desktop/context.cjs').SessionHistory,process.argv[3]);
  const summary=totals(rows);
  fs.writeFileSync('recall.json',JSON.stringify({pin,baseline,rows,summary})+'\n',{flag:'wx'});
  console.table(summary.counts);console.log('Accepted',summary.accepted);
}
