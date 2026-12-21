'use strict';
// Keep the human-readable tables, site projection and sanitized run log in
// agreement. Only the region between the markers is generated.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {siteData}=require('./site.cjs');
const start='<!-- begin measured comparisons -->';
const end='<!-- end measured comparisons -->';
const labels={
  workspace:'**主实验 / Primary**',
  S:'SCBench', F:'ConvFinQA', T:'τ²-bench', G:'GDPval', W:'SWE-bench Verified',
  articles:'MultiHop-RAG',pin:'QuALITY · 保留 / Pinned',short:'QuALITY · 追加 / Shorter',
  pinAll:'QuALITY · 合计 / Pooled',
  repair:'SWE-bench · 源码 / Source',
  tables:'DataBench · 首组 / First',tableCheck:'DataBench · 新题 / New',
  chinese:'LongBench · 中文 F1',meeting:'QMSum · ROUGE-L vs Rank',
  meetingOff:'QMSum · ROUGE-L vs Off',
  history:'LongMemEval-S · 扩展 / Wider',recent:'LongMemEval-S · 近期 / Recent',
  restart:'QuALITY · 重开 / Restart',focus:'QuALITY · 重开选段 / Restart + excerpts',
  tableTool:'DataBench · 查表 / Query',navigation:'SWE-bench · 导航 / Navigation',
  adjacent:'SWE-bench · 邻行 / Context'
};
const number=(x,d=0)=>{assert(Number.isFinite(x));return x.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});};
const percent=x=>number(x,2)+'%';
const times=(x,k)=>k==='ms'?number(x.ms/1000,2):number(x[k],k==='credits'?2:0);
function reduction(row,key){
  const {left,right,interval}=row;
  const [lo,hi]=interval[key];
  assert(lo<=hi&&left[key]>0);
  return percent(100*(1-right[key]/left[key]))+' ['+number(lo,2)+', '+number(hi,2)+']';
}
function score(row){
  if(row.f1)return number(row.f1.left,2)+' → '+number(row.f1.right,2);
  const {left,right}=row;
  assert.equal(left.checks,right.checks);
  return left.correct+' → '+right.correct+' / '+left.checks;
}
function render(data){
  const {studies,model,gates}=siteData(data);
  const out=[start,'',number(data.runs)+' 条实验记录 / runs · '+number(data.turns)+' 轮 / turns · '+number(data.draws)+' 次分组重采样 / clustered bootstrap draws',''];
  for(const [p,name] of Object.entries(model)){
    const priced=p==='codex';
    const rows=Object.keys(labels).filter(k=>studies[k]?.[p]);
    assert.deepEqual([...rows].sort(),Object.keys(studies).filter(k=>studies[k][p]).sort());
    const part=rows.map(k=>[labels[k],studies[k][p],gates[p][k]]);
    const cells=(...items)=>'| '+items.join(' | ')+' |';
    const trailing=(s)=>priced?[s]:[];
    out.push('### '+name+(priced?' · xhigh · Standard':''),'',
      cells('对照 / Comparison','更快 / Pairs','质量 / Score','耗时 / Time %','Tokens %',...trailing('积分 / Credits %'),'达标 / Gate'),
      cells('---','---:','---:','---:','---:',...trailing('---:'),'---'));
    for(const [label,row,gate] of part)out.push(cells(label,row.faster+'/'+row.pairs,score(row),
      reduction(row,'ms'),reduction(row,'tokens'),...(priced?[reduction(row,'credits')]:[]),
      gate===undefined?'—':gate?'通过 / Yes':'未过 / No'));
    out.push('','<details>','<summary>查看实际总量、调用和缓存 / Inspect observed totals, tools and cache reads</summary>','',
      cells('对照 / Comparison','秒 / s','Tokens','缓存读 / Cached','工具 / Tools',...trailing('积分 / Credits')),
      cells('---','---:','---:','---:','---:',...trailing('---:')));
    for(const [label,row] of part){
      const display=k=>times(row.left,k)+' → '+times(row.right,k);
      out.push(cells(label,...['ms','tokens','cached','tools'].map(display),...(priced?[display('credits')]:[])));
    }
    out.push('','</details>','',
      '<details>','<summary>多少对同时省时、少用且得分不降？ / How often did time and usage fall without a score loss?</summary>','',
      cells('对照 / Comparison','同时满足 / Tokens','≥ 1.5× Tokens',...trailing('同时满足 / Credits'),...trailing('≥ 1.5× Credits')),
      cells('---','---:','---:',...trailing('---:'),...trailing('---:')));
    for(const [label,row] of part){
      const counts=key=>{
        const s=row.outcomes[key];
        return [s.fasterLowerNoLoss+'/'+row.pairs,s.positiveBase?s.atLeast150+'/'+s.positiveBase:'—'];
      };
      out.push(cells(label,...counts('tokens'),...(priced?counts('credits'):[])));
    }
    out.push('','</details>','');
  }
  out.push(end);
  return out.join('\n');
}
function rewrite(text,data){
  const blocks=text.split(start);
  assert.equal(blocks.length,2);
  const tail=blocks[1].split(end);
  assert.equal(tail.length,2);
  return blocks[0]+render(data)+tail[1];
}
module.exports={rewrite,render,reduction,score};
if(require.main===module){
  const summary=require('../../docs/expanded-summary.json');
  const target=path.resolve(__dirname,'../../docs/EXPANDED.md');
  const raw=fs.readFileSync(target,'utf8').replaceAll('\r\n','\n');
  const content=rewrite(raw,summary);
  if(process.argv[2]==='--check')assert.equal(raw,content);
  else if(process.argv[2]==='--write')fs.writeFileSync(target,content);
  else throw new Error('Use --check or --write');
  console.log('Comparison tables match the public counters.');
}
