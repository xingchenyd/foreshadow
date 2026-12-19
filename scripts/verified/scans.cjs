'use strict';
// Isolate the literal matcher. No agent, model, shell commands, Git history
// or assumed ground-truth results. Both settings must return the same bytes.
const { createHash } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path');
const assert = require('node:assert/strict');
const repetitions = 6;
const digest = value => createHash('sha256').update(value).digest('hex');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const sum = a => a.reduce((n, x) => n + x, 0);
const median = rows => {
  const sorted = [...rows].sort((a,b) => a-b), m = sorted.length >> 1;
  return (sorted.length % 2 ? sorted[m] : (sorted[m-1]+sorted[m])/2);
};
function verifyFiles(root, data) {
  const files=[];
  const compare=(a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b));
  for(const relative of fs.readdirSync(root,{recursive:true})){
    const file=path.join(root,relative),st=fs.lstatSync(file);
    assert(!st.isSymbolicLink());
    if(!st.isDirectory()){assert(st.isFile()&&st.nlink===1);files.push(relative.split(path.sep).join('/'))}
  }
  assert.equal(files.length,data.files);
  let bytes=0;
  const hash=createHash('sha256');
  for(const file of files.sort(compare)){
    const content=fs.readFileSync(path.join(root,file));bytes+=content.length;
    hash.update(file).update('\0').update(Buffer.from(digest(content),'hex'));
  }
  assert.equal(bytes,data.size);
  assert.equal(hash.digest('hex'),data.sha256);
}

async function measure(base,check) {
  const { PathGuard } = require('../../dist/utils/path-guard.js');
  const { SearchFilter } = require('../../dist/containment/search-filter.js');
  const { executeGrepPass } = require('../../dist/containment/projections.js');
  const tasks=read(path.join(base,'scans.json'));
  const records=[];
  if(check)assert.equal(check.length,tasks.length);
  for (const [i,task] of tasks.entries()){
    const {id,repo,commit,trace,excluded,sha256,files,size,queries}=task;
    assert.match(id,/^[\w.-]+__[\w.-]+-\d+$/);
    const record={id,repo,commit,trace,queries:queries.length,patterns:digest(JSON.stringify(queries))};
    records.push(record);
    if(check)for(const k in record)assert.equal(check[i][k],record[k]);
    if(excluded){record.excluded=excluded;if(check)assert.equal(check[i].excluded,excluded);continue}
    Object.assign(record,{sha256,files,size,passes:[]});
    const root=path.join(base,id);
    assert.equal(fs.realpathSync.native(root),root);
    if(check)assert.equal(check[i].sha256,sha256);
    verifyFiles(root,task); // Validate input and warm both file and directory caches.
    const guard=new PathGuard(root);
    const inputs=queries.map(pattern=>{
      assert.match(pattern,/^[ -~]{1,96}$/);
      return {kind:'grep_search',canonicalDir:'',absDir:root,pattern,isRegex:false,caseSensitive:false,maxResults:100};
    });
    for(let pass=0;pass<repetitions;pass++){
      const pair={};
      for(const arm of (i+pass)%2?['filter','plain']:['plain','filter']){
        const sig=createHash('sha256');
        const index=arm==='filter'?new SearchFilter():undefined;
        const us=[];
        for(const query of inputs){
          const start=performance.now();
          const result=await executeGrepPass([query],guard,index);
          us.push(Math.round((performance.now()-start)*1000));
          sig.update(JSON.stringify(result)+'\n');
        }
        const output=sig.digest('hex');
        record.output??=output;
        assert.equal(output,record.output);
        if(check)assert.equal(output,check[i].output);
        pair[arm]={first:us[0],total:sum(us),skipped:index?.skipped||0};
      }
      record.passes.push(pair);
    }
    console.log(i+1,id,files,queries.length,'matches verified');
  }
  return records;
}

function summary(rows) {
  assert.equal(rows.length,40);assert.equal(new Set(rows.map(r=>r.repo)).size,40);
  const active=rows.filter(r=>!r.excluded);
  assert.equal(sum(rows.map(r=>r.queries)),233);
  assert.equal(active.length,38);
  assert.equal(sum(active.map(r=>r.queries)),223);
  assert.equal(sum(active.map(r=>r.files)),43589);
  const fields=['first','total','skipped'];
  for(const r of rows){
    for(const key of ['trace','patterns',...(r.excluded?[]:['output','sha256'])])assert.match(r[key],/^[a-f0-9]{64}$/);
    if(r.excluded){assert(['sources','archive'].includes(r.excluded));continue;}
    assert.equal(r.passes.length,repetitions);
    for(const pair of r.passes){
      assert.equal(pair.plain.skipped,0);
      for(const v of [pair.plain,pair.filter]){
        for(const k of fields)assert(Number.isSafeInteger(v[k])&&v[k]>=0);
        assert(v.total>=v.first&&v.skipped<=r.files*(r.queries-1));
        if(r.queries===1)assert.equal(v.first,v.total);
      }
    }
  }
  const multi=active.filter(x=>x.queries>1);
  const deltas=r=>median(r.passes.map(p=>p.plain.total-p.filter.total));
  const totals={queries:223,repos:38,pairs:38*repetitions,multiple:multi.length,
    faster:active.filter(r=>deltas(r)>0).length,multiFaster:multi.filter(r=>deltas(r)>0).length,
    multiMedianUs:median(multi.map(deltas))};
  for(const arm of ['plain','filter']){
    totals[arm]=Object.fromEntries(fields.map(k=>[k,sum(active.map(r=>sum(r.passes.map(p=>p[arm][k]))))]));
  }
  totals.firstOverhead=totals.filter.first/totals.plain.first-1;
  totals.saved=1-totals.filter.total/totals.plain.total;
  totals.keep=totals.saved>=.10&&totals.multiMedianUs>0&&totals.firstOverhead<=1/3;
  return totals;
}
async function main(){
  const data=path.resolve(__dirname,'../../docs/search-scans.json');
  if(process.argv[2]==='--check'){
    const {rows,totals}=read(data);
    assert.deepEqual(summary(rows),totals);console.log(totals);
    const follow=read(path.resolve(__dirname,'../../docs/search-scans-fast.json'));
    assert.deepEqual(summary(follow.rows),follow.totals);
    const metadata=items=>items.map(({passes,...identity})=>identity);
    assert.deepEqual(metadata(follow.rows),metadata(rows));
    console.log(follow.totals);return;
  }
  assert(process.argv[2],'Need prepared snapshots');
  const rows=await measure(fs.realpathSync.native(process.argv[2]),fs.existsSync(data)?read(data).rows:null);
  const totals=summary(rows);
  console.log(totals);
  fs.writeFileSync('search-scans.json',JSON.stringify({rows,totals})+'\n',{flag:'wx'});
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1});
