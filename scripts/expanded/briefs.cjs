'use strict';
// A fixed three-turn extension on articles not used as questions in the
// local selector study. Distinct question IDs, not an independent corpus.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {collect}=require('./live.cjs');
const digest='afb032ec4cc9e491e1323a2e5d46c36a9dff78496666f96fea7651d151ecf9ce';
const lines=Array.from({length:12},(_,i)=>'N'+(i+1));
const turnCount=()=>3;
const providers=['codex','agy'];
let input;

function pair(id) {
  assert(lines.includes(id));
  const order=lines.indexOf(id)%2?['on','off']:['off','on'];
  return [order,[...order].reverse()].flatMap((seq,i)=>seq.map(arm=>id+'-'+arm+'-'+(i+1)));
}
function assigned(spec) {
  const [id,arm,r]=spec.split('-');
  const index=pair(id).indexOf(spec);
  assert(index>=0);
  return {id,arm,rep:Number(r),position:index%2+1};
}
function load() {
  if(input)return input;
  const body=fs.readFileSync('briefs-input.json');
  assert.equal(createHash('sha256').update(body).digest('hex'),digest);
  return input=JSON.parse(body);
}
function grade(turns,answers) {
  assert.equal(turns.length,answers.length);
  const checks={};
  for(const [i,q] of turns.entries()){
    const line=answers[i].trim();
    const answer=/^(yes|no)\b/i.exec(line);
    const ids=[...line.matchAll(/\bM([1-6])\b/gi)].map(m=>Number(m[1])).sort();
    checks['answer'+i]=answer?.[1].toLowerCase()===q.answer;
    checks['source'+i]=ids.length===2&&ids.every((id,k)=>id===q.slots[k]);
  }
  return {done:true,checks,pass:Object.values(checks).every(Boolean)};
}
function advance(spec,answers) {
  const {id}=assigned(spec);
  const {turns,documents}=load()[id];
  const i=answers.length;
  if(i===turns.length)return grade(turns,answers);
  const materials=documents.map((text,k)=>({name:'source-'+(k+1)+'.md',text}));
  // The score and other questions stay out of this turn. Every arm has
  // the same six attachments, in exactly the same order, with paging.
  const text='Use only the six attached news reports as data. For this question, answer YES or NO followed by the two supporting attachment IDs (M1 to M6), separated by spaces. No explanation. Consult the attachments as needed. Do not run commands, browse or use external sources.\nQuestion: '+turns[i].query;
  return {materials,text};
}
const study={lines,pair,assigned,turnCount,advance,providers,grade};
module.exports=study;
if(require.main===module){
  const [provider,...specs]=process.argv.slice(2);
  if(provider==='--plan'){
    for(const id of lines){
      const {turns,documents}=load()[id];
      assert.equal(turns.length,3);
      assert.equal(documents.length,6);
      const correct=turns.map(t=>t.answer+' M'+t.slots[1]+' M'+t.slots[0]);
      assert(grade(turns,correct).pass);
      assert(!grade(turns,[...correct.slice(0,-1),'YES M1 M1']).pass);
      for(const spec of pair(id))for(let i=0;i<3;i++){
        const ask=advance(spec,correct.slice(0,i));
        assert.equal(ask.materials.length,6);
        assert(ask.materials.every(m=>m.text.length<400000));
      }
      console.log(pair(id).join(' '));
    }
  }else{
    assert(providers.includes(provider));
    collect(provider,specs,study).catch(e=>{console.error(e);process.exitCode=1;});
  }
}
