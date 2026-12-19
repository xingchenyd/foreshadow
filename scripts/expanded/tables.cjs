'use strict';
// Separate trials on full DataBench tables. Only fixture CSVs and selected
// questions enter a turn. Run the reference grader after collecting answers.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const path=require('node:path'),fs=require('node:fs');
const {tables}=require('./tables.json');
const lines=tables.map(t=>t.id);
const hash=s=>createHash('sha256').update(s).digest('hex');
const formats={
  boolean:'Answer only True or False.',
  category:'Answer only with the value as written in the table.',
  number:'Answer only with the number. Do not add units.',
  'list[number]':'Answer only with a JSON array of numbers.',
  'list[category]':'Answer only with a JSON array of the values as written in the table.'
};
function study(provider,additional=false){
  const catalog=additional?require('./tables-next.json').tables:tables;
  const lines=catalog.map(item=>item.id);
  assert(['codex','agy'].includes(provider));
  const sequence=provider==='codex'&&!additional?['plain','off','on']:['off','on'];
  function pair(id){
    const i=lines.indexOf(id);
    assert(i>=0);
    const j=i%sequence.length;
    const order=sequence.slice(j).concat(sequence.slice(0,j));
    return [order,[...order].reverse()].flatMap((a,k)=>a.map(arm=>id+'-'+arm+'-'+(k+1)));
  }
  function assigned(spec){
    const [id,arm,rep]=spec.split('-');
    const idx=pair(id).indexOf(spec);
    assert(idx>=0);
    return {id,arm,rep:Number(rep),position:1+idx%sequence.length};
  }
  function advance(spec,answers){
    const {id}=assigned(spec);
    if(answers.length===5)return {done:true,pass:null};
    const meta=catalog.find(item=>item.id===id),question=meta.items[answers.length];
    const data=JSON.parse(fs.readFileSync(id+'.input.json','utf8'));
    const {text,questions}=data;
    assert.equal(hash(text),meta.csv);assert.equal(text.length,meta.chars);
    const prompt=questions[answers.length];
    assert.equal(hash(prompt),question.question);
    const suffix=formats[question.kind];assert(suffix);
    return {text:'Use the supplied CSV. '+prompt+'\n'+suffix+
      ' Use only the attachment and the available read-only attachment tools. Do not run commands or access the web.',
      materials:[{name:'table.csv',text}],pinned:true};
  }
  return {tableStudy:true,turnCount:()=>5,lines,pair,assigned,advance,providers:[provider]};
}
async function main(){
  const additional=process.argv[2]==='--additional';
  const [provider,...args]=process.argv.slice(additional?3:2);
  const test=study(provider,additional);
  if(args[0]==='--plan'){
    for(const id of test.lines){
      for(const spec of test.pair(id)){
        for(let i=0;i<5;i++)assert(test.advance(spec,Array(i)).text.length<5000);
      }
      console.log(test.pair(id).join(' '));
    }
    return;
  }
  assert(args.length);
  for(const spec of args){
    const {arm}=test.assigned(spec);
    // Start every arm with a new provider connection. Only the diagnostic
    // no-query arm loads the prior archived checkout, built at 4871a5a.
    const live=arm==='plain'
      ?require(path.resolve(process.env.FS_TABLE_CONTROL,'scripts/expanded/live.cjs'))
      :require('./live.cjs');
    await live.collect(provider,[spec],test);
  }
}
module.exports={study,lines};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
