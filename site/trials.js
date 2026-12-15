'use strict';
// Refresh with node scripts/publish-trials.cjs after the paired logs are checked in.
(()=>{
  const root=document.getElementById('trials');
  if(!root||!window.trialData?.length)return;
  const $=id=>document.getElementById(id);
  const lang=()=>document.documentElement.lang==='en';
  const t=(cn,en)=>lang()?en:cn;
  const node=(tag,content)=>{
    const e=document.createElement(tag);
    if(content!==undefined)e.textContent=content;
    return e;
  };
  const tabs=$('trialModels'),picker=$('trialTask');
  let active=0;
  const number=n=>n==null?'—':n.toLocaleString('en-US');
  for(const [idx,item] of window.trialData.entries()){
    const button=node('button');
    button.dataset.run=item.run||item.provider;
    button.type='button';button.onclick=()=>{active=idx;render();};tabs.append(button);
  }
  picker.onchange=()=>render();
  function render(){
    const item=window.trialData[active],key=picker.value||'all';
    const labels={all:t('全部任务','All tasks'),bothCompleted:t('两边均完成','Both completed'),bothPassed:t('两边均通过','Both passed'),traffic:t('年度客运统计','Passenger statistics'),brief:t('报告简写','Executive brief'),limits:t('跨文档核对','Two reports'),source:t('源码理解','Code reading')};
    if(picker.lang!==document.documentElement.lang){
      picker.lang=document.documentElement.lang;
      picker.replaceChildren(...Object.entries(labels).map(([id,label])=>new Option(label,id)));
      picker.value=key;
    }
    const effort=t('极高','XHigh');
    const names={astra:'Astra · '+effort,neon:'Neon · '+effort,codex:'Codex · 0.8',api:'Qwen · 0.8'};
    Array.from(tabs.children).forEach((b,i)=>{
      b.textContent=names[b.dataset.run]||window.trialData[i].model;
      b.title=window.trialData[i].model;
      b.setAttribute('aria-pressed',String(i===active));
    });
    const data=item.tasks[key]||item[key],{off,on,reductionPct:r,pairs}=data;
    const gist=$('trialGist');
    const metric=node('strong',pairs&&r.ms!=null?(r.ms>0?'−':r.ms<0?'+':'')+Math.abs(r.ms).toFixed(2)+'%':'—');
    const incomplete=off.completed<pairs||on.completed<pairs;
    const summary=!pairs ? t('两组同时通过校验的任务为 0 对','No pairs passed in both arms')
      : incomplete ? t('累计耗时变化 · 含未完成任务','Elapsed time including unfinished runs')
      : off.passed<pairs||on.passed<pairs ? t('累计耗时变化 · 含校验未通过的结果','Elapsed time including failed checks')
      : t('累计耗时变化','Change in elapsed time');
    gist.replaceChildren(metric,node('span',summary));
    const lines=$('trialBars');lines.replaceChildren();
    for(const [name,value] of [[t('关闭','Off'),off.ms],[t('开启','On'),on.ms]]){
      const row=node('div'),bar=node('i');
      bar.style.setProperty('--bar',(100*value/Math.max(off.ms,on.ms,1))+'%');
      row.append(node('span',name),bar,node('b',pairs?(value/1000).toFixed(2)+' s':'—'));lines.append(row);
    }
    const tagline=t(pairs+' 对中有 '+data.faster+' 对开启后更快',data.faster+' of '+pairs+' pairs were faster with preparation');
    const model=item.model+(item.provider==='codex'&&item.effort?' · '+item.effort:'');
    lines.append(node('p',model+' · '+tagline));
    const table=$('trialRows');table.replaceChildren();
    const agy=item.provider==='agy';
    const fields=[
      ['passed',t('关键值通过','Key checks')],
      ['requests',t('模型请求','Model requests')],
      ...(agy?[['responses',t('已记录的模型回复步骤','Recorded model response steps')]]:[]),
      ['tools',t('工具调用','Tool calls')],
      ['total',t('总 Token','Total tokens')],
      ['input',t('输入','Input')],
      ['cached',agy?t('缓存读取','Cache reads'):t('已缓存输入','Cached input')],
      ...(!agy?[['uncached',t('非缓存输入','Uncached input')]]:[]),
      ['output',t('输出','Output')],
      ...(agy?[['thinking',t('思考 Token','Thinking tokens')]]:[])
    ];
    for(const [id,label] of fields){
      const row=node('tr'),format=v=>!pairs?'—':id==='passed'?v+' / '+pairs:number(v);
      const header=node('th',label);header.scope='row';
      row.dataset.metric=id;
      row.append(header,node('td',format(off[id])),node('td',format(on[id])));table.append(row);
    }
    const detail=agy
      ?t('Antigravity 未提供底层请求数。仅统计带用量记录的模型回复步骤。总量优先使用 CLI 报告值，思考和缓存读取不重复累加，缓存读取也不从输入中扣除。',
         'Antigravity does not expose request counts. We count model response steps with usage records. CLI totals take precedence. Thinking and cache reads are never added again, and cache reads are never subtracted from input.')
      :item.provider==='codex'
        ?t('Codex 未提供底层请求数。工具调用单独统计。总 Token 包含已缓存输入。','Codex does not expose request counts. Tool calls are counted separately. Total tokens include cached input.')
          +(pairs&&on.hits===0?t('本组没有预备附件页命中。',' No prepared attachment pages were reused in this sample.'):'')
        :t('本机 CPU 运行 Qwen。模型请求按兼容 API 实际发起次数计。请结合关键值校验判断任务质量。','Local Qwen CPU inference. Requests count compatible API attempts. Read timing alongside the key checks.');
    const missing=pairs>0&&incomplete;
    $('trialNote').textContent=(missing?t('有未完成的任务。保留耗时与已知请求，缺失的 Token 合计显示为 —。可切换到“两边均完成”。','Some runs did not finish. Time and known requests include these runs. Incomplete token totals show —. Select Both completed. '):'')+detail+t('各组只比较同一模型开关前后的变化，不能换算为订阅额度。',' Compare settings within each model only. Changes do not measure billing or quota.');
  }
  window.renderTrials=render;
  render();
})();
