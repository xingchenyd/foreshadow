# 长任务怎样才算救回来了

把长任务的两个结果分开看。第一，代理能否在截止前结束并留下正确产物。第二，代理被停止时磁盘上的产物能否通过独立测试。一次修改可能已经正确，但代理把最后几分钟花在解释或额外检查上。这种情况下，两种结果会不同。

本文重算 μ 的公开逐题表，追溯该次实验版本的代码，并说明 Foreshadow 的对照如何解读。这里的 μ 数字来自上游实验。Foreshadow 的 Astra 和 Neon 运行要另行计分。

## 重新拆解 μ 的 25 次净增

[Terminal-Bench 原论文](https://arxiv.org/abs/2601.11868)描述了独立环境、参考解与程序验收的设计。[2.1 发布说明](https://www.tbench.ai/news/terminal-bench-2-1)列出 89 题中 28 题的修订，涉及外部依赖、资源限制和题面与测试不一致。比较时需要固定题库版本。

μ 在 Docker 中使用 Harbor 0.24.0，主模型为 MiMo v2.6 Pro，推理强度为 high。每个配置在每题上尝试三次。题目原时限从 600 到 12,000 秒。一个题目的任务说明在早期运行中未正确传入，作者对所有组统一排除该题，保留 88 题。控制组使用 pi 1.4.0，实验组为基于 pi 1.3.0 的 μ 0.1.12 和 Jev 1.14。上游也披露了 Rosetta 对部分题目的影响。[评测协议](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/docs/benchmarks/terminal-bench-2.1.md) · [逐题成绩](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/docs/benchmarks/terminal-bench-2.1.csv)

下表为独立复算。每组的前四行相互排斥，合计 264 次。差异的单位是百分点，方向为 μ 减去 pi。95% 区间按题配对重采样，保留同一题内的三次尝试。

| 结果 | pi | μ + Jev | 差异 | 95% 区间 |
|---|---:|---:|---:|---:|
| 按时结束且验收通过 P | 139 | 158 | +7.20 | +1.52 至 +12.88 |
| 到时被停止，产物仍通过 p | 16 | 22 | +2.27 | −1.89 至 +6.44 |
| 到时被停止，产物未通过 T | 81 | 65 | −6.06 | −11.36 至 −1.14 |
| 其余未通过 F | 28 | 19 | −3.41 | −7.20 至 0.00 |
| 产物通过 P + p | 155 | 180 | +9.47 | +3.79 至 +15.15 |
| 触及时限 p + T | 97 | 87 | −3.79 | −9.09 至 +1.52 |

**超时而失败少了 16 次，触及时限总共少了 10 次。** 两种口径之间差的 6 次来自超时时已有合格产物的净增加。触及时限的差异区间跨过零。同一题的两次独立运行可能走上不同路径，无法据此认定具体哪 16 次因为干预而获救。

上游报告的代理总执行时间为 pi 70.8 小时、μ 70.7 小时。把所有尝试的时间都计入成本，再除以成功次数，每次成功需要的时间由 27.4 分钟降到 23.6 分钟。用户若关心等待时间，还应查看同题两组都成功时各花了多少时间。[计时方式与总量](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/docs/benchmarks/terminal-bench-2.1.md)

### 长时限任务是否改善最多

按题目设定的时限做事后分组。此处采用时限，避免依据代理实际花费的时间选题。预设时限仍然不能代表真实工作量。

| 题目时限 | 题数 | pi 产物通过 | μ 产物通过 | 净增百分点 | 95% 区间 |
|---|---:|---:|---:|---:|---:|
| 至多 15 分钟 | 49 | 90/147 | 103/147 | +8.84 | +1.36 至 +16.33 |
| 超过 15 分钟，至多 30 分钟 | 22 | 32/66 | 41/66 | +13.64 | +3.03 至 +25.76 |
| 超过 30 分钟 | 17 | 33/51 | 36/51 | +5.88 | −9.80 至 +19.61 |

最长时限组仅有 17 题。数据支持进一步检验长任务恢复能力，但没有显示收益会随时限单调增加。分组区间没有做多重比较校正，不能据此挑选最有利的题组来宣传。

## 被测的 μ 到底做了什么

上游提供了 [0.1.12 对应的代码](https://github.com/qybaihe/mu/blob/25ba9670c2e5373a03bfa1c9131950bf9bd4b802/packages/kyrn-judge/src/extension/kyrn-judge.ts#L210-L228)。这是该版本标签指向的源码，未对上游实测安装包做二进制等同性验证。

| 决策 | 0.1.12 能看到的行为 | 对外部模型适配的启示 |
|---|---|---|
| [重复调用](https://github.com/qybaihe/mu/blob/25ba9670c2e5373a03bfa1c9131950bf9bd4b802/packages/kyrn-judge/src/extension/features/monitor.ts#L34-L69) | 连续三次操作描述和成功或失败状态相同，就针对该描述提醒一次。另有按工具结果数触发的目标偏离判断。 | 每次测试都返回非零，但错误数从 11 降到 7 再降到 3，仍然是在推进。比较完整可见结果，截断或缺失时保留不确定性。 |
| [单次回复长时间无动作](https://github.com/qybaihe/mu/blob/25ba9670c2e5373a03bfa1c9131950bf9bd4b802/packages/kyrn-judge/src/extension/features/watchdog.ts#L24-L101) | 默认十分钟没有文本或工具事件时可打断。紧随重试免于再次打断，同一用户输入间至多三次。 | 缺少流事件的接口不能从沉默推断模型仍在思考。模型响应、命令超时和整个任务截止需单独计时。 |
| [结束前复核](https://github.com/qybaihe/mu/blob/25ba9670c2e5373a03bfa1c9131950bf9bd4b802/packages/kyrn-judge/src/extension/features/completion.ts#L34-L84) | 编辑后未执行命令，或仍有未完成验收项时，才考虑请裁判判断。每个用户回合最多一次提示。 | 工具执行过只能证明有动作。最终成功由独立测试决定，隐藏测试不得用于提示模型继续修复。 |
| [恢复文件](https://github.com/qybaihe/mu/blob/25ba9670c2e5373a03bfa1c9131950bf9bd4b802/packages/kyrn-judge/src/extension/features/checkpoint.ts#L748-L816) | 回退提议和实际还原之间还需检查触发条件、确认操作并保护手工修改。 | 不能假设无人值守时能任意回滚，更不能把文件恢复当成对远程操作的撤销。 |

**后续版本新增的行为不能用来解释先前成绩。** [Harbor 适配器](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/bench/harbor/mu_agent.py#L1-L21)明确记录，从 0.1.13 才会利用传入的时间预算。0.1.12 那次实验中，两个代理都不知道题目时限。上游没有在同一构建上对所有判断点做开关对照。主循环、工具反馈、裁判以及底层 pi 版本都可能贡献差异。

后续固定提交 `d5e3ea4` 的四个做法值得单独验证。

1. 在已知总时限时，到 50% 和 80% 各提醒一次。跨过两条线只提醒最新状态。后期先保障目标文件落盘，避免最后一步还在探索。[时间提示](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/packages/kyrn-judge/src/extension/features/deadline.ts#L40-L91)
2. 对可能改变状态的操作，在通过权限检查后、实际调用前记录派发标记。恢复时分辨只读、未派发和已派发但没有回执的操作。最后一种先核对真实状态。[中断恢复](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/packages/kyrn-judge/src/extension/features/recovery.ts#L76-L122)
3. 自动运行时默认关闭依赖用户确认的部分功能和目标漂移判断，保留确定性循环检查。交互式功能和自动运行的有效配置需分别核查。[无人值守配置](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/packages/kyrn-judge/src/extension/features/unattended.ts#L5-L35)
4. 同一条建议单独记录发出后是否又调用工具。这个指标可发现空耗的追加回合。是否真正挽救了任务，还要比较未启用该机制的对照结果。[干预记录](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/packages/kyrn-judge/src/extension/features/nudge-outcome.ts#L41-L68)

## Foreshadow 的起点与试验边界

以 [2.0.1 提交](https://github.com/xingchenyd/foreshadow/tree/992a4885c9bc9eca5f7484f7d09e5ad512164490)为起点，桌面已有三类保护。

- [进度观察](https://github.com/xingchenyd/foreshadow/blob/992a4885c9bc9eca5f7484f7d09e5ad512164490/desktop/execution.cjs#L10-L54)可识别部分有完整证据的重复调用。控制器将状态写入[任务摘要](https://github.com/xingchenyd/foreshadow/blob/992a4885c9bc9eca5f7484f7d09e5ad512164490/desktop/workspace.cjs#L394-L401)，仅凭状态字段无法证明主模型已收到提示。
- [队列恢复](https://github.com/xingchenyd/foreshadow/blob/992a4885c9bc9eca5f7484f7d09e5ad512164490/desktop/jobs.cjs#L207-L221)使用只读模式接收之前的部分结果。[交付修正](https://github.com/xingchenyd/foreshadow/blob/992a4885c9bc9eca5f7484f7d09e5ad512164490/desktop/workspace.cjs#L746-L790)在满足授权、计量和预算条件后才追加一次只读发送。两者都不能替代持久终端中断后的状态核对。
- [Codex](https://github.com/xingchenyd/foreshadow/blob/992a4885c9bc9eca5f7484f7d09e5ad512164490/desktop/codex.cjs#L94-L105)和 [Antigravity](https://github.com/xingchenyd/foreshadow/blob/992a4885c9bc9eca5f7484f7d09e5ad512164490/desktop/agy.cjs#L120-L138)的默认单回合超时分别是 600 秒和 900 秒。后者[只接受只读会话](https://github.com/xingchenyd/foreshadow/blob/992a4885c9bc9eca5f7484f7d09e5ad512164490/desktop/agy.cjs#L170-L178)，并且[工具事件不提供实参明细](https://github.com/xingchenyd/foreshadow/blob/992a4885c9bc9eca5f7484f7d09e5ad512164490/desktop/agy.cjs#L259-L265)。连接器能力的差异必须与策略效果分开看。

本轮比较[同一个控制循环](../desktop/long-task.cjs)的两种策略。两组使用相同的[终端适配器](../desktop/terminal.cjs)和[配对任务计划](../scripts/bench/long-live.cjs)。旧桌面程序没有这条共享终端执行路径，所以基准组表示关闭新增干预的控制循环。不能把它标作旧版可执行程序的实测分数。

| 对照维度 | 基准组 `base` | 干预组 `guard` |
|---|---|---|
| 下轮观察 | 上一步的退出状态和有长度上限的终端输出 | 同样的观察，另给出预算和基于已有证据的建议 |
| 指定位置切换会话 | 原任务及最近一次终端结果 | 原任务及近期动作与结果摘要 |
| 模型连接中断 | 终止本次执行，保留产物供验收 | 符合条件时在原有时间和回合数内尝试一次重连 |

因此主对照检验一组干预的合计效果。两组都能看到失败输出，都能继续修复。受控切换会话时，两组都保留磁盘，因而可以比较摘要的实用性，但不能分离所有提示差异。自然发生的客户端中断还需核对错误种类与触发次数。

### 怎样定义恢复

| 中断位置 | 恢复时要核对什么 | 可支持的结论 |
|---|---|---|
| 上一个工具结果已确认，新会话接手 | 之前的工具观察、当前工作区、剩余时限和步骤 | 会话上下文丢失后能否续作 |
| 命令超时或回执丢失 | 命令是否终止、文件是否部分写入、业务动作是否已生效 | 有副作用的操作能否安全核对 |
| 工具明确返回错误 | 错误是否相关、保留了哪些成功成果、后续是否通过验收 | 失败后是否完成任务 |
| 整体时限到达 | 先停止代理，隔离最终状态，再验收保留产物 | 超时当刻可用的工作量 |

例如，同一批次的订单导入进度保存在磁盘上。连接中断后先看已处理的订单和批次号，再执行剩余工作。只核对输出文件存在会漏掉重复入账。若测试仅在工具回执到达后切换会话，就没有覆盖写入后回执丢失的风险。

这里借鉴了两类互补研究。[Suneja 等的崩溃恢复研究](https://arxiv.org/abs/2612.00477)讨论模型调用边界处的中断，依赖已保存的工具结果和确定性的推理设置。[AgentRewind](https://arxiv.org/abs/2608.14380)进一步考虑对齐代理上下文和受控环境检查点。仅保留最近几条摘要无法推出能精确恢复任意现场。

### 对照结果的解读规则

- 按主模型、题库、是否注入故障分别报告。扣除环境创建和最终验收时间时要对两组使用同一规则。重连、修正和重复发送均计入原任务预算。总时间以实际任务耗时统计，外部排队和两次测试之间的停机时间单列。
- 截止时间到达后先确认执行停止。只终止宿主侧客户端，容器中的工作可能仍在继续。μ 为此提供了专用的 [Harbor 停止插件](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/bench/harbor/kill_on_timeout.py#L1-L13)。没有隔离成功的验收要标记为环境异常。
- 研究性子集、替代镜像、修改时限或增加轮数上限都要披露。[Terminal-Bench 对时限的说明](https://www.tbench.ai/news/leaderboard-integrity-and-timeouts)明确指出更改时间会改变可比性。不要将本地对照与官方榜单或 μ 的 88 题成绩直接排名。
- 退出原因和独立验收分别记录。模型宣布完成、工具返回成功、达到步数上限、单条命令到时、客户端掉线、整题耗尽时限以及评分器故障含义不同。传输或额度异常应保留记录，不能只重跑失分的一侧。
- 主指标采用相同题目、相同重复次数的成对差异。按题汇总胜、平、负，同时给出两组独有的失败。只有一两道改变结果时，优先查看逐题轨迹。成对全平造成零宽重采样区间也无法证明两策略等效。
- Token 缺失保留为未知。若部分失败没有计量，完整记录的对照和全量已报告数分别展示。每次成功的总成本要计入失败花费。没有通过任务时，该指标无法计算。
- 某组失败后自行恢复并通过，说明观察到一次续作。若两组遇到的故障不同，不能单凭各自的故障后通过率判断因果提升。受控中断实验还应报告实际触发次数，以及没到中断位置便结束的任务。

## 复算本文的 μ 表格

在仓库根目录用 Node 22 运行以下 ES 模块即可。可通过 `node --input-type=module` 从标准输入执行。代码只读取公开的成绩表，不运行代理，不调用模型。现有的[校验函数](../integrations/kev/mu-summary.mjs)检查文件摘要、排除项与表格结构。[重采样函数](../integrations/kev/score.mjs)使用固定种子 424242，按题配对抽取 10,000 次，返回区间下界、观察差和区间上界。上游复算脚本使用另一随机种子，分位数可能有小幅差异。

```js
import { muSummary } from './integrations/kev/mu-summary.mjs'
import { clusterCI } from './integrations/kev/score.mjs'

const url = 'https://raw.githubusercontent.com/qybaihe/mu/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/docs/benchmarks/terminal-bench-2.1.csv'
const raw = Buffer.from(await (await fetch(url)).arrayBuffer())
const { excluded } = muSummary(raw)
const rows = raw.toString().trim().split(/\r?\n/).slice(1)
  .map(line => line.split(',')).filter(([id]) => id !== excluded)

function compare(tasks, outcomes) {
  const hits = s => [...s].filter(c => outcomes.includes(c)).length
  const pairs = tasks.map(r => [hits(r[4]), hits(r[2])])
  const totals = [0, 1].map(i => pairs.reduce((n, p) => n + p[i], 0))
  const interval = clusterCI(pairs.map(([pi, mu]) => (mu - pi) * 100 / 3))
  console.log(tasks.length, outcomes, totals, interval)
}
for (const outcomes of ['P', 'p', 'T', 'F', 'Pp', 'pT']) compare(rows, outcomes)
for (const [lo, hi] of [[0, 900], [900, 1800], [1800, Infinity]]) {
  compare(rows.filter(r => lo < Number(r[1]) && Number(r[1]) <= hi), 'Pp')
}
```
