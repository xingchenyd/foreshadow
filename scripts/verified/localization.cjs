'use strict';
// Known-file retrieval proxy. The issue text, source filename and base
// contents are the *only* inputs to all selectors. Gold diff positions are
// read by the scorer after selection. No solution or tests go to a model.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const load=name=>JSON.parse(fs.readFileSync(name,'utf8'));
const hash=s=>createHash('sha256').update(s).digest('hex');
const limit=9120;
const methods=['preview','symbols','topic','anchors'];
function preview(text,query,budget) {
  const {focusWindow}=require('../../desktop/focus.cjs');
  const focus=focusWindow(text,query,budget);
  return [{offset:0,text:text.slice(0,budget-(focus?.text.length||0))},...(focus?[focus]:[])];
}
function select(name,text,query) {
  const {analyze}=require('../../desktop/evidence.cjs');
  const {selectEvidence}=require('../../desktop/context-policy.cjs');
  const {sourceWindows}=require('../../desktop/source-windows.cjs');
  const params={name,text,query,budget:limit};
  const symbols=analyze(params).excerpts;
  const anchors=sourceWindows(params);
  const baseline=preview(text,query,limit);
  return {preview:baseline,symbols,topic:selectEvidence(params).spans,
    anchors:anchors?.excerpts||baseline};
}

// Cover removed lines, or the adjacent base line for a pure insertion.
// Blank locations count at the line start. Ignore line terminators.
function locations(diff,lines) {
  const positions=new Set();
  for(const hunk of diff.split(/^@@ /m).slice(1)){
    const [header,...body]=hunk.split('\n');
    const match=/^-(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(header);
    assert(match);
    const start=Number(match[1]);
    let n=start,plus=false,removed=false;
    const end=()=>{
      if(plus&&!removed)positions.add(Math.max(1,Math.min(lines,n-1)));
      plus=removed=false;
    };
    for(const part of body){
      if(part[0]==='-'){removed=true;positions.add(n++);}
      else if(part[0]==='+')plus=true;
      else if(part[0]===' '){end();n++;}
    }
    end();
    assert.equal(n-start,Number(match[2]??1));
  }
  const list=Array.from(positions);
  assert(list.every(n=>n>=1&&n<=lines));
  return list;
}
function grade(text,windows,diff,selectors=methods,ceiling=limit) {
  const lines=text.split('\n');
  if(!lines.at(-1))lines.pop();
  let offset=0;
  const spans=lines.map(line=>{
    const start=offset;
    offset+=line.length+1;
    return [start,start+Math.max(1,line.replace(/\r$/,'').length)];
  });
  const loc=locations(diff,spans.length);
  if(!loc.length)return;
  const score={targets:loc.length};
  for(const m of selectors){
    let units=0;
    for(const s of windows[m]){
      assert.equal(text.slice(s.offset,s.offset+s.text.length),s.text);
      units+=s.text.length;
    }
    assert(units<=ceiling,m+' exceeds the character limit');
    const covered=loc.filter(n=>windows[m].some(s=>s.offset<=spans[n-1][0]&&s.offset+s.text.length>=spans[n-1][1]));
    score[m]=[covered.length,units];
  }
  return score;
}
function evaluate(db,folder,dev) {
  const train=new Set([...require('../swe-views.json').cases,...require('./selection.json')].map(r=>r.id));
  // The initial four live source fixtures count as development even if their trace was not used.
  for(const sample of require('../expanded/selection.json').repair)train.add(sample.id);
  assert.equal(train.size,166);
  const results=[],skip={};
  const skipFile=k=>{skip[k]=(skip[k]||0)+1;};
  const keys=Object.keys(db).filter(k=>train.has(k)===dev).sort();
  assert.equal(keys.length,dev?166:334);
  for(const id of keys){
    const r=db[id];
    assert(/^[\w.-]+-\d+$/.test(id)&&r.instance_id===id);
    const ref=load(path.join(folder,id+'.json'));
    assert.equal(ref.url,'https://codeload.github.com/'+r.repo+'/tar.gz/'+r.base_commit);
    if(!r.patch.includes('diff --git ')){skipFile('format');continue;}
    for(const patch of r.patch.split(/^diff --git /m).slice(1)){
      const match=/^a\/([\w./-]+) b\/\1\n/.exec(patch);
      if(!match||!match[1].endsWith('.py')||match[1].startsWith('/')||match[1].includes('..')){skipFile('path');continue;}
      const file=match[1],source=path.join(folder,id,file);
      if(!fs.existsSync(source)){skipFile('absent');continue;}
      const text=fs.readFileSync(source,'utf8');
      if(text.length<=12000){skipFile('fits');continue;}
      if(text.length>400000){skipFile('large');continue;}
      const selected=select(path.posix.basename(file),text,r.problem_statement);
      const scored=grade(text,selected,patch);
      if(!scored){skipFile('noEdit');continue;}
      results.push({id,file,source:hash(text),patch:hash(patch),question:hash(r.problem_statement),length:text.length,...scored});
    }
  }
  return {dev,issues:keys.length,skip,limit,results};
}
function verify(data){
  assert.equal(data.limit,limit);
  const rows=data.results;
  const seen=new Set();
  for(const r of rows){
    const key=r.id+'#'+r.file;
    assert(!seen.has(key));seen.add(key);
    assert(r.length>12000&&r.length<=400000&&r.targets>0);
    for(const k of ['source','patch','question'])assert.match(r[k],/^[a-f0-9]{64}$/);
  }
  console.log('All issues',data.issues,'eligible issues',new Set(rows.map(r=>r.id)).size,'excluded',data.skip);
  for(const m of methods){
    let all=0,any=0,units=0,targets=0,hits=0;
    for(const row of rows){
      const [n,u]=row[m];
      assert(Number.isSafeInteger(n)&&n>=0&&n<=row.targets&&Number.isSafeInteger(u)&&u>=0&&u<=limit);
      if(n===row.targets)all++;if(n>0)any++;
      hits+=n;targets+=row.targets;units+=u;
    }
    console.log(m,rows.length,all,any,hits,targets,units);
  }
}
module.exports={select,grade,locations,verify,evaluate};
if(require.main===module){
  const [data,dir,mode]=process.argv.slice(2);
  if(data==='--check'){
    const held=load(path.join(__dirname,'../../docs/source-windows.json'));
    assert(!held.dev&&held.issues===334);verify(held);
  }else {
    assert(data&&dir&&['--dev','--held'].includes(mode));
    const db=load(data);
    const result=evaluate(db,dir,mode==='--dev');
    verify(result);
    fs.writeFileSync('source-windows.json',JSON.stringify(result)+'\n',{flag:'wx'});
  }
}
