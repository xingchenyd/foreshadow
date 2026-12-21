'use strict';
const {policyFor,estimate,needsCoverage}=require('./context-policy.cjs');

// No parallel model requests, billing guesses for other providers, or
// cross-customer profiles. Attachment state stays in the live thread.
// Only opt-in aggregate measurements enter Memory. Budget counts UTF-16.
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

// Learn only among existing host operations. Keep direct instructions, tool
// permissions, model choice, reasoning effort and full-coverage paths intact.
function executionProfile(task,inputs,fresh){
  const {references}=require('./anticipation.cjs');
  const q=inputs.referenceQuery||inputs.query||'';
  if(!task.model||!task.rootBinding||inputs.pictures?.length||inputs.browsePage||
    task.provider==='local'||inputs.format||needsCoverage(q))return;
  const refs=references(q);
  const a=inputs.attachments||[];
  if(a.some(s=>s.truncated||s.image)||refs.some(s=>s.end))return;
  if(a.length&&a.every(s=>s.included===s.chars))return;
  const family=task.taskType&&task.taskType!=='auto'?task.taskType:
    /修复|调试|报错|\b(debug|fix|bug|repair|traceback)\b/i.test(q)?'debug':
    /编写测试|测试用例|\b(tests?|specs?)\b/i.test(q)?'test':
    /改写|实现|重构|\b(implement|edit|refactor|patch)\b/i.test(q)?'edit':
    /仓库|代码库|查找|目录|项目结构|\b(repo|repository|codebase|locate|explore|workspace|directory)\b/i.test(q)?'explore':
    /工作流|调度|订单|工单|\b(workflow|dispatch|allocate|schedule|order)\b/i.test(q)?'workflow':
    a.some(s=>/\.(?:csv|tsv|xlsx)$/i.test(s.name))?'table':'other';
  const c={family,fresh,references:refs.length,attachments:a.length,predict:!!inputs.pool,
    adaptive:task.prefetch==='adaptive',workspaceTools:task.provider!=='agy',pinned:!!inputs.pinned};
  const chars=a.reduce((s,x)=>s+x.chars,0);
  const size=chars<4000?'small':chars<24000?'medium':'large';
  c.key=require('node:crypto').createHash('sha256').update(JSON.stringify([task.rootBinding,task.provider,task.apiBinding,task.model,task.effort,task.mode,
    task.prefetch,task.gitHistory,c,size,Math.min(3,Math.floor(q.length/600)),inputs.cacheRatio,!!inputs.habits])).digest('hex');
  return c;
}

const lifetime=30*86400000;
const usable=r=>r.ok&&r.ms>0&&r.tokens>0;
const accepted=r=>usable(r)&&r.pass===true;
const mean=(rows,k)=>rows.reduce((sum,r)=>sum+r[k],0)/rows.length;
function turnPlan(task,inputs,fresh,groups,now=Date.now()){
  const c=executionProfile(task,inputs,fresh);
  if(!c)return;
  let action;
  if(c.references&&!c.attachments&&c.predict)action='compact';
  else if(c.attachments&&!c.references&&c.predict&&!c.pinned)action='preview';
  else if(!c.references&&!c.attachments&&c.workspaceTools&&c.adaptive&&fresh&&!task.gitHistory&&!inputs.habits&&
      ['debug','test','explore','edit'].includes(c.family))action='balanced';
  else return;
  const g=groups[c.key];
  const base=reason=>({key:c.key,action:'default',reason});
  if(!g||now<g.updated||now-g.created>lifetime)return base('cold');
  if(g.hold)return base('withdrawn');
  if(g.active)return g.since>=8?base('control'):{key:c.key,action,reason:'learned'};
  // Counterbalance B T T B, with no extra calls. Unrated trials cannot
  // promote, and a short, cheap baseline alone cannot trigger exploration.
  const controls=g.rows.filter(r=>usable(r)&&r.action==='default');
  const prev=controls.at(-1);
  if(!prev)return base('cold');
  if(g.rows.filter(r=>r.action!=='default').length>=2)return base('review');
  if(action==='balanced'&&!controls.some(r=>r.reads>=2&&!r.hits))return base('observe');
  if(!prev.reads&&prev.tokens<1200&&prev.ms<3000&&controls.length<2)return base('observe');
  return {key:c.key,action,reason:'probe'};
}
function assess(g){
  if(g.hold)return;
  const trials=g.rows.filter(r=>r.action!=='default');
  const controls=g.rows.filter(r=>r.action==='default'&&accepted(r));
  const latest=g.rows.at(-1);
  const halt=reason=>{g.active=false;g.hold=reason;};
  if(trials.some(r=>r.pass===false||!r.ok))return halt('quality');
  const baseline=g.rows.filter(r=>r.action==='default'&&usable(r));
  // A missing quality label cannot make an expensive trial safe.
  if(baseline.length&&latest.action!=='default'&&usable(latest)&&['ms','tokens'].some(k=>
    latest[k]>1.5*mean(baseline,k)))return halt('tail');
  if(!controls.length)return;
  if(g.active){
    const recent=trials.filter(usable).slice(-3);
    const measures=['ms','tokens'];
    if([...recent,...controls].every(r=>Number.isFinite(r.credits)))measures.push('credits');
    if(recent.length===3&&measures.some(k=>mean(recent,k)>1.05*mean(controls,k)))halt('drift');
    return;
  }
  if(trials.length<2||controls.length<2||!trials.every(accepted))return;
  const b=trials.slice(-2);
  const a=[controls.findLast(r=>r.n<b[0].n),controls.find(r=>r.n>b[1].n)];
  if(!a[0]||!a[1]||new Set([...a,...b].map(r=>r.session)).size<4)return;
  // Provisional, never a statistical claim. Require a margin on BOTH
  // end-to-end measures and reject a bad pair even if the average looks good.
  const good=['ms','tokens'].every(k=>mean(b,k)<=.95*mean(a,k)&&
    b.every((r,i)=>r[k]<=1.10*a[i][k]));
  const creditOk=![...a,...b].every(r=>Number.isFinite(r.credits))||mean(b,'credits')<=mean(a,'credits');
  if(!good||!creditOk)return halt('regression');
  g.active=true;g.since=0;
}
function recordTurn(groups,plan,row,now=Date.now()){
  const key=plan.key;
  if(!groups[key]||now<groups[key].updated||now-groups[key].created>lifetime){
    delete groups[key];
    if(Object.keys(groups).length>=64){
      const first=Object.keys(groups).sort((a,b)=>groups[a].updated-groups[b].updated)[0];
      delete groups[first];
    }
    groups[key]={created:now,rows:[],active:false,since:0,count:0};
  }
  const g=groups[key];
  g.updated=now;
  g.rows.push({...row,n:++g.count,action:plan.action,reason:plan.reason});
  if(g.rows.length>16)g.rows.shift();
  if(g.active)g.since=plan.action==='default'?0:g.since+1;
  assess(g);
  // Retire an unverified policy instead of running indefinitely on stale data.
  if(g.active&&!g.rows.some(r=>r.action==='default'&&accepted(r))){g.active=false;g.hold='stale';}
  if(g.rows.length===16&&g.rows.every(r=>r.action==='default'))delete groups[key];
}
module.exports={planSource,admission,feedback,editSource,turnPlan,recordTurn,assess,usable};
