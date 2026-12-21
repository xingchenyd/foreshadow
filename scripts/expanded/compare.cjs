'use strict';
// For a fresh experiment in a private folder. Require whole pairs and use
// the same grading/usage validation as the fixed release, without requiring
// an obsolete pilot, another provider or an unrelated benchmark.
const assert=require('node:assert/strict');
const r=require('./report.cjs');
const {model}=require('./selection.json');
const primary=require('./live.cjs'), retained=require('./retained.cjs');
const {study:tableStudy}=require('./tables.cjs');
const adjacent=require('./adjacent.cjs');
const tasks={
  primary:{...primary,lines:primary.lines.filter(id=>!id.startsWith('L'))},
  history:{...primary,lines:primary.lines.filter(id=>id.startsWith('L'))},
  reading:require('./threads.cjs'),retained,shorter:retained.additional,
  briefs:require('./briefs.cjs'),anchors:require('./repair-study.cjs'),
  chinese:require('./chinese.cjs'),meetings:require('./speech.cjs'),
  navigation:require('./navigation.cjs'),adjacent,tables:null,tableCheck:null
};
function choose(name,provider){
  assert(Object.hasOwn(tasks,name),'Unknown study');
  assert(Object.hasOwn(model,provider),'Use codex or agy');
  const design=tasks[name]||tableStudy(provider,name==='tableCheck');
  assert(!design.providers||design.providers.includes(provider),'Provider not in this design');
  return {...design,providers:[provider]};
}
function check(runs,name,provider,design,controls){
  r.validateRuns(runs,design);
  if(design.lines.some(id=>id.startsWith('W')))r.validateControls(controls,runs,design);
  r.validateRouting(name,runs);
}
function summarize(name,provider,dir,draws=10000){
  let design=choose(name,provider);
  if(name==='adjacent'){
    const first=r.readRuns(dir,false,r.shortProbe);
    if(!first.some(x=>r.total(x).requested))design=r.shortProbe;
  }
  const runs=r.readRuns(dir,false,design);
  check(runs,name,provider,design,r.controlsFor(dir,design));
  const paired=(from,to,history=false)=>r.breakdown(r.comparisons(runs,provider,history,from,to),draws);
  let results;
  switch(name){
    case 'history':
      results={recentToFocus:paired('off','on',true),widerToFocus:paired('wide','on',true),
        recentToWider:paired('off','wide',true)};
      break;
    case 'reading':results=r.readingResults(runs,draws)[provider];break;
    case 'retained':results=r.pinnedResults(runs,draws)[provider];break;
    case 'shorter':results=r.shorterResults(runs,draws)[provider];break;
    case 'anchors':results=r.repairResults(runs,draws,provider);break;
    case 'chinese':results=r.chineseResults(runs,draws)[provider];break;
    case 'meetings':results=r.speechResults(runs,draws);break;
    case 'tables':results={fields:paired('off','on'),...(provider==='codex'?{tool:paired('plain','off')}:{})};break;
    default:results=paired('off','on');
  }
  return {name,provider,model:model[provider],runs:runs.length,turns:runs.reduce((a,x)=>a+x.rows.length,0),results};
}
module.exports={choose,summarize};
if(require.main===module){
  const [name,provider,...other]=process.argv.slice(2);
  if(name==='--help'){
    console.log('From the completed study folder, run node /path/to/compare.cjs STUDY codex|agy');
    console.log(Object.keys(tasks).join(' '));
  }else{
    assert(!other.length);
    const report=summarize(name,provider,process.cwd());
    console.log(JSON.stringify(report,null,2));
  }
}
