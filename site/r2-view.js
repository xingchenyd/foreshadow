(()=>{
  'use strict';
  const panel=document.getElementById('r2Panel'),data=window.foreshadowR2;
  const get=id=>document.getElementById(id);
  const el=(tag,cls,content)=>{
    const node=document.createElement(tag);
    node.className=cls;
    if(content!==undefined)node.textContent=content;
    return node;
  };
  const tr=([zh,en])=>document.documentElement.lang==='en'?en:zh;
  const studies={
    public:{
      title:['公开任务','Public tasks'],a:['2.0.0 自动','2.0.0 Auto'],b:['2.0.1 自动','2.0.1 Auto'],
      note:['选取 Harness-Bench 六道题，向两版自动策略提供只读文本，由上游评分程序独立判定。这里统计严格通过数，部分得分不计为通过。结果仅适用于这组选题，不能作为官方榜单成绩。',
        'Both versions ran six Harness-Bench tasks in Auto with read-only text inputs. The upstream grader evaluated outputs independently. Partial credit does not count as a strict pass. This subset is outside the official leaderboard.']
    },
    transfer:{
      title:['新任务对照','New tasks'],a:['2.0.0 固定历史','2.0.0 frozen'],b:['2.0.1 固定历史','2.0.1 frozen'],
      note:['两个版本各用八道题校准策略，再固定各自的历史，比较对账、排期、引文核对和软件工程四类新任务。这里只计 16 道测试题，未摊入校准成本。',
        'Each version used eight calibration tasks, then kept its history fixed. The 16 test tasks cover auditing, scheduling, research and software engineering. These totals exclude calibration.']
    },
    learn:{
      title:['历史经验','Prior experience'],a:['空历史','No history'],b:['固定历史','Frozen history'],
      note:['只看 2.0.1。每次从空历史开始，或加载同一份校准记录。测试结果不写回，固定历史一侧复用上行 2.0.1 的运行记录。',
        'Both settings use 2.0.1. Each task starts with either an empty history or a copy of the same calibrated history. Test outcomes do not update the copy. The frozen runs are shared with the row above.']
    },
    series:{
      title:['持续学习','Continuous learning'],a:['空历史','No history'],b:['逐题更新','Update after each task'],
      note:['用同一批 16 题再次测试 2.0.1。从校准记录开始，每做完一题就写回验收结果，供后面的任务参考。空历史一侧复用上行数据。顺序和再次接触相同任务都可能影响结果。',
        'Version 2.0.1 ran the same 16 tasks again. Starting with the calibrated history, it recorded each result before the next task. The no-history runs are shared with the previous row. Order and repeated exposure can affect outcomes.']
    },
    repair:{
      title:['初稿修正','Draft review'],a:['全部复核','Review every draft'],b:['仅修正未通过的初稿','Review flagged drafts'],
      note:['八份预设初稿都符合文件格式。六份含合计、引文、重复编号或跨表引用错误，两份完整。对比逐份复核与仅在规则未通过时修正，独立核对最终交付。这里只计追加请求的成本，不能据此推算日常出错率。',
        'All eight supplied drafts are well formed. Six contain errors in totals, quotes, IDs or cross-references. Two are correct. We graded final outputs separately and counted only extra calls toward cost. This setup cannot estimate real-world error rates.']
    },
    packing:{
      title:['格式压缩','Format compaction'],a:['原文','Original text'],b:['可逆压缩','Reversible compaction'],
      note:['两种输入都使用轻量模式。六题覆盖测试日志和货运记录，只改变重复格式的表示方式。通过数按实际答案统计，Token 取客户端报告的总量。',
        'Both inputs use Lite. Six tasks examine test logs and shipping records. Only the representation of repeated formatting changes. Passes reflect graded answers and token totals come from the client.']
    }
  };
  const metrics={
    pass:['严格通过','Strict passes'],
    ms:['总用时','Total time'],
    tokens:['总 Token','Total tokens']
  };
  const format=(v,key)=>key==='pass'?v.pass+' / '+v.n:key==='ms'?(v.ms/1000).toFixed(3)+' s':
    v.tokens.toLocaleString('en-US');
  const valid=v=>Number.isSafeInteger(v?.n)&&v.n>0&&Number.isSafeInteger(v.pass)&&v.pass>=0&&v.pass<=v.n&&
    Number.isFinite(v.ms)&&v.ms>=0&&Number.isSafeInteger(v.tokens)&&v.tokens>=0;
  if(!panel)return;
  if(!['codex','agy'].every(model=>Object.keys(studies).every(k=>{
    const row=data?.[model]?.[k];
    return valid(row?.a)&&valid(row?.b)&&row.a.n===row.b.n;
  }))){
    panel.querySelector('.v2-controls').remove();
    return;
  }

  let model='codex',axis='pass';
  function detail(meta,row){
    const body=el('div','r2-detail');
    const table=el('table','r2-table');
    table.setAttribute('aria-label',tr(meta.title));
    const head=table.createTHead().insertRow();
    for(const text of [tr(['指标','Metric']),tr(meta.a),tr(meta.b)]){
      const th=el('th','',text);th.scope='col';head.append(th);
    }
    const tbody=table.createTBody();
    for(const [key,label] of Object.entries(metrics)){
      const line=tbody.insertRow();
      const th=el('th','',tr(label));th.scope='row';line.append(th);
      for(const side of ['a','b'])line.insertCell().textContent=format(row[side],key);
    }
    body.append(el('p','',tr(meta.note)),table);
    return body;
  }
  function entry(key,open){
    const meta=studies[key],row=data[model][key];
    const item=el('details','r2-entry'),summary=el('summary','r2-comparison');
    item.dataset.r2Study=key;
    item.open=open;
    const label=el('span','r2-label');
    label.append(el('strong','',tr(meta.title)),el('small','',row.a.n+tr([' 题',' tasks'])));
    const arms=el('span','r2-arms');
    for(const side of ['a','b']){
      const arm=el('span','r2-arm'),track=el('span','r2-track'),bar=el('i','');
      track.setAttribute('aria-hidden','true');
      const limit=axis==='pass'?row[side].n:Math.max(row.a[axis],row.b[axis],1);
      bar.style.width=(100*row[side][axis]/limit)+'%';
      track.append(bar);
      arm.append(el('span','r2-name',tr(meta[side])),track,el('span','r2-number',format(row[side],axis)));
      arms.append(arm);
    }
    summary.append(label,arms);
    item.append(summary,detail(meta,row));
    return item;
  }
  function render(){
    const opened=new Set(Array.from(panel.querySelectorAll('details[open]'),d=>d.dataset.r2Study));
    get('r2Rows').replaceChildren(...Object.keys(studies).map(k=>entry(k,opened.has(k))));
    get('r2Models').setAttribute('aria-label',tr(['模型','Model']));
    get('r2Axes').setAttribute('aria-label',tr(['指标','Metric']));
    const scale=axis==='pass'?['满格代表全部通过','A full bar means every task passed']:
      ['每组单独定标，越短消耗越少','Each pair has its own scale. Shorter bars mean lower cost.'];
    get('r2Scale').textContent=(model==='codex'?'Astra':'Neon')+' · '+tr(metrics[axis])+' · '+tr(scale);
  }
  for(const [attribute,change] of [['data-r2-model',v=>model=v],['data-r2-axis',v=>axis=v]]){
    const buttons=panel.querySelectorAll('['+attribute+']');
    for(const button of buttons)button.addEventListener('click',()=>{
      for(const other of buttons)other.setAttribute('aria-pressed',String(button===other));
      change(button.getAttribute(attribute));render();
    });
  }
  render();
  new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
})();
