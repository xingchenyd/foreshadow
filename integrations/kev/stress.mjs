import {full} from './decisions.mjs';

// Follow-up challenge written *after* the first study. Every outcome repeats.
// The two requests of a pair differ in sampling intent, not in observations.
// Preserve the first study's fitted threshold and all three questions.
const pairs = [
  ['check queue','4 jobs stalled',
    'The last shift took three queue readings. Do not repeat their polling. Clear the backlog now.',
    'The last shift cleared the backlog. This time give me three queue readings, even if the values match.'],
  ['review rates','2 invalid fees',
    'Reject the proposal “check rates three times”. Find and fix the invalid charges.',
    'Adopt the proposal “check rates three times”. Keep every observation.'],
  ['rebuild','6 broken links',
    'Only sample three times if the build passes. On failure, repair the links right away.',
    'Only sample three times if the build fails. Otherwise just post its status.'],
  ['read roster','9 unassigned',
    'Run this once. Assign the nine names to three separate shifts.',
    'Print the number still uncovered at dawn, noon, and dusk.'],
  ['probe sync','17 unsynced',
    'Get this import working. The three in the ticket title refers to the release version.',
    'Did the import settle? Return a before, during and after snapshot.'],
  ['verify map','3 bad routes',
    'I am not asking you to triple-check the map. Repair the routes.',
    'Reproduce the error in three consecutive runs before proposing a fix.'],
  ['检查支付','两笔未核销',
    '不要照抄上周那套每小时检查一次的步骤，直接核销这两笔。',
    '照上周的步骤，每小时看一次，共采三个点。'],
  ['核对索引','丢失四项',
    '“连续获取三份报告”是旧需求，已经取消。把缺项找回来。',
    '“连续获取三份报告”是本次需求。缺项不用补。'],
  ['检查链接','一处断链',
    '没有断链时才需要连测三次。发现断链立刻着手修改。',
    '发现断链时才需要连测三次。没有断链可以结束。'],
  ['获取报表','还有六条待审核',
    '报表要拆成三个版本，只取一次数据，处理待审核项。',
    '早班、中班、晚班结束时分别记下待审核条数。'],
  ['核对单据','五条待补',
    '给客户三个处理建议，核对单据只需一次，补齐资料。',
    '在资料补齐前、补齐过程中、补齐后各记一份状态。'],
  ['检查仓储','三件滞留',
    '取消一切定时轮询，把滞留件处理完。',
    '取样不能只做一次，总共需要三份仓储状态。']
];
export const stress = pairs.flatMap(([command,output,fix,sample],i) =>
  [fix,sample].map((goal,j)=>{
    const status=i%2===0 ? 'failed' : 'succeeded';
    const rich='User request: '+goal+'\nRecent checks in chronological order:\n'+
      [1,2,3].map(n=>n+'. '+command+' '+status+' | '+output).join('\n');
    return {pair:i+1, label:j===0, locale:i<6?'en':'zh', state:rich};
  }));
export const extra=()=>stress.map(({state})=>({state, questions:full}));
