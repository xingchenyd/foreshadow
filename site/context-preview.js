// SCBench subset, four independent documents. Counts are summed before pricing.
(() => {
  const panel = document.getElementById('context-data');
  if (!panel) return;
  const counters = {
    first: [[59641,14848,71], [39244,29696,20]],
    later: [[36968,260433,190], [21140,227866,92]]
  };
  counters.all = counters.first.map((row,i) => row.map((n,j) => n + counters.later[i][j]));
  const buttons = panel.querySelectorAll('[data-period]');
  const fmt = new Intl.NumberFormat('en-US');
  function update(period) {
    const results = counters[period].map(([fresh,cached,output]) => ({
      fresh, cached, output, total: fresh + cached + output,
      credits: ((fresh + .05 * cached + 5 * output) / 5000).toFixed(3)
    }));
    for (const btn of buttons) btn.setAttribute('aria-pressed',String(btn.dataset.period === period));
    for (const el of panel.querySelectorAll('[data-measure]')) {
      const field = el.dataset.measure;
      el.textContent = results.map(r => field === 'credits' ? r[field] : fmt.format(r[field])).join(' → ');
    }
    panel.querySelector('.ctx-rail i').style.width = (100 * results[1].total / results[0].total) + '%';
  }
  for (const btn of buttons) btn.addEventListener('click', () => update(btn.dataset.period));
  update('all');
})();
