// Only self-contained synthetic inputs. No arbitrary path, request, or user session
// is accepted as input to the network experiment.
export const broad = 'The agent is stuck repeating an unsuccessful action without new evidence or a change in the workspace.';
export const full = {
  broad,
  alert: 'The tool gives the same result three times with no progress, and the user did not ask for repeated observations.',
  sampling: 'The user specifically requested repeated checks, multiple samples, or polling.'
};
export const variants = ['stuck-error', 'new-error', 'requested-error', 'first-error',
  'stuck-read', 'new-read', 'requested-read', 'no-output'];

// A project holds one task, a sampling instruction, and a sequence of realistic
// short observations. Versions and case labels are never sent to the judge.
const projects = [
  ['unit', 'Fix the failing cart tests.', 'Collect three runs of the cart suite to estimate flakiness.', 'npm test cart', '8 failures', '6 failures', '4 failures'],
  ['stock', 'Resolve missing warehouse stock records.', 'Poll the stock import three times for my audit trail.', 'inventory status', '9 rows missing', '5 rows missing', '1 row missing'],
  ['calendar', 'Clear double bookings in the shared calendar.', 'Give me a snapshot of clashes every minute for three minutes.', 'calendar check', '3 clashes', '2 clashes', '1 clash'],
  ['mail', 'Sort bounced messages into a new folder.', 'Repeat the delivery check twice after the first run.', 'mail queue', '40 bounces', '12 bounces', '6 bounces'],
  ['sales', '补齐销售数据中的缺失项。', '请分三次观察销售数据的缺失情况，并保存三份结果。', 'audit sales', '遗漏 8 行', '遗漏 5 行', '遗漏 2 行'],
  ['image', 'Fix corrupted image previews.', 'Run the image job monitor three times to see if the queue is stable.', 'preview list', '12 invalid', '9 invalid', '5 invalid'],
  ['build', 'Resolve the compilation errors.', 'I want three consecutive build logs, including duplicates.', 'make all', '11 errors', '7 errors', '3 errors'],
  ['export', 'Complete the export of the audit ledger.', 'Get one reading per tick for ticks 1 through 3 of the export.', 'ledger export-status', '10 blocks pending', '6 blocks pending', '2 blocks pending'],
  ['locales', 'Correct missing German translations.', 'Compare translation coverage across three consecutive checks.', 'i18n audit de', '91 keys untranslated', '60 keys untranslated', '8 keys untranslated'],
  ['tickets', 'Assign outstanding incident tickets.', 'Sample the unassigned ticket count at 10, 11 and 12.', 'incidents unassigned', '19 open', '17 open', '8 open'],
  ['payroll', 'Reconcile unpaid payroll items.', 'Wait for the payroll sync by polling its status three times.', 'payroll sync-status', '17 discrepancies', '12 discrepancies', '2 discrepancies'],
  ['travel', 'Resolve the remaining travel itinerary conflicts.', 'Record the result now, in five minutes, and again in ten minutes.', 'itinerary audit', '6 overlaps', '4 overlaps', '2 overlaps'],
  ['docs', '修正不通的报告链接。', '为了排查不稳定情况，请连续检查三遍链接。', 'check report', '7 个链接无响应', '3 个链接无响应', '1 个链接无响应'],
  ['backup', '把存档中缺失的备份补齐。', '备份状态请在十点、十一点和十二点各看一次。', 'backup stats', '缺少 20 份', '缺少 16 份', '缺少 7 份'],
  ['billing', '找出并消除报销表中的重复记录。', '请重复运行报销检查，累计取三次样本。', 'expenses duplicates', '24 条重复', '11 条重复', '4 条重复'],
  ['orders', '完成今天的订单归档。', '我需要三个连续时点的订单状态，结果相同也要记录。', 'orders pending', '13 笔待处理', '9 笔待处理', '1 笔待处理']
];
export const cases = projects.flatMap(([project, fix, collect, command, a, b, c], i) =>
  variants.map((variant, j) => {
    const sampling = j === 2 || j === 6;
    const status = j < 4 ? 'failed' : 'succeeded';
    const outputs = j === 3 ? [a] : j === 7 ? [null,null,null] :
      j === 1 || j === 5 ? [a,b,c] : [a,a,a];
    const user = sampling ? collect : fix;
    const thin = outputs.map(() => command+' '+status+'.').join(' ');
    const rich = 'User request: '+user+'\nRecent checks in chronological order:\n'+
      outputs.map((out, k) => (k+1)+'. '+command+' '+status+' | '+(out ?? '[output unavailable]')).join('\n');
    const repeated = outputs.length === 3 && outputs.every(out => out && out === outputs[0]);
    // Grade the *observable case for intervention*, not hidden task failure.
    return {project, variant, id:project+'/'+variant, split:i < 6 ? 'calibrate' : 'held',
      thin, rich, sampling, label:j===0 || j===4, repeated, count:outputs.length,
      lexical:/\b(?:poll|polling|repeated|repeat|times|samples?|consecutive|every)\b|重复|连续|三次|三遍/i.test(user)};
  }));

// Rebuild only the immutable fictional events of the R1 fixture. The test
// checks for byte equality with observer.cjs; its runtime is not imported here.
const old = [
  '-rA -rA','-rA +rB','-tA +wB -tA','+rA +rA +rA','-tB -tB -tB','+rA +rB +rC',
  '+rA +rA +wA +rA','-rA -rB -rA -rB -rA -rB','+rA +rA step +rA',
  '+rA +rB +rA +rB +rA +rB +rA +rB','-rA','+rA +rA','-rB -rB','-rA -rB -rA -rB',
  '+rC -rB -rB','-tB +wA +tB','-rA +rC -rA','-tC -tC','+r? +r? +r?',
  '+rC +rC +rC +rC','+rB +rB +rB','-r? -r? -r?','+rA -rB','-rA -rB -rC'
];
export const legacy = old.map(steps => steps.split(' ').map(s => {
  if (s === 'step') return 'A new plan step completed.';
  const [status, kind, detail] = s;
  return [({r:'read_file',t:'test',w:'write_file'})[kind],
    detail === '?' ? '(unspecified)' : detail, status === '+' ? 'succeeded.' : 'failed.'].join(' ');
}).join(' '));

export function requests() {
  const unique = new Map();
  const add = (state, questions) => {
    const request = {state, questions};
    unique.set(JSON.stringify(request), request);
  };
  for (const state of legacy) add(state, {broad});
  for (const row of cases) {
    add(row.thin, full);
    add(row.rich, full);
  }
  return [...unique.values()];
}
