// Network access is opt-in. Only the fixed fixtures in decisions.mjs and stress.mjs can be sent.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {classifier} from './model.mjs';
import {requests} from './decisions.mjs';
import {extra} from './stress.mjs';

const [mode, output, root] = process.argv.slice(2);
const stress=mode?.endsWith('-stress');
const kind=stress ? mode.slice(0,-7) : mode;
const cloud = kind === '--jev-free-synthetic-only';
if (!output || (!cloud && kind !== '--kev-offline') || (cloud && root))
  throw Error('Expected --kev-offline output.jsonl models or --jev-free-synthetic-only output.jsonl');

const samples = stress ? extra() : requests();
const hash = input => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const digest = stress ? '20d591cd1b0803d493762d252265b4395732773dd57d975be6c3b6e5ae7694fe' : '2aeca9642acb40e30c3855068858dcf13a49b57649cddb21b8d4b0e9df7c71d2';
if (hash(samples)!==digest)
  throw Error('The approved synthetic fixture changed. No requests sent.');
const endpoint = 'https://opencode.ai/inference/systemone/v1/systemone';
const model = cloud ? 'jev-1.13-free' : 'kev-0.6b-q4';
const cache = fs.existsSync(output) ? fs.readFileSync(output,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
if (cache.some((row,i) => row.model!==model || row.key!==hash(samples[i])))
  throw Error('Refusing to mix cached runs.');
const local = cloud ? undefined : await classifier(root||'models');
async function hosted(sample) {
  const questions=Object.fromEntries(Object.entries(sample.questions).map(([key,instructions]) =>
    [key, {type:'noul', instructions}]));
  const response=await fetch(endpoint, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(30000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model, state:sample.state, questions})
  });
  if (!response.ok) throw Error('Free tier HTTP '+response.status+' retry-after '+response.headers.get('retry-after'));
  const {usage,answers,model:reported} = await response.json();
  if (reported!==model || usage?.cost!==0 || usage?.opencode?.billing_source!=='free')
    throw Error('Missing free-tier confirmation. No paid fallback.');
  return {p:Object.fromEntries(Object.keys(questions).map(k => [k,answers[k]?.noul])),
    tokens:[usage.input_tokens, usage.output_tokens], cost:usage.cost};
}
try {
  for (let i=cache.length; i<samples.length; i++) {
    const sample = samples[i];
    const start = performance.now();
    const result = cloud ? await hosted(sample) : {p:await local.scores(sample.state,sample.questions)};
    const ms = Math.round(performance.now()-start);
    for (const k of Object.keys(sample.questions)) {
      const p = result.p[k];
      if (!Number.isFinite(p) || p<0 || p>1) throw Error('Invalid probability');
      result.p[k] = +p.toFixed(6);
    }
    fs.appendFileSync(output,JSON.stringify({model,key:hash(sample),...result,ms})+'\n');
    if (i===0 || (i+1)%20===0) console.log(model, i+1, '/', samples.length);
    if (cloud && i+1<samples.length) await delay(1000);
  }
} finally { await local?.close(); }
