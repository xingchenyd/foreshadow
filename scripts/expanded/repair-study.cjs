'use strict';
// Independent crossovers with pinned builds for each source adapter.
// Keep these turns in anchors/ so the primary results cannot be replaced.
const {collect,sourceCase}=require('./live.cjs');
const assert=require('node:assert/strict');
const catalog=require('./selection.json').repair.concat(require('./repairs.json'));
const lines=catalog.map(item=>'W'+item.id.split('-').at(-1));
const providers=['codex','agy'];
const turnCount=()=>2;
assert.equal(new Set(lines).size,8);
function pair(id){
  assert(lines.includes(id));
  const order=lines.indexOf(id)%2?['on','off']:['off','on'];
  return [order,[...order].reverse()].flatMap((seq,i)=>seq.map(arm=>id+'-'+arm+'-'+(i+1)));
}
function assigned(spec){
  const [id,arm,r]=spec.split('-');
  const index=pair(id).indexOf(spec);
  assert(index>=0);
  return {id,arm,rep:Number(r),position:index%2+1};
}
function advance(spec,answers){
  return sourceCase(assigned(spec).id,answers,catalog);
}
const study={assigned,advance,pair,lines,providers,turnCount};
module.exports=study;
if(require.main===module){
  const [provider,...specs]=process.argv.slice(2);
  if(provider==='--plan'){
    for(const id of lines){
      for(const spec of pair(id)){
        const a=advance(spec,[]),b=advance(spec,['first']);
        assert(a.text.length<=64000);
        assert.deepEqual(a.materials,b.materials);
        assert(a.materials[0].text.length>12000);
        assert(advance(spec,['first','second']).done);
      }
      console.log(pair(id).join(' '));
    }
  }else{
    assert(providers.includes(provider));
    collect(provider,specs,study).catch(e=>{console.error(e);process.exitCode=1;});
  }
}
