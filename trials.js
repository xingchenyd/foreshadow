'use strict';
(()=>{
  const $=id=>document.getElementById(id);
  if(!$('trials')||!window.trialData?.studies)return;
  const {studies,model,gates}=window.trialData;
  const node=(tag,content)=>{
    const el=document.createElement(tag);
    if(content!=null)el.textContent=content;
    return el;
  };
  const t=(cn,en)=>document.documentElement.lang==='en'?en:cn;
  const number=(n,d=0)=>n.toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d});
  const percent=n=>(n>0?'+':n<0?'−':'')+number(Math.abs(n),2)+'%';
  const seconds=n=>number(n/1000,2)+' s';
  const labels=()=>({codex:t('Astra · 极高','Astra · XHigh'),agy:t('Neon · 极高','Neon · XHigh')});
  const tabs=$('trialModels'),picker=$('trialTask'),axis=$('trialMeasure');
  let provider='codex',key='workspace',metric='ms';
  const categories=()=>[
    [t('初测','Initial study'),['workspace','S','F','T','G','W']],
    [t('分项复测与新样本','Follow-ups and new samples'),['articles','pin','short','pinAll','repair','tables','tableCheck','chinese','meeting','meetingOff']],
    [t('会话和缓存','History and cache'),['history','recent','restart','focus']],
    [t('工具对照 · 仅 Astra','Tool comparisons · Astra only'),['tableTool','navigation','adjacent']]
  ];
  for(const p of Object.keys(model)){
    const button=node('button');
    button.type='button';button.dataset.run=p;button.title=model[p];
    button.onclick=()=>{
      provider=p;
      if(!studies[key]?.[p])key='workspace';
      if(p==='agy'&&metric==='credits')metric='ms';
      render();
    };
    tabs.append(button);
  }
  for(const name of ['ms','tokens','credits']){
    const button=node('button');
    button.type='button';button.dataset.metric=name;
    button.onclick=()=>{metric=name;renderGraph();};
    axis.append(button);
  }
  picker.onchange=()=>{key=picker.value;render();};
  // Each key represents one within-provider comparison. Separate revisions,
  // adapters and overlapping cases are deliberately kept out of the first sum.
  function descriptions(){
    const s=t('普通','Usual'),a=t('预测','On'),p=t('保留','Pinned'),n=t('续聊','Native');
    const cases={
      workspace:[t('桌面任务合计','All desktop tasks'),s,a,
        t('初测 30 个任务。问答按题计，零售、交付与修复按整项计。不同任务的耗时相差很大，少数长任务会影响合计。','Initial 30 cases. We count individual questions for QA and entire tasks for retail, deliverables and repairs. A few long tasks can dominate.')],
      S:['SCBench',s,a,t('10 篇英文长文，39 个选择题。每轮重新附上原文，整篇共用一个会话。','Ten long texts and 39 English multiple-choice questions. We reattach the source for each turn on one thread per book.')],
      F:['ConvFinQA',s,a,t('六份财报，34 问。两组送出的正文相同。差异反映服务和作答波动，不能归因于选段。','Six financial dialogues and 34 questions. Identical prompts in both arms. Differences reflect variation in the service and responses.')],
      T:['τ²-bench · Retail',s,a,t('六项零售业务。顾客对话和工具调用流程由脚本控制，模型提出操作，按模拟数据库最终状态和确认步骤判定。','Six retail tasks with a scripted customer and tool flow. The model proposes actions. Checks cover confirmation and the final simulated database state.')],
      G:['GDPval',s,a,t('四个两轮交付任务。按文件内容与关键词检查表格和备忘录。同义表达可能漏判。','Four two-turn deliverables. File and keyword checks of spreadsheets and memos can miss paraphrases.')],
      W:['SWE-bench Verified',s,a,t('初测给出问题和已知源文件。先诊断，再生成修改。新版调整了选段方式，复测另列。','Initial repairs on four known files. Diagnose and propose edits. The revised source selection has a separate trial.')],
      articles:['MultiHop-RAG',s,a,t('每组六篇报道，连续三问。答案和两篇来源都正确才算通过。36 道题在每种设置下各问两次。','Six articles per thread, three questions per group. The answer and both source IDs must match. 36 questions were asked twice per setting.')],
      pin:[t('QuALITY · 保留长文','QuALITY · Pinned articles'),s,p,t('六篇文章各十问。两组都沿用会话并能补读。预测组分轮提供原文。这六篇也用于下方的缓存实验。','Ten questions on each of six articles. Both keep the conversation and can reread. The pinned strategy introduces text in stages. The cache study reuses these texts.')],
      short:[t('QuALITY · 追加样本','QuALITY · Additional set'),s,p,t('换四篇较短的文章重复十轮问答，检验保留原文在另一组材料上是否仍有收益。','Four other, shorter articles. Ten turns per article test whether the effect transfers to other sources.')],
      pinAll:[t('QuALITY · 十篇合计','QuALITY · All ten'),s,p,t('Neon 采用条件须在长文组和十篇合计上均满足。合计复用前两行的六篇与四篇文章，没有重复计入实验规模。','Neon must meet the criteria on the six longer articles and on all ten. This combines the two sets above without adding runs.')],
      repair:[t('SWE-bench · 重新选段','SWE-bench · Source windows'),s,t('选段','Windows'),t('八个已知源文件的两轮修复，含初测中的四个。按符号定位上下文。候选修改需通过官方隔离镜像中的指定测试。','Two-turn repairs on eight known files, including the four initial issues. Select by source symbols. Patches must pass the designated tests in official isolated images.')],
      tables:[t('DataBench · 首组','DataBench · Original'),s,t('选列','Fields'),t('六张完整 CSV，每张连问五题，按官方比较器评分。早期读取器拒绝超过六位小数的部分计算。','Five questions on each of six complete CSV files, scored with the official comparator. Some operations exceeded the earlier six-place decimal limit.')],
      tableCheck:[t('DataBench · 新题','DataBench · New questions'),s,t('选列','Fields'),t('同样六张表，换 30 道题。两组都使用支持 18 位小数的读取器。请只比较本组内的结果。','Same six tables, 30 different questions. Both arms use the reader supporting up to 18 decimal places. Compare within this run only.')],
      chinese:['LongBench · MultiFieldQA-zh',s,a,t('超过常规预览长度的全部 19 道中文题。六篇单问，六篇连续提问。中文分词 F1 是平均分，满分表示词频匹配。','All 19 Chinese questions over the preview limit. Six single and six multi-question documents. Mean word F1 measures normalized word overlap.')],
      meeting:[t('LongBench · 会议发言','LongBench · Speaker turns'),t('选段','Excerpts'),t('按发言','Speakers'),t('QMSum 的 14 份会议记录，每份连问四题。比较常规选段与按发言选段。后者可沿用前两轮中的相同原文。ROUGE-L 衡量答案与参考摘要的文本重合度，不能判断事实是否正确。','Four questions on each of 14 QMSum meetings. Compare passage selection with speaker turns and exact reuse from the preceding two turns. ROUGE-L measures overlap with reference summaries. It cannot verify facts.')],
      meetingOff:[t('LongBench · 会议预览','LongBench · Meeting preview'),t('预览','Preview'),t('按发言','Speakers'),t('同一批 QMSum 会议记录。比较普通预览与按发言选段。两侧都能回查原文。按发言组与上一个对照共用同一组记录。','The same QMSum transcripts. Compare a standard preview with selection by speaker. Both can consult the full text. This comparison uses the same speaker runs as the preceding test.')],
      history:[t('LongMemEval · 回查范围','LongMemEval · Recall scope'),t('扩展','Wider'),t('精选','Focus'),t('22 个历史问答任务。两组都查早期对话，一组保留最近六对问答和相关消息，另一组保留最近一对和相关片段。','22 history questions. Both retrieve earlier messages. Compare six recent pairs plus matches with one recent pair and focused passages.')],
      recent:[t('LongMemEval · 近期对话','LongMemEval · Recent only'),t('近期','Recent'),t('精选','Focus'),t('相同 22 个任务，只保留最近六组问答时容易漏掉早期事实。两组都由脚本加入公开上下文。','Same 22 tasks. The recent-only six-pair window often misses early facts. Both arms use scripted public context.')],
      restart:[t('QuALITY · 每问重开','QuALITY · Restart each turn'),n,t('重开','Restart'),t('六篇文章，每篇十问。续聊只在首问附全文。重开时每次重新提供原文和当前题目。客户端重开仍可能命中服务端缓存。','Six articles, ten questions each. The native thread gets the article once. Each restart resends the text with the current question. Server caches may still apply.')],
      focus:[t('QuALITY · 重开并选段','QuALITY · Restart with excerpts'),n,t('选段','Excerpts'),t('同样的六篇文章。每次重开只带选段，与保留完整会话对比。两种做法都可能用到服务端缓存。','The same six articles. Compare the retained thread with restarting from selected passages. Both can still hit the service cache.')],
      tableTool:[t('DataBench · 查表工具','DataBench · Table tool'),t('分页','Pages'),t('查表','Query'),t('Astra 单独诊断。首组问题只用常规预览，两组都可翻页。右侧额外提供本地查表，工具说明也占用上下文。','Astra diagnostic on the first set. Ordinary previews and page reads on both sides. The right side adds query_table, whose schema also uses context.')],
      navigation:[t('SWE-bench · 项目预读','SWE-bench · Project prefetch'),t('缓存','Cache'),t('预读','Prefetch'),t('Astra 在八个项目快照中查找源文件并给出修改。题目相同，没有另附目标文件。预读命中只统计实际读取用到的预测。','Astra searches eight project snapshots and proposes patches. Identical prompts with no extra target file. Hits require a read to use a prediction.')],
      adjacent:[t('SWE-bench · 邻近代码','SWE-bench · Search context'),t('匹配行','Matches'),t('可扩展','Context'),t('在同样八个项目中都启用自适应预读。右侧允许模型明确请求搜索匹配行附近的代码。','Adaptive prefetch on both arms in the same eight projects. The right side allows explicit requests for lines around a match.')]
    };
    return cases;
  }
  function renderGraph(){
    const row=studies[key][provider];
    const [,left,right]=descriptions()[key];
    const metrics={ms:t('耗时','Time'),tokens:'Token'+t('','s'),credits:t('估算积分','Est. credits')};
    for(const button of axis.children){
      const k=button.dataset.metric;
      button.hidden=k==='credits'&&provider==='agy';
      button.textContent=metrics[k];button.setAttribute('aria-pressed',String(metric===k));
    }
    const a=row.left[metric],b=row.right[metric],bounds=row.interval?.[metric];
    const delta=a?100*(b/a-1):null;
    const change=metrics[metric]+t('变化 · 包含未通过的任务',' change · includes failed checks');
    const gist=$('trialGist');
    gist.replaceChildren(node('strong',delta===null?'—':percent(delta)),node('span',change));
    const lines=$('trialBars');
    lines.replaceChildren();
    const fmt=metric==='ms'?seconds:n=>number(n,metric==='credits'?2:0);
    for(const [label,value] of [[left,a],[right,b]]){
      const line=node('div'),bar=node('i');
      bar.style.setProperty('--bar',(100*value/Math.max(a,b,1))+'%');
      line.append(node('span',label),bar,node('b',fmt(value)));
      lines.append(line);
    }
    const unit=t(row.cases+' 个样本 · '+row.pairs+' 对',row.cases+' cases · '+row.pairs+' pairs');
    const wins=metric==='tokens'?t(row.fewerTokens+' 对用量更少',row.fewerTokens+' used fewer tokens'):
      metric==='credits'&&row.fewerCredits!=null?t(row.fewerCredits+' 对积分更少',row.fewerCredits+' cost less'):
      t(row.faster+' 对更快',row.faster+' faster');
    const note=node('p',unit+' · '+wins);
    // The exported intervals are savings. Turn them into change intervals
    // with the same signs as the graph, so a larger time has a plus sign.
    if(bounds)note.append(node('br'),t('95% 区间 ','95% interval ')+percent(-bounds[1])+' – '+percent(-bounds[0]));
    const cost=metric==='credits'||metric==='ms'&&provider==='codex';
    const out=row.outcomes[cost?'credits':'tokens'];
    const count=out.fasterLowerNoLoss+'/'+row.pairs;
    const outcome=node('small',cost?
      t(count+' 对同时省时、省预估积分，得分未降',count+' faster with lower estimated credits and no score loss'):
      t(count+' 对同时省时、少用 Token，得分未降',count+' faster with fewer tokens and no score loss'));
    if(metric!=='ms'&&out.positiveBase){
      const high=out.atLeast150+'/'+out.positiveBase;
      outcome.append(node('br'),cost?
        t(high+' 对预估积分达到对照的 1.5 倍或以上',high+' used ≥ 1.5× the baseline estimated credits'):
        t(high+' 对 Token 达到对照的 1.5 倍或以上',high+' used ≥ 1.5× the baseline tokens'));
    }
    note.append(outcome);
    lines.append(note);
  }
  let queueCase='total';
  function scheduleView(){
    const schedule=window.learningData?.schedule,rows=$('scheduleRows');
    if(!schedule||!rows)return;
    for(const button of $('queueChoice').children){
      button.setAttribute('aria-pressed',String(queueCase===button.dataset.queue));
      button.onclick=()=>{queueCase=button.dataset.queue;scheduleView();};
    }
    rows.replaceChildren();
    for(const [p,name] of [['codex','Astra'],['agy','Neon']]){
      const data=schedule[p],view=queueCase==='total'?data:data.pairs[queueCase];
      const block=node('article'),head=node('h3',name);
      block.dataset.provider=p;
      block.append(head);
      for(const key of ['ms','tokens']){
        const a=view.default[key],b=view.columns[key],line=node('div');
        const format=v=>key==='ms'?number(v/1000,3)+' s':number(v);
        line.className='queue-measure';
        line.append(node('span',key==='ms'?t('耗时','Time'):'Tokens'),
          node('b',format(a)+' → '+format(b)),node('em',percent(100*(b/a-1))));
        if(b>a)line.classList.add('increase');
        block.append(line);
      }
      const {next}=data,accepted=next.action==='columns';
      const decision=node('div');
      decision.className='queue-choice';
      decision.append(node('strong',accepted?t('第三题 · 自动沿用共享字段名','Case 3 · shared fields retained'):t('第三题 · 保留默认记录','Case 3 · stayed with defaults')));
      const pair=data.pairs[1],delta=percent(100*(pair.columns.ms/pair.default.ms-1));
      decision.append(node('p',accepted?
        t('两题用时都缩短，Token 消耗也都降低。','Both cases took less time and used fewer tokens.'):
        t('第二题耗时 '+delta+'，超过单题 10% 的上限。','Case 2 took '+delta+' longer, above the 10% limit.')));
      const result=next.pass?t('通过','Passed'):t('未通过','Failed');
      decision.append(node('small',result+' · '+number(next.ms/1000,3)+' s · '+number(next.tokens)+' tokens'));
      block.append(decision);
      rows.append(block);
    }
  }
  function evidence(){
    const h=$('highlights'),rows=$('learningRows');
    const lang=document.documentElement.lang;
    if(h.dataset.lang===lang)return;
    h.dataset.lang=lang;
    scheduleView();
    h.replaceChildren();rows.replaceChildren();
    for(const [id,name] of [['repair','SWE-bench'],['tableCheck','DataBench'],['pin','QuALITY'],['articles','MultiHop-RAG']]){
      const {left,right}=studies[id].codex;
      const button=node('button');
      button.type='button';button.dataset.study=id;
      const title=node('span',name+' ↘');
      const detail=node('small',number(left.correct)+' → '+number(right.correct)+' / '+number(left.checks));
      const savings=node('strong',percent(100*(right.tokens/left.tokens-1)));
      const unit=node('span','Tokens');
      const time=node('span',t('耗时 ','Time ')+percent(100*(right.ms/left.ms-1)));
      button.append(title,detail,savings,unit,time);
      button.onclick=()=>{
        key=id;provider='codex';metric='tokens';render();
        $('comparison').scrollIntoView({block:'start'});
        picker.focus({preventScroll:true});
      };
      h.append(button);
    }
    for(const p of ['codex','agy']){
      if(!window.learningData?.[p])continue;
      const item=window.learningData[p],line=node('div');
      line.append(node('b',p==='codex'?'Astra':'Neon'));
      for(const k of ['ms','tokens']){
        const a=item.default[k],b=item.compact[k],field=node('span');
        const format=v=>k==='ms'?number(v/1000,3)+' s':number(v);
        field.append(node('small',k==='ms'?t('默认 → 精简 · 耗时','Default → compact · time'):'Tokens'),
          node('strong',format(a)+' → '+format(b)),node('em',percent(100*(b/a-1))));
        line.append(field);
      }
      rows.append(line);
    }
  }
  function render(){
    evidence();
    const text=descriptions();
    const [title,left,right,description]=text[key];
    for(const b of tabs.children){
      b.textContent=labels()[b.dataset.run];
      b.setAttribute('aria-pressed',String(b.dataset.run===provider));
    }
    const signature=document.documentElement.lang+provider;
    if(picker.dataset.version!==signature){
      picker.replaceChildren();
      for(const [label,keys] of categories()){
        const group=node('optgroup');
        group.label=label;
        for(const option of keys){
          if(studies[option]?.[provider])group.append(new Option(text[option][0],option));
        }
        if(group.children.length)picker.append(group);
      }
      picker.dataset.version=signature;
    }
    picker.value=key;
    picker.title=title;
    const data=studies[key][provider],agy=provider==='agy';
    renderGraph();
    $('trialLeft').textContent=left;
    $('trialRight').textContent=right;
    const table=$('trialRows');
    table.replaceChildren();
    const field=(id,label,fmt=n=>number(n))=>{
      const l=id==='f1'?data.f1?.left:data.left[id];
      const r=id==='f1'?data.f1?.right:data.right[id];
      if(l==null||r==null)return;
      const row=node('tr'),header=node('th',label);
      row.dataset.metric=id;header.scope='row';
      row.append(header,node('td',fmt(l)),node('td',fmt(r)));
      table.append(row);
    };
    if(data.f1)field('f1',key.startsWith('meeting')?'ROUGE-L':t('中文 F1','Chinese F1'),n=>number(n,2));
    else field('correct',key==='articles'?t('答案与来源','Answer + sources'):t('判据通过','Checks passed'),n=>n+' / '+data.left.checks);
    if(key==='articles'){
      field('labels',t('回答正确','Correct answer'),n=>n+' / '+data.left.checks);
      field('sources',t('来源正确','Correct sources'),n=>n+' / '+data.left.checks);
    }
    field('turns',t('问答轮数','Turns'));
    field('ms',t('累计耗时','Wall time'),seconds);
    field('tokens',t('总 Token','Total tokens'));
    field('input',t('输入','Input'));
    field('cached',t('缓存读取','Cache reads'));
    field('fresh',t('非缓存输入','Uncached'));
    field('output',t('输出','Output'));
    field('credits',t('估算积分','Est. credits'),n=>number(n,2));
    field('tools',t('工具调用','Tool calls'));
    if(key!=='navigation'&&key!=='adjacent'&&(data.left.reads||data.right.reads)){
      field('reads',t('材料补读','Source reads'));
      if(data.left.hits||data.right.hits)field('hits',t('预备页命中','Staged page hits'));
    }
    if(!agy){
      field('tableCalls',t('其中查表','Table calls'));
      field('tableErrors',t('查表失败','Query errors'));
      if(key==='navigation')field('projectReads',t('文件读取','File reads'));
      if(key==='navigation')field('projectCache',t('普通缓存','Regular cache'));
      if(key==='navigation')field('projectAttempted',t('预读次数','Prefetches'));
      if(key==='navigation')field('projectHits',t('已完成命中','Ready hits'));
      if(key==='navigation')field('projectJoined',t('进行中命中','In flight'));
      field('requested',t('邻近行请求','With context'));
    }
    const gate=gates?.[provider]?.[key];
    $('trialNote').textContent=description;
    if(typeof gate==='boolean'){
      const note=node('strong',gate?t('达到采用标准','Criteria met'):t('未达到采用标准','Criteria missed'));
      note.className='trial-decision';
      $('trialNote').prepend(note);
    }
    if(data.right.withShared!=null){
      const n=number(data.right.withShared), chars=number(data.right.sharedChars);
      $('trialNote').append(t(' 其中 '+n+' 轮沿用原文，共 '+chars+' 个字符。',' Across '+n+' turns, '+chars+' characters were reused.'));
    }
    const rates=agy?
      t('Neon 按客户端上报的总量展示，缓存读取与输入不可相加。无可靠的订阅额度换算。','Neon totals come from the client. Never add cache reads to input. No reliable conversion to plan units.'):
      t('Astra 按 Standard 费率估算积分。缓存已含在输入中，实际订阅扣量未测。','Astra credits use Standard rates. Input includes cached tokens. Actual plan debits were not measured.');
    $('trialRates').textContent=rates+' '+t('工具次数不等于模型请求数。区间按样本成对重采样，仅供参考。结果不代表官方榜单。','Tool calls do not measure model requests. Intervals resample paired cases. These are samples outside official leaderboards.');
    const doc=key.startsWith('table')?'TABLES':key==='chinese'?'CHINESE':key.startsWith('meeting')?'MEETINGS':'PROTOCOL';
    $('trialStudy').href='https://github.com/xingchenyd/foreshadow/blob/main/scripts/expanded/'+doc+'.md';
  }
  window.renderTrials=render;
  render();
})();
