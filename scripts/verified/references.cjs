'use strict';
// Known-file evaluation of the 2,200-unit @file selector. Never use the
// gold edit, test or trajectory when selecting passages.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {grade}=require('./localization.cjs');
const catalog=require('./lite.json');
const digest=s=>createHash('sha256').update(s).digest('hex');
const load=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const budget=2200;
const names=['outline','anchors','compact'];
function select(file,text,issue){
  const {sourceWindows}=require('../../desktop/source-windows.cjs');
  const {analyze}=require('../../desktop/evidence.cjs');
  const p={name:path.posix.basename(file),text,query:'Diagnose this issue in @'+file+'\n'+issue,budget};
  const baseline=analyze(p);
  const regular=sourceWindows(p)||baseline;
  const compact=sourceWindows({...p,compact:true})||baseline;
  return {outline:baseline.excerpts,anchors:regular.excerpts,compact:compact.excerpts,
    outlineFacts:baseline.facts.join('').length,compactFacts:compact.facts.join('').length};
}
function run(data,folder){
  const rows=[],skip={};
  const omit=key=>skip[key]=(skip[key]||0)+1;
  const all=[0,100,200].flatMap(n=>load(path.join(data,'data'+n+'.json')).rows.map(({row})=>row));
  const db=new Map(all.map(r=>[r.instance_id,r]));
  assert.equal(db.size,300);
  for(const {id,repo,commit,questionSHA256,archiveSHA256} of catalog){
    assert(/^[\w.-]+-\d+$/.test(id));
    const r=db.get(id);
    const metadata=load(path.join(folder,id+'.json'));
    assert(r.repo===repo&&r.base_commit===commit&&metadata.sha256===archiveSHA256);
    assert.equal(digest(r.problem_statement),questionSHA256);
    if(!r.patch.includes('diff --git ')){omit('format');continue;}
    for(const part of r.patch.split(/^diff --git /m).slice(1)){
      const m=/^a\/([\w./-]+) b\/\1\n/.exec(part);
      if(!m||!m[1].endsWith('.py')||m[1].startsWith('/')||m[1].includes('..')){omit('path');continue;}
      const file=m[1],src=path.join(folder,id,file);
      if(!fs.existsSync(src)){omit('absent');continue;}
      const text=fs.readFileSync(src,'utf8');
      if(text.length<=16000){omit('fits');continue;}
      if(Buffer.byteLength(text)>256*1024){omit('large');continue;}
      const windows=select(file,text,r.problem_statement);
      const result=grade(text,windows,part,names,budget);
      if(!result){omit('noEdit');continue;}
      result.outline[1]+=windows.outlineFacts;
      result.compact[1]+=windows.compactFacts;
      rows.push({id,file,source:digest(text),diff:digest(part),length:text.length,...result});
    }
  }
  return {issues:catalog.length,budget,skip,rows};
}
function check(data){
  assert.equal(data.issues,207);assert.equal(data.budget,budget);
  const ids=new Set(catalog.map(row=>row.id));
  const files=new Set(),rows=data.rows;
  for(const row of rows){
    assert(ids.has(row.id)&&row.length>16000&&row.length<=262144&&row.targets>0);
    assert.match(row.source,/^[a-f0-9]{64}$/);assert.match(row.diff,/^[a-f0-9]{64}$/);
    const key=row.id+'#'+row.file;
    assert(!files.has(key));files.add(key);
  }
  console.log('Lite',data.issues,'eligible issues',new Set(rows.map(r=>r.id)).size,'files',files.size,data.skip);
  for(const name of names){
    let all=0,any=0,hits=0,total=0,units=0;
    for(const row of rows){
      const [match,size]=row[name];
      assert(Number.isSafeInteger(match)&&match>=0&&match<=row.targets&&Number.isSafeInteger(size)&&size>=0&&size<=budget);
      if(match===row.targets)all++;if(match>0)any++;
      hits+=match;total+=row.targets;units+=size;
    }
    console.log(name,{all,any,hits,total,units});
  }
}
if(require.main===module){
  const [dir,source]=process.argv.slice(2);
  if(dir==='--check')check(load(path.join(__dirname,'../../docs/source-references.json')));
  else{
    const result=run(dir,source);check(result);
    fs.writeFileSync('source-references.json',JSON.stringify(result)+'\n',{flag:'wx'});
  }
}
