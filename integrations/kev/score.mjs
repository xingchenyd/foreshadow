// Missed help costs 1, an unnecessary interruption costs 4. This is a
// declared sensitivity analysis, not measured token, quality or billing data.
export const policies = {
  quiet: () => false,
  statusOnly: row => row.count>=3,
  exact: row => row.repeated,
  exactLexical: row => row.repeated && !row.lexical,
  thinBroad: row => row.thin.broad>=.5,
  richBroad: row => row.rich.broad>=.5,
  thinBounded: row => row.thin.alert>=.5,
  richBounded: row => row.rich.alert>=.5,
  strictBounded: row => row.rich.alert>=.8,
  strictEvidence: row => row.repeated && row.rich.alert>=.8,
  samplingVeto: row => row.repeated && row.rich.sampling<=.2,
  consensus: row => row.repeated && row.rich.sampling<=.2 && row.rich.alert>=.8
};
export function metrics(rows, fire) {
  const positives=rows.filter(row=>row.label).length;
  let fp=0, fn=0;
  for (const row of rows) {
    const fired=fire(row);
    if (typeof fired !== 'boolean') throw Error('Non-boolean verdict');
    if (fired && !row.label) fp++;
    if (!fired && row.label) fn++;
  }
  return {correct:rows.length-fp-fn, tp:positives-fn,fp,fn,
    cost1:fp+fn,cost4:4*fp+fn,cost10:10*fp+fn};
}
// Fit the sampling veto only to calibration families. The no-intervention arm
// wins ties. Other ties prefer the more conservative, lower cutoff.
export function fit(rows) {
  const calibration=rows.filter(row=>row.split==='calibrate');
  if (!calibration.length) throw Error('Empty calibration fold');
  const ladder=[-1,.05,.1,.2,.3,.4,.5].map(maxSampling => ({
    maxSampling, ...metrics(calibration, gate(maxSampling))
  }));
  const best=ladder.reduce((a,b) => b.cost4<a.cost4 ? b : a);
  return {ladder, maxSampling:best.maxSampling};
}
export function gate(maxSampling) {
  return row => row.repeated && row.rich.sampling<=maxSampling;
}
const sum=xs=>xs.reduce((a,b)=>a+b,0);
const rate=xs=>sum(xs)/xs.length;
export function clusterCI(values) {
  // Fixed seed, paired cluster bootstrap, 10,000 resamples.
  let seed=424242;
  const draw=()=>(seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32;
  const sims=Array.from({length:10000},()=>rate(values.map(()=>values[Math.floor(draw()*values.length)])));
  sims.sort((a,b)=>a-b);
  return [sims[249],rate(values),sims[9749]].map(v=>+v.toFixed(3));
}
export function assess(rows) {
  const fitted=fit(rows);
  const held=rows.filter(row=>row.split==='held');
  const policy={...policies,calibrated:gate(fitted.maxSampling)};
  const groups=Object.values(Object.groupBy(held,x=>x.project));
  const metricsBy=xs=>Object.fromEntries(Object.entries(policy).map(([name,fn])=>[name,metrics(xs,fn)]));
  return {
    fitted,
    held:metricsBy(held),
    // Declaring no alert on ambiguous sampling is counted as a real decision,
    // so abstentions can incur FN. An incomplete response is an invalid run.
    heldOpportunity:held.filter(x=>x.repeated).length,
    heldUncertain:held.filter(x=>x.repeated && x.rich.sampling>.2 && x.rich.sampling<.8).length,
    heldByLocale:{
      en:metricsBy(held.filter(x=>x.locale==='en')),
      zh:metricsBy(held.filter(x=>x.locale==='zh'))
    },
    // Cost saved per project relative to a quiet observer.
    heldCost4SavingsCI:Object.fromEntries(Object.entries(policy).map(([k,fn])=>[k,clusterCI(groups.map(g=>
      metrics(g,policies.quiet).cost4-metrics(g,fn).cost4))]))
  };
}
