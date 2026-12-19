'use strict';

function createAnticipation({ $, el, icon, bridge, warn, getFiles }) {
  const tr = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
  const names = {
    scope:['明确目标','Scope'], locate:['定位材料','Locate'], inspect:['阅读','Inspect'],
    analyze:['分析','Analyze'], verify:['核对','Verify'], compose:['整理答复','Compose'],
    export:['导出','Export'], done:['结束','Done'], outline:['提取大纲','Outline'],
    search:['定位段落','Relevant passages'], table:['表格统计','Table statistics'],
    symbols:['符号与依赖','Symbols'], read_material:['读取附件','Read attachment'],
    read_file:['文件读取','Read file'], list_directory:['列出目录','List directory'],
    search_text:['文本检索','Search text'], ready:['已预备','Prepared'],
    hit:['请求命中','Hit'], included:['随请求带入','Included'], skipped:['已跳过','Skipped'],
    stale:['已失效','Stale'], retained:['沿用会话','In conversation'],
    full:['保留原文','Full text'], structured:['结构与数据','Structured evidence'],
    ranked:['按问题选段','Relevant passages'], mixed:['分材料处理','Per source'],
    standard:['常规预览','Standard preview'], reuse:['沿用上轮材料','Reuse in thread'],
    incremental:['补充新段落','New sections'], coverage:['保留全文读取路径','Full reading path']
  };
  const label = key => Object.hasOwn(names,key) ? tr(...names[key]) : String(key || '—');
  const reasons = new Map([
    ['workspace structure','工作区结构'],['workspace lookup','工作区检索'],
    ['file reference','文件引用'],['numeric evidence','数值资料'],
    ['definitions and dependencies','定义及依赖'],['document structure','文档结构'],
    ['source passages','相关段落'],['source detail','附件细节'],
    ['cross-check evidence','交叉核对资料'],['review changes','检查改动'],
    ['requested output','指定的输出格式'],['history','历史工具调用']
  ]);
  const count = n => Number.isFinite(n) ? n.toLocaleString('en-US') : '—';
  function button(id, cls, action) {
    const b = el('button', cls);
    b.type = 'button'; b.id = id; b.onclick = action;
    return b;
  }
  function modal(id) {
    const panel = el('dialog','anticipation-panel');
    panel.id = id;
    const head = el('header'), heading = el('h2'), body = el('div','ap-body');
    heading.id = id+'Title';
    panel.setAttribute('aria-labelledby', heading.id);
    const close = button(id+'Close', 'icon-button', () => panel.close());
    close.append(icon('close'));
    head.append(heading,close); panel.append(head,body);
    document.body.append(panel);
    return { panel, heading, body, close };
  }

  const disclosure = modal('anticipationConsent');
  const detail = modal('anticipationDialog');
  detail.panel.addEventListener('close',()=>detail.body.replaceChildren());
  const toggle = button('anticipate','ap-switch', switchForecast);
  const rail = button('anticipationTrail','ap-rail', () => {
    if (!trace || detail.panel.open) return;
    renderDetail(); detail.panel.showModal(); detail.body.scrollTop = 0;
  });
  rail.hidden = toggle.hidden = true;
  rail.setAttribute('aria-haspopup','dialog');
  rail.setAttribute('aria-controls',detail.panel.id);
  toggle.setAttribute('role','switch');
  toggle.setAttribute('aria-haspopup','dialog');
  const toggleText = el('span');
  toggle.append(icon('spark'),toggleText,el('span','ap-knob'));
  $('scope').before(toggle);
  $('readTrail').before(rail);

  let view, scope, preference, enabled = false, loading = false, local, trace, stamp;
  let sequence = 0;
  const pending = new Map();
  // Debounce only local work. Do not send keystrokes to a provider. Prose
  // postings do not depend on the question, tables and symbol search do.
  const fileIds = new WeakMap();
  let nextFile=0, timer, last='', expires=0, provider, expiry, revision=0, ready=0;
  function clearReady(){
    ++revision;
    clearTimeout(timer);
    clearTimeout(expiry);
    last='';
    ready=0;
    renderLabel();
  }
  function schedule() {
    if(!view||!bridge?.prepareDraft||!getFiles)return;
    // invoke() disables the composer immediately before sending. Don't
    // dispose of exactly the work the imminent request is about to claim.
    if($('prompt').disabled&&!view.busy&&enabled&&!local&&!loading)return;
    const open=enabled&&!loading&&!local&&!view.busy&&!view.resolving&&!$('prompt').disabled;
    const files=open?getFiles().filter(f=>f.text?.length>=32000&&!f.truncated&&!f.image):[];
    const scopeId={cwd:view.cwd,taskId:view.activeId||null,provider};
    if(!files.length){
      if(last){
        if(!view.busy&&!$('prompt').disabled)void bridge.prepareDraft({...scopeId,materials:[]}).catch(()=>{});
        clearReady();
      }
      return;
    }
    const query=$('prompt').value.trim();
    const querySpecific=files.some(f=>!/\.(?:txt|log|rst|pdf|docx|pptx)$/i.test(f.name)||
      /\.[a-z0-9]+\.txt$/i.test(f.name)||/\|/.test(f.text.slice(0,1200)));
    const ids=files.map(f=>{
      if(!fileIds.has(f))fileIds.set(f,++nextFile);
      return fileIds.get(f);
    });
    const key=JSON.stringify([ids,scopeId,querySpecific?query:'']);
    if(last===key&&performance.now()<expires)return;
    clearReady();
    const request=revision;
    last=key;
    expires=performance.now()+155000;
    const current=()=>revision===request&&last===key&&enabled&&!view.busy&&!$('prompt').disabled&&
      (view.activeId||null)===scopeId.taskId&&view.cwd===scopeId.cwd&&provider===scopeId.provider;
    timer=setTimeout(async()=>{
      if(!current()){if(revision===request)clearReady();return;}
      try{
        const count=await bridge.prepareDraft({...scopeId,materials:files,query:querySpecific?query:''});
        if(!current()||performance.now()>=expires||!(count>0))return;
        ready=count;
        renderLabel();
        expiry=setTimeout(clearReady,expires-performance.now());
      }catch{if(request===revision)clearReady();}
    },querySpecific?320:90);
  }

  // Resolve an opaque per-folder preference key. Missing workspaces get a
  // temporary choice only. Never reuse the previous folder's grant on switch.
  async function restore(cwd) {
    const request = ++sequence;
    enabled = false; loading = Boolean(cwd); preference = null;
    if (!cwd) return;
    try {
      const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(cwd));
      if (request !== sequence) return;
      const digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
      preference = 'foreshadow.anticipate.'+digest;
      enabled = pending.has(cwd) ? pending.get(cwd) : localStorage.getItem(preference)==='on';
    } catch {
      if (request === sequence) enabled = pending.get(cwd) || false;
    } finally {
      if (request === sequence) { loading = false; renderSwitch(); }
    }
  }
  function choose(on) {
    if (toggle.disabled || toggle.hidden) return;
    enabled = on;
    if (scope) {
      pending.set(scope,on);
      try {
        if (!preference) throw new Error();
        if (on) localStorage.setItem(preference,'on');
        else localStorage.removeItem(preference);
      } catch {
        warn(tr('无法保存预测偏好，本次使用期间生效。','Could not save this preference. It applies only to this session.'));
      }
    }
    renderSwitch();
    $('prompt').focus();
  }
  function switchForecast() {
    if (enabled) { choose(false); return; }
    const {panel,heading,body,close} = disclosure;
    heading.textContent = tr('启用预测上下文？','Enable predictive context?');
    close.ariaLabel = tr('关闭','Close');
    const project = el('div','ap-target');
    project.append(icon('folder'),el('strong','ellipsis',scope?.split(/[\\/]/).filter(Boolean).at(-1) || tr('当前草稿','This draft')));
    project.title = scope || '';
    const points = [
      tr('仅从本轮附件和用 @ 明确引用的本地文本中提取精选片段与统计。它们可能随本轮请求直接发往所选模型，增加 Token 用量。','Excerpts and statistics from this turn’s attachments and local text files mentioned with @ may be sent directly to the selected model. This can increase token use.'),
      tr('编辑时在本机为长附件建立索引、准备表格统计。首轮发送时，智能预读可参考问题里的源码路径。预读的文件只在模型请求后返回。预测不会写文件、执行命令或联网。','Long attachments can be indexed and tables analyzed locally while you type. Adaptive prefetch can use source paths in your first request. Prefetched files stay local until requested. Prediction never writes, runs commands or connects to the network.'),
      tr('使用兼容 API 追问旧对话时，可从同一会话预选往轮文段。不会跨任务搜索。','When you ask about an earlier discussion on a compatible API, relevant excerpts may be selected from that same conversation. Other tasks are excluded.'),
      scope ? tr('本机记住此工作区的选择。可随时点同一开关关闭。','Saved on this device for this workspace. Use the same switch to turn it off.') :
        tr('尚未选择工作区，此次开启只对当前草稿生效。','No workspace selected. This choice applies only to the current draft.')
    ];
    const actions = el('div','actions');
    const cancel = button('anticipationCancel','secondary',()=>panel.close());
    cancel.textContent = tr('取消','Cancel');
    const confirm = button('anticipationConfirm','primary',()=>{ panel.close(); choose(true); });
    confirm.textContent = tr('启用','Enable');
    actions.append(cancel,confirm);
    body.replaceChildren(project,...points.map(line=>el('p','',line)),actions);
    panel.showModal(); cancel.focus();
  }
  function renderSwitch() {
    toggle.hidden = local || $('composer').hidden;
    toggle.disabled = loading || !!view?.busy || !!view?.resolving || $('prompt').disabled;
    toggle.setAttribute('aria-checked',String(enabled));
    schedule();
    renderLabel();
  }

  function renderLabel(){
    const prepared=enabled&&ready>0&&performance.now()<expires;
    if(prepared)toggle.dataset.ready=String(ready);
    else delete toggle.dataset.ready;
    toggleText.textContent=prepared?tr('预测准备就绪','Prepared')+' · '+ready:tr('预测上下文','Predictive context');
    toggle.title = enabled
      ? tr('已开启。本轮附件和 @ 引用的精选内容可直接带入模型。点此关闭。','On. Selected content from attachments and @ mentions can reach the model. Click to disable.')
      : tr('提前准备工具与材料，查看范围并开启','Prepare likely tools and excerpts. Review scope and enable.');
    if(prepared)toggle.title=tr('本机已处理附件，尚未发送。是否采用取决于提问。','Ready locally. No request sent. Use depends on the question.')+' '+toggle.title;
  }

  function renderRail() {
    const complete=trace.phases?.at(-1)==='done';
    const current = el('span','ap-now ellipsis',complete?tr('本轮已结束','Turn complete'):label(trace.stage));
    const path = el('span','ap-chain');
    path.append(current);
    if (!complete&&trace.next && trace.next !== trace.stage && trace.stage !== 'done') {
      path.append(icon('right'),el('span','ellipsis',label(trace.next)));
    }
    const data = el('span','ap-count');
    data.append(el('span','',tr('带入 ','Included ')+count(trace.chars)+tr(' 字符',' chars')),
      el('b','',tr('预读命中 ','Read hits ')+count(trace.hits)));
    rail.classList.toggle('ap-running',!!view.busy);
    rail.replaceChildren(el('span','ap-pulse'),el('strong','',tr('预测路径','Forecast')),path,data,icon('down'));
    rail.title = tr('查看本轮预测、证据来源与实际复用','See predictions, sources and actual reuse for this turn');
  }
  // Request one source only on explicit expansion. Excerpts may contain
  // arbitrary markup. Render them as plain text even for Markdown files.
  function inspection(index){
    const {activeId:id,excerptPreview:{key}}=view;
    const fold=el('details','ap-excerpts');
    const content=el('div','ap-pieces');
    const toggle=el('summary','',tr('查看本轮带入的内容','Inspect included evidence'));
    fold.append(toggle,content);
    let revision=0;
    fold.ontoggle=async()=>{
      const ticket=++revision;
      content.replaceChildren();
      if(!fold.open)return;
      let selection;
      try{selection=await bridge.inspectExcerpts({id,key,index});}catch{}
      if(!fold.isConnected||!detail.panel.open||!fold.open||ticket!==revision||
         view.activeId!==id||view.excerptPreview?.key!==key)return;
      if(!selection){content.textContent=tr('本轮片段已清除。','This preview has expired.');return;}
      const {facts,spans}=selection;
      if(facts.length)content.append(el('b','',tr('本机提取与计算','Local extraction and calculations')),
        el('pre','',facts.join('\n')));
      for(const s of spans){
        const pos=Number.isInteger(s.line)?tr('第 ','Line ')+count(s.line)+tr(' 行起',''):
          Number.isInteger(s.offset)?tr('位置 ','Offset ')+count(s.offset):tr('摘录','Excerpt');
        content.append(el('b','',selection.id+'  ·  '+pos+'  ·  '+count(s.text.length)+tr(' 字符',' chars')),
          el('pre','',s.text));
      }
      content.append(el('small','',tr(
        '仅显示本轮首发选段和本机提取结果。位置从 0 开始，按 UTF-16 计。切换任务或再次发送后清除预览。',
        'Initial excerpts and local results only. Offsets use UTF-16 and start at 0. This preview clears on navigation or the next turn.')));
    };
    return fold;
  }
  function renderDetail() {
    const {heading,body,close} = detail;
    heading.textContent = tr('预测路径','Forecast');
    close.ariaLabel = tr('关闭','Close');
    const steps = trace.steps || [];
    const route = el('div','ap-stages');
    const sequence = trace.route?.length ? trace.route : [trace.stage,trace.next].filter(Boolean);
    const match = sequence.findLastIndex((stage,i)=>stage===trace.stage && sequence[i+1]===trace.next);
    const current = match<0 ? sequence.lastIndexOf(trace.stage) : match;
    // Keep a looping tool trace from displacing the evidence table.
    const start = Math.max(0,current-2);
    if (start) route.append(el('span','','…'));
    for (let i=start; i<sequence.length; ++i) {
      const chip = el('span','',label(sequence[i]));
      if (i===current) chip.className='ap-current';
      else if (i===current+1 && sequence[i]===trace.next) chip.className='ap-next';
      if (route.childElementCount) route.append(icon('right'));
      route.append(chip);
    }
    const summary = el('div','ap-metrics');
    const metrics = [
      [count(trace.chars),tr('带入字符','Included chars')],
      [count(trace.hits),tr('请求命中','Tool hits')],
      [count(steps.filter(s=>s.status==='ready').length),view.busy?tr('已预备','Prepared'):tr('预备未用','Unused')],
      [count(trace.requests),tr('API 请求','API requests')]
    ];
    for(const [value,name] of metrics) {
      const metric = el('div');
      metric.append(el('strong','',value),el('span','',name)); summary.append(metric);
    }
    const info = el('p','ap-guide',tr('本机推测当前阶段和后续路径。候选评分用于排序，实际操作以工具记录为准。','Local predictions rank likely next steps. Check the tool records for actions taken.'));
    const next = el('div','ap-candidates');
    for(const item of (trace.predictions||[]).slice(0,5)) {
      const candidate = el('span');
      candidate.append(label(item.tool),el('b','',count(item.score)));
      const reason = String(item.reason || '');
      candidate.title = tr(reason.split(' + ').map(key=>reasons.get(key)||key).join(' + '),reason);
      next.append(candidate);
    }
    const sourceCount = new Set(steps.map(s=>s.source).filter(Boolean)).size;
    const sources = el('h3','ap-section',tr('本轮工具与来源','Tools and sources')+' · '+count(sourceCount));
    const list = el('div','ap-work');
    for(const step of steps) {
      const row = el('div','ap-row');
      const file = el('span','ap-source ellipsis',step.source || '—');
      file.title = step.source || '';
      const amount = [
        Number.isFinite(step.chars) ? count(step.chars)+tr(' 字符',' chars') : '',
        Number.isFinite(step.ms) ? count(step.ms)+' ms' : ''
      ].filter(Boolean).join(' · ');
      const status = step.status==='ready' && !view.busy ? tr('预备未用','Unused') : label(step.status);
      const badge = el('span','ap-badge',status);
      badge.dataset.status = step.status;
      row.append(el('strong','',label(step.tool)),file,el('small','',amount),badge);
      list.append(row);
    }
    if(!steps.length) list.append(el('p','',tr('还没有工具准备记录。','No tool preparation recorded yet.')));
    const foot = el('p','ap-note',tr('带入指随请求打包的证据。命中只计模型实际请求后复用的结果。未报告的请求数显示为 —。','Included evidence travels with the request. Hits count only results later requested and reused. A dash means usage was unavailable.'));
    const parts = [route,info,summary];
    if(trace.policy){
      const p=trace.policy;
      const group=el('div','ap-policy');
      group.append(el('strong','',label(p.mode)));
      const amount=el('span','',count(p.sentChars)+' / '+count(p.sourceChars)+tr(' 字符',' chars'));
      group.append(amount);
      const bar=el('progress');
      bar.max=Math.max(1,p.sourceChars);
      bar.value=Math.min(bar.max,p.sentChars);
      bar.ariaLabel=tr('带入字符与材料长度','Included and source characters');
      group.append(bar);
      const help=tr('仅统计首发原文与索引，不含工具补读。','Initial excerpts and indexes only. Subsequent reads are excluded.');
      const reason={
        coverage:tr('此任务要求完整覆盖，已禁用相关性抽样。超限内容仍需按页读取，请核对截断提示。','Sampling disabled for full coverage. Longer material needs paging. Check truncation.'),
        reuse:tr('近期已提供相同的完整附件。模型可再次按需读取。','The same complete attachment was shared recently. The model can request it again.'),
        full:tr('保留原文，避免对短材料重复加工。','Full text preserves short sources without repeated processing.'),
        ranked:tr('按问题匹配原文片段，保留原始位置供复核。','Passages are matched to this question and keep their source offsets.')
      }[p.mode];
      const account={
        identical:reason,
        pinned:tr('保留的附件按问题逐轮补充。已发送的部分在同一会话内沿用，仍可按需补读。','Adds new sections from the pinned document. Earlier portions remain in this thread and can be read again.'),
        collection:tr('把多份材料放在一起查找相关内容。每份保留出处，匹配更强的材料多选几段。','Compared passages across attachments. Each source stays identifiable, with more space for stronger matches.'),
        reference:tr('从 @ 引用的文件中，按报错位置和符号选取原始代码行。','Selected lines in the @ reference by error location and symbol.'),
        anchors:tr('按报错位置与相关符号选取原始代码行，可按需补读。','Selected original source lines by error location and symbol. More lines remain available.'),
        continue:tr('沿用上轮已分享的部分源码，模型仍可按需补读。','Reusing the previous source excerpts. Additional lines remain available.'),
        contiguous:tr('修复需要连贯源码，已带入这份附件的全文。初始输入可能增加，可减少分段补读。','The full attached source is included for this repair. More initial input may reduce follow-up reads.'),
        symbols:tr('优先定位相关符号与附近的源码，保留补读途径。','Prioritized relevant symbols and their surrounding source. Additional ranges remain available.'),
        backoff:tr('上次选段后仍需多次补读，本轮恢复常规预览。','Earlier excerpts required additional reads. Using the original preview now.'),
        margin:tr('计入标签、位置和工具说明后，缩短输入的收益太小，保留原始预览。','The excerpts would save too little after metadata. Using the original preview.'),
        fits:tr('原始预览足够容纳全文。','The complete text fits in the regular preview.'),
        widen:tr('上次补读过材料，已扩大本轮选段范围。','The previous turn read more material. The excerpt budget was increased.'),
        ambiguous:tr('问题与原文匹配较弱，保留常规预览和按页读取。','Weak matches. Kept the regular preview with paging.'),
        cached:tr('根据缓存输入单价保留更多相关原文，仍可按需补读。','Kept more evidence based on the cached-input rate. Further reading remains available.')
      }[p.reason];
      group.append(el('p','',account||reason||help));
      if(Number.isFinite(p.standardChars)&&p.standardChars!==p.promptChars) {
        group.append(el('small','',tr('首发消息长度 ','Initial message length ')+count(p.standardChars)+' → '+count(p.promptChars)+tr(' 字符，未计服务端附加内容',' chars before client additions')));
      }
      if(trace.prepared?.length){
        const early=trace.prepared.filter(r=>r.early).length;
        const wait=trace.prepared.reduce((a,r)=>a+r.waitMs,0);
        group.append(el('small','',tr('已用后台准备 ','Used local preparation ')+early+' / '+trace.prepared.length+
          tr(' 项在发送前就绪，等待 ',' ready before send, waited ')+wait.toFixed(1)+' ms'));
      }
      for(const [index,item] of (p.items||[]).entries()){
        const row=el('div','ap-evidence');
        const name=el('b','ellipsis',item.name);
        name.title=item.name;
        row.append(name,el('span','',item.truncated?tr('材料已截断','Truncated'):label(item.mode)));
        if(item.reason==='pinned'){
          row.append(el('small','',tr('本次连续保留期间已发送 ','Sent while pinned ')+count(item.covered)+' / '+count(item.sourceChars)+tr(' 字符。未计补读。',' chars. Additional reads excluded.')));
        }
        if(item.mode==='ranked'||item.mode==='full'){
          const cache=item.cacheRatio===null?tr('未计折扣','no discount assumed'):tr('缓存单价 ','cache price ')+Math.round(item.cacheRatio*100)+'%';
          const detail=tr('轮输入估算 · 原文 ',' turn input estimate · full ')+count(item.fullCost)+tr('，选段 ',' / passages ')+count(item.excerptCost)+' · '+cache;
          row.append(el('small','',item.turns+detail));
        }
        if(item.match==='paragraphs')row.append(el('small','',tr('优先保留相关段落和小标题。','Matched whole paragraphs and nearby headings.')));
        if(view.excerptPreview?.available?.[index])row.append(inspection(index));
        group.append(row);
      }
      group.append(el('small','',tr('按字符粗估的普通输入等价值，实际 Token 以用量面板为准。','Input equivalents use character estimates. See usage for reported tokens.')));
      parts.push(group);
    }
    if(trace.extremes?.length){
      const reference=el('div','ap-numbers');
      for(const item of trace.extremes){
        const origin=item.source+' · '+item.column+' '+(item.metric==='max'?tr('最大值','max'):tr('最小值','min'));
        const cell=el('div');
        cell.append(el('b','',item.value),el('span','ellipsis',origin));
        if(!item.mentioned)cell.append(el('strong','',tr('回复未出现此值','Absent from reply')));
        cell.title=origin;reference.append(cell);
      }
      parts.push(el('h3','ap-section',tr('独立核算 · 仅在本机显示','Independent local check')),reference);
    }
    if(next.childElementCount) {
      const stats = Number.isFinite(trace.confidence) ? ' · '+tr('最高分 ','Top score ')+count(trace.confidence)+'/100' : '';
      const learned = trace.learned ? ' · '+tr('参考任务 ','Past tasks ')+count(trace.learned) : '';
      parts.push(el('h3','ap-section',tr('候选工具与评分','Tool candidates and scores')+stats+learned),next);
    }
    if(trace.matches?.length){
      const matches=el('div','ap-numbers');
      for(const item of trace.matches){
        const origin=item.kind==='prompt'?tr('用户提问','Prompt'):!item.source?tr('未在摘录中找到','No match in excerpts'):
          item.source+' · '+(item.kind==='text'?tr('原文','Excerpt'):tr('本机统计','Local aggregate'));
        const cell=el('div');
        cell.append(el('b','',item.value),el('span','ellipsis',origin));
        cell.title=origin;matches.append(cell);
      }
      parts.push(el('h3','ap-section',tr('回复数字与来源','Response values and sources')),matches,
        el('p','ap-guide',tr('仅比对提问、带入片段和本机统计中的同值数字，请核对单位和语义。','Matches numbers in the prompt and included evidence only. Check units and meaning.')));
    }
    const y = body.scrollTop;
    body.replaceChildren(...parts,sources,list,foot);body.scrollTop=y;
  }
  function sync(state,choice) {
    const changed = state.activeId !== view?.activeId || state.cwd !== scope;
    if(changed)clearReady();
    if(changed||view?.excerptPreview?.key!==state.excerptPreview?.key)detail.body.replaceChildren();
    if (changed) { detail.panel.close(); disclosure.panel.close(); }
    view = state; provider=choice.provider;local = provider === 'local';
    if (scope!==state.cwd || (!state.cwd && changed)) {
      scope = state.cwd;
      void restore(scope);
    }
    renderSwitch();
    trace = state.anticipation;
    if (!trace) { rail.hidden = true; detail.panel.close(); stamp = null; return; }
    const key = JSON.stringify([document.documentElement.lang,view.busy,view.excerptPreview?.key,trace]);
    if (key === stamp) return;
    stamp = key; rail.hidden = false;
    renderRail();
    if (detail.panel.open) renderDetail();
  }
  return {sync, schedule, enabled:()=>enabled && !local && !loading};
}
