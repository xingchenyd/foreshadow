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
    const button=node('button',item.provider==='codex'?'Codex':item.model);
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
    Array.from(tabs.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===active)));
    const data=item.tasks[key]||item[key],{off,on,reductionPct:r,pairs}=data;
    const gist=$('trialGist');
    const metric=node('strong',pairs?(r.ms>0?'−':r.ms<0?'+':'')+Math.abs(r.ms).toFixed(2)+'%':'—');
    const incomplete=off.completed<pairs||on.completed<pairs;
    const summary=!pairs ? t('两组同时通过校验的任务为 0 对','No pairs passed in both arms')
      : incomplete ? t('累计耗时变化 · 含超时，未控制答题质量','Elapsed time including timeouts · unequal quality')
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
    lines.append(node('p',item.model+' · '+tagline));
    const table=$('trialRows');table.replaceChildren();
    for(const [id,label] of [['passed',t('关键值通过','Key checks')],['requests',t('模型请求','Model requests')],['tools',t('工具调用','Tool calls')],['total',t('总 Token','Total tokens')],['cached',t('已缓存输入','Cached input')],['uncached',t('非缓存输入','Uncached input')],['output',t('输出','Output')]]){
      const row=node('tr'),format=v=>id==='passed'?v+' / '+pairs:number(v);
      row.append(node('th',label),node('td',format(off[id])),node('td',format(on[id])));table.append(row);
    }
    const detail=item.provider==='codex'
      ?t('Codex 未提供底层模型请求次数。表内工具调用单列统计。正向收益主要出现在主动提供材料后，本组没有附件预备页命中。','Codex did not expose model request counts. Tool calls are separate. Gains appeared with evidence supplied up front. No prepared attachment pages were reused in this sample.')
      :t('本机 CPU 运行 Qwen。模型请求按兼容 API 实际发起次数计。若关键值没有通过，请同时考虑任务质量。','Local CPU inference. Requests count compatible API attempts. Interpret the timing alongside the quality checks.');
    const missing=pairs>0&&incomplete;
    $('trialNote').textContent=(missing?t('有未完整返回的运行。保留耗时与请求，涉及缺失用量的 Token 合计显示为 —。可切换到“两边均完成”。','Some runs did not finish. Time and requests include these runs. Incomplete token totals show —. Select Both completed. '):'')+detail+t(' 总 Token 包含已缓存输入，变化比例不能换算为订阅额度。',' Total tokens include cached input. These changes do not measure billing or quota.');
  }
  window.renderTrials=render;
  render();
})();
