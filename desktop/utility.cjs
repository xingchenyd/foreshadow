'use strict';
const {policyFor,estimate}=require('./context-policy.cjs');

// No parallel model requests, billing guesses for other providers, or
// cross-customer profiles. The short-lived state is bound to an exact
// attachment and the live thread. "Budget" is a UTF-16 ceiling.
function editSource(name,query) {
  return /\.(?:[mc]?[jt]sx?|py|go|rs|java|kt|c|cpp|h|cs|sql|rb|swift|php|lua|vue|svelte)(?:\.txt)?$/i.test(name)
    && /\b(?:bug|fix|repair|issue|patch|traceback|refactor|diagnos\w*|debug|regression|edit|rewrite|implementation)\b|排查|重构|修改|调试|补丁|故障|修复|报错|定位问题/i.test(query);
}

function planSource({item,query,budget,previewBudget,ratio,previous,provider,kind}) {
  const text=item.text;
  const p=policyFor({text,query,budget,previewBudget,ratio,prior:!!previous,kind});
  p.reason='local';
  if (!item.id) { p.reason='explicit'; return p; }
  if (kind!=='document'&&kind!=='source')return p;
  // The native snapshot reader needed more time and tokens with repair
  // excerpts in the paired source study. Keep its original preview.
  if(kind==='source'&&provider==='agy'){
    p.mode='standard';p.reason='adapter';return p;
  }
  if (previous?.full && ['codex','agy'].includes(provider) && text.length>600 && previous.age<3 &&
      !item.truncated && !previous.reread) {
    p.mode='reuse';p.reason='identical';return p;
  }
  // No loss of source coverage when the original would fit in full.
  if (text.length<=previewBudget && text.length<=budget) {
    p.mode='full';p.limit=text.length;p.reason='fits';return p;
  }
  if(kind==='source'){
    if(provider==='codex'&&!item.truncated){
      // A short handoff may refer to an earlier diagnosis. Never present
      // partial context as a complete source, and always keep the tool live.
      const continuation=query.length<600&&
        /据此|照此|沿用|按照(?:刚才|上面)|继续(?:修改|修复)|\b(?:(?:your|previous|proposed|suggested) (?:patch|fix|changes?|solution)|go ahead|proceed with)\b/i.test(query)&&
        !/[\x60@]|(?:#L|:)\d+|\b\w+\(|\b[A-Za-z]\w*_\w+\b|\b[a-z]+\w*[a-z][A-Z]\w*\b/.test(query);
      if(previous?.sourceWindow&&previous.age===0&&continuation){
        p.mode='reuse';p.partial=true;p.reason='continue';return p;
      }
      p.mode='structured';
      p.limit=Math.min(budget,Math.floor(previewBudget*.76));
      p.reason='anchors';
      return p;
    }
    // For bounded repairs, a coherent source can cost fewer round trips
    // than a succession of 3000-unit reads. Never expand an @ reference.
    const missing=Math.max(0,text.length-previewBudget);
    const pages=Math.ceil(missing/3000);
    if(!item.truncated && text.length<=budget && (pages>=1||previous?.reread)){
      p.mode='full';p.limit=text.length;p.reason='contiguous';return p;
    }
    p.mode='structured';
    p.limit=Math.max(600,Math.min(budget,Math.floor(previewBudget*.76)));
    p.reason='symbols';
    return p;
  }
  if(p.mode!=='ranked')return p;
  const debt=previous?.debt||0;
  const price=Number.isFinite(ratio)?ratio:null;
  // Cheap cached prefixes justify keeping more evidence on later turns.
  // Reserve additional context after an observed read-back, even when the
  // nominal compression ratio looks attractive.
  const share=debt>0 ? .77 : price!==null&&price<=.1 ? .49 : provider==='agy' ? .43 : .45;
  p.limit=Math.min(budget,Math.max(debt?Math.floor(previewBudget*.70):0,
    Math.min(p.limit,Math.max(900,Math.floor(previewBudget*share)))));
  p.reason=debt?'widen':price!==null&&price<=.1?'cached':'focused';
  if(debt>=2)p.reason='backoff';
  return p;
}

function admission(original,prompt,items,provider) {
  if(!items.length||items.some(s=>!s.item.id||s.kind!=='document'||s.facts.length))return;
  const modes=items.map(s=>s.mode);
  if(!modes.includes('ranked')&&!modes.includes('reuse')&&!modes.includes('incremental'))return;
  const before=estimate(original),after=estimate(prompt);
  // Preserve a margin for a second look. Use serialized text so headings,
  // escaped strings, JSON offsets and long user requests all count.
  const margin=Math.max(provider==='api'?50:85,Math.ceil(before*.08));
  return {before,after,margin,accept:before-after>=margin};
}

function feedback(state,reads) {
  // The model needed more material. Widen once, then let the existing
  // preview and paging path handle the next turn. Success decays the debt.
  state.reread=reads>0;
  state.debt=Math.min(2,Math.max(0,(state.debt||0)+(reads?1:-1)));
}

module.exports={planSource,admission,feedback,editSource};
