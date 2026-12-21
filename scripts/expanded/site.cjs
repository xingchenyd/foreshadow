'use strict';
// A projection of the recalculated public counters. Never load the private
// run directory or retype measurements inside the browser.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {model}=require('./selection.json');
const root=path.resolve(__dirname,'../..');

const fields=['ms','turns','checks','correct','passed','tokens','input','cached','fresh','output','credits',
  'tools','reads','hits','labels','sources','projectHits','projectJoined','projectAttempted','projectReads','projectCache',
  'tableCalls','tableErrors','requested','excerpts','withShared','sharedChars'];
function display(pair) {
  const {cases,pairs,faster,fewerTokens,fewerCredits,outcomes,interval,f1}=pair;
  const numbers=v=>Object.fromEntries(fields.filter(k=>k in v).map(k=>[k,v[k]]));
  return {cases,pairs,faster,fewerTokens,fewerCredits,outcomes,interval,f1,left:numbers(pair.left),right:numbers(pair.right)};
}
function siteData(data,partial=false) {
  const studies={};
  for(const p of Object.keys(model)){
    const all=data.results[p],{main}=all;
    const put=(key,pair)=>{
      if(partial&&!pair)return;
      if(p==='agy'&&['pin','short','pinAll','tables','tableCheck','chinese','restart','focus'].includes(key)&&!pair)return;
      assert(pair?.pairs>0&&pair.cases>0,key+' '+p);
      (studies[key]??={})[p]=display(pair);
    };
    put('workspace',main.all);
    for(const k of ['S','F','T','G','W'])put(k,main.suites[k]);
    put('articles',data.briefs?.[p]?.all);
    put('pin',data.retained?.[p]?.ordinary.all);
    put('short',data.shorter?.[p]?.all);
    if(p==='agy')put('pinAll',data.pinAll);
    put('repair',data.anchors?.[p]?.all);
    put('tables',data.tables?.[p]?.all);
    put('tableCheck',data.tableCheck?.[p]?.all);
    put('chinese',data.chinese?.[p]?.all);
    put('history',all.widerToFocus.all);
    put('recent',all.recentToFocus.all);
    put('restart',data.reading?.[p]?.restart.all);
    put('focus',data.reading?.[p]?.focus.all);
    if(p==='codex'){
      put('meeting',data.meetings?.versusRank.all);
      put('meetingOff',data.meetings?.versusOff.all);
      put('tableTool',data.queryTool?.all);
      put('navigation',data.navigation?.all);
      put('adjacent',data.adjacent?.all);
    }
  }
  return {model,studies,gates:data.gates};
}
function generate(data,partial=false){
  return '// Generated from docs/expanded-summary.json with scripts/expanded/site.cjs\nwindow.trialData='+
    JSON.stringify(siteData(data,partial))+';\n';
}
module.exports={display,siteData,generate};
if(require.main===module){
  const summary=JSON.parse(fs.readFileSync(path.join(root,'docs/expanded-summary.json'),'utf8'));
  const text=generate(summary);
  const target=path.join(root,'site/trials-data.js');
  if(process.argv[2]==='--check')assert.equal(fs.readFileSync(target,'utf8').replaceAll('\r\n','\n'),text);
  else if(process.argv[2]==='--write')fs.writeFileSync(target,text);
  else throw new Error('Use --check or --write');
  console.log('Website matches checked results.');
}
