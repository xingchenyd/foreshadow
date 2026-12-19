'use strict';
// Same public navigation tasks. Keep adaptive prefetch on both sides.
// Only the opt-in search argument in the three-tool manifest changes.
const assert=require('node:assert/strict');
const navigation=require('./navigation.cjs');
const {collect}=require('./live.cjs');
function recordTool(search,item){
  if(item.type!=='mcpToolCall'||item.server!=='foreshadow'||item.tool!=='grep_search')return;
  if(Number(item.arguments?.contextLines)>0)search.requested++;
  const excerpts=item.result?.structuredContent?.result?.context;
  if(!Array.isArray(excerpts))return;
  for(const {content} of excerpts){
    search.delivered++;
    search.chars+=content.length;
  }
}
const design={...navigation,prefetch:()=> 'adaptive',predict:()=>true,offerContext:arm=>arm==='on',recordTool};
module.exports=design;
if(require.main===module){
  const [provider,...specs]=process.argv.slice(2);
  if(provider==='--plan'){
    for(const rep of [1,2])for(const id of navigation.lines)
      console.log(navigation.pair(id).filter(s=>s.endsWith('-'+rep)).join(' '));
  }else{
    assert(provider==='codex');
    collect(provider,specs,design).catch(e=>{console.error(e);process.exitCode=1;});
  }
}
