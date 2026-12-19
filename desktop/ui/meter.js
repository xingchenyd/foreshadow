'use strict';
// The native clients and configurable API expose different counters.
// A blank total is preferable to silently counting only the easy turns.
function renderMeter({$,el},state,active){
  const panel=$('turnUsage'),book=state.meter;
  const tr=(zh,en)=>document.documentElement.lang==='en'?en:zh;
  const number=n=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:5}):'—';
  panel.hidden=!book||book.turns<2;
  if(panel.hidden||panel.dataset.task!==active?.id)panel.open=false;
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
