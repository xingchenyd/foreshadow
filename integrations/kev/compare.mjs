import {classifier,revision} from './model.mjs';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {cases,replay}=require(path.resolve(process.argv[2]||'../../scripts/bench/observer.cjs'));
const start=performance.now(),judge=await classifier(process.argv[3]||'models');
const loadMs=Math.round(performance.now()-start);
const rows=[];
try{
  for(const [id,steps,label] of cases){
    const {signal,state,ms}=replay(steps);
    const t=performance.now(),p=await judge.predict(state);
    if(!Number.isFinite(p))throw Error('Invalid probability');
    const rule=['loop','failed-read'].includes(signal);
    rows.push({id,label,signal,rule,ruleMs:+ms.toFixed(4),p:+p.toFixed(5),kev:p>=.5,
      hybrid:rule||(signal==='uncertain'&&p>=.8),kevMs:+(performance.now()-t).toFixed(2)});
  }
}finally{await judge.close();}
const totals={};
for(const k of ['rule','kev','hybrid']){
  const fp=rows.filter(r=>r[k]&&!r.label).length,fn=rows.filter(r=>!r[k]&&r.label).length;
  totals[k]={fp,fn,correct:rows.length-fp-fn};
}
console.log(revision,loadMs,totals);
fs.writeFileSync('observer.json',JSON.stringify({revision,loadMs,totals,rows},null,2)+'\n');
