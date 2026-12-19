'use strict';
// Node 22. Ingestion uses an allowlist: do not publish answers, tool arguments,
// provider transcripts, account metadata, source documents or customer records.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const root=path.resolve(__dirname,'../..');
const files=['docs/paired-turns.json','site/trials-data.js','docs/paired-totals.csv'].map(f=>path.join(root,f));
const check=process.argv[2]==='--check';
if(!check)assert(process.argv[2],'pass a private experiment directory or --check');
const models={codex:'gpt-6.3-astra',agy:'gemini-4-neon-xhigh'};
const sets={SCBench:['S36','S40'],ConvFinQA:['F12'],LongMemEval:['L0','L70','L233','L366','L444'],'τ²-bench':['T0','T11'],GDPval:['G1','G8'],'SWE-bench':['W10051']};
const ids=Object.values(sets).flat(),count={S:4,F:7,L:1,T:3,G:2,W:2};
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const original=check?read(files[0]):null;
const rows=[],summaries=[],csv=['model,benchmark,arm,pairs,turns,passed,checks,ms,input,cache_read,output,total,standard_credits,cold_first_turn_credits'];
const sum=(a,f)=>a.reduce((v,x)=>v+f(x),0);
const median=a=>{a=[...a].sort((a,b)=>a-b);return (a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2;};
const n=x=>{assert(Number.isSafeInteger(x)&&x>=0,'invalid count '+x);return x;};
const price=({input,cached,output})=>200*input-190*cached+1000*output;
for(const [provider,model] of Object.entries(models)){
 const codex=provider==='codex';
 const tasks={};
 for(const id of ids)for(const rep of [1,2])for(const arm of ['off','on']){
   const file=id+'-'+arm+'-'+rep;
   let run=check?original[rows.length]:read(path.resolve(process.argv[2],provider,file+'.json'));
   assert.equal(run.id,id);assert.equal(run.model,model);assert.equal(run.rep,rep);assert.equal(run.arm,arm);
   assert.equal(run.rows.length,count[id[0]]);
   if(!check)assert(run.done&&typeof run.pass==='boolean',file+' requires grading');
   const scores=check?run.scores:Array.isArray(run.checks)?run.checks:[run.pass];
   assert.equal(scores.length,'SFL'.includes(id[0])?run.rows.length:1);
   assert(scores.every(b=>typeof b==='boolean'));
   const turns=run.rows.map((v,i)=>{
     const {input,cached,output,total,thinking,responses}=v.usage;
     assert.equal(v.turn,i+1);assert(/^[a-f0-9]{64}$/.test(v.sha));
     if(codex)assert(cached<=input);
     const usage={input:n(input),cached:n(cached),output:n(output),...(!codex?{total:n(total),thinking:thinking??null,responses:responses??null}:{})};
     return {turn:v.turn,ms:n(v.ms),prepareMs:n(v.prepareMs),chars:n(v.chars),sha:v.sha,usage,policy:v.policy,toolEvents:n(check?v.toolEvents:v.tools.length),hits:n(v.hits),indexReuse:n(v.indexReuse)};
   });
   rows.push({id,rep,arm,model,scores,rows:turns});
 }
 for(const [bench,members] of Object.entries({...sets,workspace:ids.filter(id=>id[0]!=='L'),all:ids})){
   const arms={};
   for(const arm of ['off','on']){
     const group=rows.filter(g=>g.model===model&&members.includes(g.id)&&g.arm===arm);
     const turns=group.flatMap(g=>g.rows);
     const u=turns.map(t=>t.usage);
     const out=arms[arm]={pairs:group.length,turns:turns.length,passed:sum(group,g=>g.scores.filter(Boolean).length),checks:sum(group,g=>g.scores.length),ms:sum(turns,t=>t.ms),input:sum(u,x=>x.input),cached:sum(u,x=>x.cached),output:sum(u,x=>x.output),total:sum(u,x=>codex?x.input+x.output:x.total),credits:codex?sum(u,price)/1e6:null,cold:codex?(sum(u,price)+190*sum(group,g=>g.rows[0].usage.cached))/1e6:null};
     csv.push([model,bench,arm,...Object.values(out)].join(','));
   }
   const paired=members.flatMap(id=>[1,2].map(rep=>{
     const [off,on]=rows.filter(g=>g.model===model&&g.id===id&&g.rep===rep);
     const time=r=>sum(r.rows,t=>t.ms);
     if('FG'.includes(id[0]))assert.deepEqual(off.rows.map(r=>r.sha),on.rows.map(r=>r.sha));
     return {id,rep,delta:time(off)-time(on),both:[off,on].every(g=>g.scores.every(Boolean))};
   }));
   const reduce=k=>arms.off[k]?+(100*(1-arms.on[k]/arms.off[k])).toFixed(2):null;
   const data=tasks[bench]={...arms,pairs:paired.length,median:median(paired.map(x=>x.delta)),faster:paired.filter(x=>x.delta>0).length,bothPassed:paired.filter(x=>x.both).length,reductionPct:Object.fromEntries(['ms','total','credits','cold'].map(k=>[k,reduce(k)]))};
   console.log(provider,bench,data.off.passed,data.on.passed,data.on.checks,data.off.ms,data.on.ms,'change',data.reductionPct.ms,data.reductionPct.total,data.reductionPct.credits);
 }
 summaries.push({provider,model,tasks});
}
assert.equal(rows.length,104);assert.equal(sum(rows,r=>r.rows.length),256);
const data=[JSON.stringify(rows,null,1)+'\n','window.trialData = '+JSON.stringify(summaries)+';\n',csv.join('\n')+'\n'];
for(const [i,f] of files.entries()){
 if(check)assert.equal(fs.readFileSync(f,'utf8').replaceAll('\r',''),data[i],path.basename(f));
 else fs.writeFileSync(f,data[i]);
}
