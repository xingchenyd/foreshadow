'use strict';
// The native clients and configurable API expose different counters.
// A blank total is preferable to silently counting only the easy turns.
// Expanding the ledger switches both denominators to the whole task.
// Token share is relative to the input. Credit share includes the output.
function drawCacheCost({$,el},data,whole){
  const panel=$('cacheCost');
  const cost=whole?data?.sum:data?.turn;
  panel.hidden=!cost;
  if(!cost){panel.replaceChildren();return;}
  const tr=(zh,en)=>document.documentElement.lang==='en'?en:zh;
  const fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:5});
  const title=tr(whole?'任务缓存读取':'本轮缓存读取',whole?'Cache reads · task':'Cache reads · turn');
  const tag=el('strong',null,title);
  const amount=el('span',null,fmt(cost.share)+' / '+fmt(cost.total)+tr(' 预估积分',' est. credits'));
  const head=el('div','cost-heading');
  head.append(tag,amount);
  function part(label,n,d){
    const percent=n/d*100;
    const ratio=percent>0&&percent<0.05?'<0.1%':n<d&&percent>=99.95?'>99.9%':percent.toFixed(1)+'%';
    const row=el('div','cost-part');
    const progress=el('progress');
    progress.max=d;
    progress.value=n;
    progress.setAttribute('aria-hidden','true');
    row.title=label+' · '+fmt(n)+' / '+fmt(d);
    row.append(el('span',null,label),progress,el('span',null,ratio));
    return row;
  }
  panel.replaceChildren(head,
    part(tr('占输入 Token','Share of input tokens'),cost.cached,cost.input),
    part(tr('占全部积分','Share of all credits'),cost.share,cost.total));
}
function renderMeter({$,el},state,active){
  const panel=$('turnUsage'),book=state.meter;
  const tr=(zh,en)=>document.documentElement.lang==='en'?en:zh;
  const number=n=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:5}):'—';
  panel.hidden=!book||book.turns<2;
  if(panel.hidden||panel.dataset.task!==active?.id)panel.open=false;
  drawCacheCost({$,el},state.cacheCost,panel.open&&!panel.hidden);
  if(panel.hidden)return;
  panel.dataset.task=active.id;
  const sums=book.sums;
  const label=tr('任务累计','Task total')+' · '+book.turns+tr(' 轮',' turns');
  const token=Number.isFinite(sums.total)?number(sums.total)+' '+tr('Token','tokens'):
    tr('用量完整 ','Reported ')+book.reported+' / '+book.turns;
  const cost=Number.isFinite(sums.standard)?' · '+tr('约 ','~')+number(sums.standard)+tr(' 积分',' credits'):'';
  $('meterTitle').textContent=label+(Number.isFinite(sums.elapsed)?' · '+(sums.elapsed/1000).toFixed(1)+'s':'');
  $('meterSummary').textContent=token+cost;
  if(!panel.open)return;
  const columns=[['n',tr('轮次','Turn')],['input',tr('输入','Input')],['cached',tr('缓存','Cache')],
    ['output',tr('输出','Output')],['total',tr('总计','Total')]];
  if(active.provider==='api')columns.push(['requests',tr('请求','Calls')]);
  if(active.provider==='codex'&&active.model==='gpt-6.3-astra')columns.push(['standard',tr('折算积分','Est. credits')]);
  function line(item,totals=false){
    const row=el('tr');
    for(const [key] of columns){
      const cell=el(key==='n'?'th':'td');
      if(key==='n'){
        cell.scope='row';
        cell.textContent=totals?'Σ':number(item.n);
      }else cell.textContent=number(item[key]);
      row.append(cell);
    }
    return row;
  }
  const header=el('tr');
  for(const [,title] of columns){
    const th=el('th',null,title);th.scope='col';header.append(th);
  }
  $('meterColumns').replaceChildren(header);
  $('meterRows').replaceChildren(...book.rows.slice().reverse().map(row=>line(row)));
  $('meterTotals').replaceChildren(line(sums,true));
  $('meterHelp').textContent=(book.turns>book.rows.length?tr('明细保留最近 24 轮，合计覆盖整个任务。','Latest 24 turns shown. Totals cover the whole task. '):'')+
    tr('按已结束的回合汇总。中断或缺报时以 — 标识，缓存用量单列。','Finished turns only. An interrupted or missing reading clears the affected total. Cache reads are shown separately and never added twice.');
}
