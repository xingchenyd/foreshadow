import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {clusterCI} from './score.mjs';

const commit='d5e3ea41706b62113ebd8ad0180570d0d9df99f4';
const url='https://raw.githubusercontent.com/qybaihe/mu/'+commit+'/docs/benchmarks/terminal-bench-2.1.csv';
const sha256='027a37eabc1bcdf68078af2bdcdc034c438b8c31180a79d8a651635984d31841';
const count=(s,regex)=>s.match(regex)?.length || 0;
const pass=s=>count(s,/[Pp]/g);
function stats(attempts) {
  const series=attempts.join('');
  return {
    passed:pass(series), timedOutWithoutPass:count(series,/T/g),
    timedOutButPassed:count(series,/p/g), finishedWrong:count(series,/F/g)
  };
}
export function muSummary(csv) {
  if (createHash('sha256').update(csv).digest('hex')!==sha256) throw Error('Unexpected CSV digest');
  // The pinned CSV has no quoted fields or embedded commas.
  const rows=csv.toString().trim().split(/\r?\n/).slice(1).map(row=>row.split(','))
    .filter(([task])=>task!=='pytorch-model-recovery');
  if(rows.length!==88 || rows.some(row => row.length!==6 ||
    !row.slice(2,5).every(trial=>/^[pPTF]{3}$/.test(trial)))) throw Error('Unexpected CSV format');
  const delta=rows.map(row => pass(row[2])-pass(row[4]));
  return {commit,url,sha256,excluded:'pytorch-model-recovery',tasks:rows.length,attemptsPerArm:rows.length*3,
    muJev:stats(rows.map(row=>row[2])), muPreviewMude:stats(rows.map(row=>row[3])),
    pi:stats(rows.map(row=>row[4])), muJevWins:delta.filter(x=>x>0).length,
    muJevTies:delta.filter(x=>x===0).length,muJevLosses:delta.filter(x=>x<0).length,
    muJevDeltaPercentagePointsCI:clusterCI(delta.map(v=>v*100/3))};
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const data=process.argv[2] ? readFileSync(process.argv[2]) : Buffer.from(await (await fetch(url)).arrayBuffer());
  console.log(JSON.stringify(muSummary(data),null,2));
}
