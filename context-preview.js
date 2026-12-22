'use strict';
// These counters belong to the recorded demonstration. The alternative
// message is local only. No quota or wall-time changes are inferred here.
(()=>{
  const panel=document.getElementById('context-data');
  if(!panel)return;
  const turns=[
    [12534,9201,8685,17702,14848,366],
    [12626,8874,8272,20027,17699,413],
    [12536,6789,6229,21884,20024,317],
    [12832,752,0,22396,21881,446]
  ];
  turns.push(turns.reduce((sum,row)=>sum.map((n,i)=>n+row[i])));
  const buttons=[...panel.querySelectorAll('[data-period]')];
  const fmt=n=>n.toLocaleString('en-US');
  function update(index){
    const [regular,sent,article,input,cached,output]=turns[index];
    const credits=((input-cached)*200+cached*10+output*1000)/1e6;
    const cache=cached*10/1e6;
    const fields={first:fmt(regular)+' → '+fmt(sent),article,input,cached,fresh:input-cached,output,
      estimate:cache.toFixed(5)+' / '+credits.toFixed(5),share:(100*cache/credits).toFixed(1)+'%'};
    for(const [i,b] of buttons.entries())b.setAttribute('aria-pressed',String(i===index));
    for(const entry of panel.querySelectorAll('[data-measure]')){
      entry.textContent=fmt(fields[entry.dataset.measure]);
    }
    panel.querySelector('.ctx-rail i').style.width=(100*sent/regular)+'%';
  }
  buttons.forEach((button,i)=>button.addEventListener('click',()=>update(i)));
  update(3);
})();
