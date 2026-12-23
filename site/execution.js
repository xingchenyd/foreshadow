(()=>{
  'use strict';
  const get=id=>document.getElementById(id);
  const field=(tag,text,cls='')=>{
    const e=document.createElement(tag);
    if(text!==undefined)e.textContent=text;
    e.className=cls;
    return e;
  };
  const zh=()=>document.documentElement.lang!=='en';
  const tr=(a,b)=>zh()?a:b;
  let provider='codex',axis='score';
  const n=x=>x.toLocaleString('en-US');
  const pct=x=>(x>0?'+':'')+x.toFixed(2)+'%';
  const fmt=(x,kind)=>kind==='time'?(x/1000).toFixed(1)+' s':kind==='score'?x.toFixed(3):n(x);
  const names={
    '011':['日程冲突','Calendar conflicts'],'015':['邮件合并','Email threads'],
    '016':['报销审核','Expenses'],'018':['跨文档引用','Citation audit'],
    '024':['仓库架构','Repository map'],'028':['表格清洗','Data cleaning']
  };
  function render(){
    const d=window.foreshadowTrials[provider];
    const {a,b}=d.bench;
    const units=axis==='score'?tr('平均得分','Mean score'):axis==='time'?tr('总用时','Total time'):tr('总 Token','Total tokens');
    const key=axis==='score'?'mean':axis==='time'?'ms':'tokens';
    const diff=axis==='score'?((b.mean-a.mean)>0?'+':'')+(b.mean-a.mean).toFixed(3):pct(d.bench[key]);
    const item=(label,value)=>{
      const el=field('div');
      el.append(field('span',label),field('strong',value));return el;
    };
    get('v2Values').replaceChildren(item('0.12.2 · '+units,fmt(a[key],axis)),item('2.0 Auto · '+units,fmt(b[key],axis)),
      item(tr('本组变化','Change'),diff));
    get('v2Scale').textContent=axis==='score'?tr('越高越好 · 满分 1','Higher is better · max 1'):tr('越低越好 · 各题共用刻度','Lower is better · shared scale');
    const max=axis==='score'?1:Math.max(1,...d.pairs.flatMap(t=>t[axis]));
    get('v2Rows').replaceChildren(...d.pairs.map(t=>{
      const row=field('div',undefined,'v2-row'),bars=field('div',undefined,'v2-bars'),label=field('span'),nums=field('output');
      const values=axis==='score'?[t.old,t.next]:t[axis];
      label.append(field('em',t.id),tr(...names[t.id]));
      for(const v of values){
        const bar=field('i');bar.style.width=(100*v/max)+'%';bars.append(bar);
      }
      bars.setAttribute('aria-hidden','true');
      nums.append(field('span',fmt(values[0],axis)),' → ',field('span',fmt(values[1],axis)));
      row.append(label,bars,nums);return row;
    }));
    const win=d.pairs.filter(t=>t.next>t.old).length,loss=d.pairs.filter(t=>t.next<t.old).length;
    get('v2Caption').textContent=tr(
      '六题中得分提高 '+win+' 题，下降 '+loss+' 题，持平 '+(6-win-loss)+' 题。严格通过数 '+a.passed+' / 6 → '+b.passed+' / 6。',
      'Across six tasks, '+win+' gained, '+loss+' declined and '+(6-win-loss)+' tied. Strict passes moved from '+a.passed+'/6 to '+b.passed+'/6.');
    const lite=id=>d.lite.find(r=>r.id===id).score.toFixed(2);
    get('v2Retest').textContent=tr(
      '轻量模式单独复测两道出现分差的题。邮件合并 '+lite('015')+'，跨文档引用 '+lite('018')+'。复测为事后选题，不计入上表。',
      'Separate Lite retest on the two tasks where scores changed. Email threads '+lite('015')+', citation audit '+lite('018')+'. This post-hoc subset is excluded above.');
    const s=d.series;
    get('v2Learning').textContent=tr(
      '另用四次已验收的工单任务选择策略，再与均衡策略比较两道新题。通过数 '+s.a.passed+'/2 → '+s.b.passed+'/2，用时 '+pct(s.ms)+'，Token '+pct(s.tokens)+'。样本只覆盖同一类工单。',
      'Four rated dispatch tasks informed the choice. On two new cases, passes moved from '+s.a.passed+'/2 with Balanced to '+s.b.passed+'/2 with Auto. Time '+pct(s.ms)+', tokens '+pct(s.tokens)+'. This covers one task family.');
    const fixed=d.fixed,more=d.extra;
    get('v2Recovery').textContent=tr(
      '独立测试使用三份人为漏项和一份完整交付。原样、固定修正、复用经验分别通过 '+fixed.a.passed+'、'+fixed.b.passed+'、'+more.b.passed+' 份。两种干预各追加 '+fixed.b.sends+' 次请求。复用经验默认关闭。',
      'Three synthetic omissions and one intact delivery. The original outputs, fixed correction and learned hints passed '+fixed.a.passed+', '+fixed.b.passed+' and '+more.b.passed+' cases. Each treatment used '+fixed.b.sends+' extra sends. Learned hints are off by default.');
  }
  for(const [attribute,set] of [['data-v2-model',v=>provider=v],['data-v2-axis',v=>axis=v]]){
    const buttons=document.querySelectorAll('['+attribute+']');
    for(const button of buttons)button.addEventListener('click',()=>{
      for(const other of buttons)other.setAttribute('aria-pressed',String(other===button));
      set(button.getAttribute(attribute));render();
    });
  }
  render();
  new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
})();
