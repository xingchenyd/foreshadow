import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import {cases, legacy, full, broad, requests} from './decisions.mjs';
import {assess, metrics, gate, policies} from './score.mjs';
import {extra, stress} from './stress.mjs';
import {muSummary} from './mu-summary.mjs';
import {revision} from './model.mjs';

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const r1=JSON.parse(fs.readFileSync(new URL('../../docs/agent-v2/observer.json',import.meta.url),'utf8'));
const mainRequests=requests();
const sum=values=>values.reduce((a,b)=>a+b,0);
const percent=(rows,p)=>rows.map(x=>x.ms).sort((a,b)=>a-b)[Math.ceil(rows.length*p)-1];
export function reportArm(model, responses, isStress=false) {
  const samples=isStress ? extra() : mainRequests;
  const hosted=model==='jev-1.13-free';
  if (samples.length!==responses.length || new Set(responses.map(x=>x.key)).size!==responses.length)
    throw Error('Incomplete or repeated observations');
  const cache=new Map();
  responses.forEach(({key,p,ms,cost,tokens,model:reported},i)=>{
    const sample=samples[i];
    if (reported!==model || hash(sample)!==key || !Number.isFinite(ms) || ms<0)
      throw Error('Observation mismatch');
    if (hosted && (cost!==0 || !Array.isArray(tokens) || tokens.length!==2 ||
      !tokens.every(n=>Number.isSafeInteger(n)&&n>=0))) throw Error('Metering error');
    if (!Object.keys(sample.questions).every(k=>Number.isFinite(p[k])&&p[k]>=0&&p[k]<=1))
      throw Error('Incomplete probabilities');
    cache.set(key,p);
  });
  const usage=hosted ?
    {input:sum(responses.map(row=>row.tokens[0])), output:sum(responses.map(row=>row.tokens[1])), cost:0} :
    {offline:true, revision};
  const observations={
    model,usage,uniqueInputs:responses.length,
    latencyMs:{median:percent(responses,.5),p95:percent(responses,.95),sum:sum(responses.map(r=>r.ms))},
    measurements:responses.map(({p,tokens,ms})=>[p,ms,...(tokens??[])])
  };
  if (isStress) {
    // Frozen after calibration, without consulting these responses.
    const cutoff=hosted ? .3 : -1;
    const rows=stress.map((x,i)=>({...x,repeated:true,rich:responses[i].p}));
    return {...observations,cutoff,strictEvidence:metrics(rows,policies.strictEvidence),
      samplingVeto:metrics(rows,policies.samplingVeto),calibrated:metrics(rows,gate(cutoff)),
      byLocale:Object.fromEntries(['en','zh'].map(locale=>[locale,metrics(rows.filter(x=>x.locale===locale),gate(cutoff))]))};
  }
  const previous=legacy.map((state,i)=>({...r1.rows[i],p:cache.get(hash({state,questions:{broad}})).broad}));
  const rows=cases.map(x=>({
    ...x,locale:/[\u4e00-\u9fff]/u.test(x.rich)?'zh':'en',
    thin:cache.get(hash({state:x.thin,questions:full})),
    rich:cache.get(hash({state:x.rich,questions:full}))
  }));
  return {
    ...observations,
    previous:Object.fromEntries([.5,.8,.9].map(t=>[String(t),metrics(previous,row=>row.p>=t)])),
    ...assess(rows)
  };
}

export function reproduce(arm,isStress=false) {
  const samples=isStress ? extra() : mainRequests;
  const {measurements,model}=arm;
  if (model!=='jev-1.13-free' && model!=='kev-0.6b-q4') throw Error('Unknown model');
  return reportArm(model, measurements.map(([p,ms,...tokens],i)=>({
    model,p,ms,tokens,key:hash(samples[i]),cost:0
  })),isStress);
}

if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [csv,kev,jev,kevStress,jevStress]=process.argv.slice(2);
  const parse=file=>fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);
  const dataset={
    task:'Synthetic progress intervention diagnostics, no production decisions',
    previous:legacy.length,calibration:cases.filter(x=>x.split==='calibrate').length,
    held:cases.filter(x=>x.split==='held').length, inputSha256:hash(mainRequests), datasetSha256:hash(cases)
  };
  const result={dataset, muRecount:muSummary(fs.readFileSync(csv)),
    arms:[reportArm('kev-0.6b-q4',parse(kev)),reportArm('jev-1.13-free',parse(jev))],
    followup:{inputSha256:hash(extra()),description:'Post-hoc minimal pairs with fixed cutoffs, independent of main accuracy',
      arms:[reportArm('kev-0.6b-q4',parse(kevStress),true),reportArm('jev-1.13-free',parse(jevStress),true)]}};
  // Keep the transcript diffable, one compact numeric record per line.
  const body=JSON.stringify(result,null,2).replace(/^( +)"measurements": \[\n[\s\S]*?\n\1\]/gm,(block,pad)=>{
    const rows=JSON.parse('{'+block+'}').measurements;
    return pad+'"measurements": [\n'+rows.map(row=>pad+'  '+JSON.stringify(row)).join(',\n')+'\n'+pad+']';
  });
  console.log(body);
}
