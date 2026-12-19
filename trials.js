'use strict';
// Refresh with node scripts/paired/report.cjs after the paired logs are checked in.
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
    const item=window.trialData[active],key=picker.value||'workspace';
    const labels={workspace:t('桌面任务合计','Desktop tasks'),all:t('含记忆实验','Including memory'),...Object.fromEntries(Object.keys(item.tasks).filter(k=>!['all','workspace'].includes(k)).map(k=>[k,k]))};
    if(picker.lang!==document.documentElement.lang){
      picker.lang=document.documentElement.lang;
      picker.replaceChildren(...Object.entries(labels).map(([id,label])=>new Option(label,id)));
      picker.value=key;
    }
    const effort=t('极高','XHigh');
    const names={codex:'Astra · '+effort,agy:'Neon · '+effort};
    Array.from(tabs.children).forEach((b,i)=>{
      b.textContent=names[b.dataset.run]||window.trialData[i].model;
      b.title=window.trialData[i].model;
      b.setAttribute('aria-pressed',String(i===active));
    });
    const data=item.tasks[key]||item[key],{off,on,reductionPct:r,pairs}=data;
    const gist=$('trialGist');
    const metric=node('strong',pairs&&r.ms!=null?(r.ms>0?'−':r.ms<0?'+':'')+Math.abs(r.ms).toFixed(2)+'%':'—');
    const summary=t('累计耗时变化 · 含未通过的任务','Total time change · includes failed checks');
    gist.replaceChildren(metric,node('span',summary));
    const lines=$('trialBars');lines.replaceChildren();
    for(const [name,value] of [[t('关闭','Off'),off.ms],[t('开启','On'),on.ms]]){
      const row=node('div'),bar=node('i');
      bar.style.setProperty('--bar',(100*value/Math.max(off.ms,on.ms,1))+'%');
      row.append(node('span',name),bar,node('b',pairs?(value/1000).toFixed(2)+' s':'—'));lines.append(row);
    }
    const tagline=t(pairs+' 对中有 '+data.faster+' 对开启后更快',data.faster+' of '+pairs+' pairs were faster with preparation');
    const model=names[item.provider];
    lines.append(node('p',model+' · '+tagline));
    const table=$('trialRows');table.replaceChildren();
    const agy=item.provider==='agy';
    const fields=[
      ['passed',t('判据通过','Checks passed')],
      ['turns',t('回答轮数','Turns')],
      ['total',t('总 Token','Total tokens')],
      ['input',t('输入','Input')],
      ['cached',t('缓存读取','Cache reads')],
      ['output',t('输出','Output')],
      ...(!agy?[['credits',t('估算积分','Est. credits')],['cold',t('首问冷计价','Cold first turns')]]:[])
    ];
    for(const [id,label] of fields){
      const row=node('tr'),format=v=>!pairs?'—':id==='passed'?v+' / '+off.checks:number(v);
      const header=node('th',label);header.scope='row';
      row.dataset.metric=id;
      row.append(header,node('td',format(off[id])),node('td',format(on[id])));table.append(row);
    }

    const notes={
      workspace:t('5 类桌面任务。单列的历史回查实验由脚本注入往期证据，未计入此视图。','Five desktop workloads. The separate history injection experiment is excluded here.'),
      all:t('不同任务采用不同判据。汇总按实测用量求和，少数较长任务可能主导结果。','Checks vary by task. Long runs can dominate the totals.'),
      SCBench:t('2 篇英文长文，每篇 4 题。每轮重附同一原文。','Two long texts, four questions each, reattached every turn.'),
      ConvFinQA:t('同一份财报连续 7 问。两组发送的正文相同，差异包含模型波动。','Seven questions on one report. Both arms sent identical prompts.'),
      LongMemEval:t('5 道题，比较最近问答与额外取回 6 条历史证据。回查可能增加用量。','Five questions. Up to six retrieved messages add evidence and may increase usage.'),
      GDPval:t('巡演损益表、清洁排班及备忘录。采用文件核验及关键词，可能漏判同义说法。','Tour accounts, a schedule and a memo. Automated checks may miss paraphrases.'),
      'τ²-bench':t('两项零售业务，固定顾客对话，比较执行后的数据库状态。','Two scripted customer interactions checked against expected final database states.'),
      'SWE-bench':t('同一项 pytest 修复。将候选改动放入官方隔离镜像，运行 16 项测试。','One pytest issue. Candidate edits are evaluated with 16 tests in the official image.')
    };
    const note=agy?t('Neon 使用客户端上报总量。缓存和输入不可相加，未测订阅扣量。','Neon reports totals directly. Do not add cache reads to input. No quota conversion.'):t('Astra 按 Standard 费率估算。冷计价把各会话首轮缓存按普通输入重算，未测实际扣量。','Astra estimates use Standard rates. Cold pricing reprices first-turn cache hits as fresh. No actual debits measured.');
    $('trialNote').textContent=notes[key]+' '+note+' '+t('样本实验，非官方榜单。','Sample measurements only.');
  }
  window.renderTrials=render;
  render();
})();
