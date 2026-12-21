# 0.12.1 · 按模型学习执行策略 / Learning by model and task

[0.12.0 发布版](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.12.0) · [原实验及区间](EXPANDED.md) · [0.12.1 发布版](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.12.1) · [逐轮计数](learning-turns.json) · [English](#english)

**目前能确认的是策略会在收益不足时回退。** 两道小型修复题上，Neon 少用 9.23% 时间，Token 仅少 1.11%。Astra 两项降幅都不足 1%。两个模型下一题都按默认策略完成。样本不足以证明持续提速和节省，也不能拿不同题目给版本排名。

## 两条基线

- **0.12.0 保留上一阶段的预测策略和整组资料。** [Astra 分项复测](EXPANDED.md)中，已知源码的八个问题各做两遍，16/16 保持不变，Token 减少 56.69%，时间降幅的区间跨零。DataBench 新题保持 60/60，Token 减少 51.53%。QuALITY 保留长文从 113/120 提升到 117/120，Token 减少 40.55%。MultiHop-RAG 从 65/72 到 67/72，Token 减少 41.78%。五类主实验合计则为 162/174 不变，Token 减少 16.99%，耗时增加 3.86%。报告逐项列出对应测试版本。这些是开发期间公开基准的抽样和改编，不代表官方排行榜成绩。Neon DataBench 只采集了 11/12 对，110 轮未评分，未计入汇总。
- **0.12.1 以同一版本、同一模型、同一题的默认策略作对照。** 候选只精简完整引用文件的重复说明。可用的信息保持完整。演示中的原始录屏及旧版统计不换标签。新试验记录来自 0.12.1 开发阶段，之后增强了额度预留、异常回退与界面检查，未为这些改动再发起付费测试。

## 新版真实客户端试验

在 Windows 上经桌面运行路径调用已登录的 Codex App Server 和 Antigravity CLI，分别使用 `gpt-6.3-astra` 极高和 `gemini-4-neon-xhigh`。每个模型六个独立会话。每次从提交到桌面任务完成单独计时，包括模型、工具和等待，排除登录、制备用例、评分和轮间停机。主表用外层实测毫秒 `ms`，产品决策用任务计量的 `elapsed`。原始 Token 按各服务上报的总量记账，不重复加缓存或思考字段。

| 两道修复题合计 | 通过数，默认 → 精简 | 耗时 | 总 Token | 下一道未参与选择的修复题 |
| --- | --- | --- | --- | --- |
| Astra | 2/2 → 2/2 | 5.972 → 5.933 秒（−0.65%） | 31,900 → 31,709（−0.60%） | 默认，通过，3.276 秒，15,960 |
| Neon | 2/2 → 2/2 | 26.547 → 24.096 秒（−9.23%） | 30,743 → 30,401（−1.11%） | 默认，通过，15.074 秒，15,295 |

测试先处理运费边界，再处理库存预警。第一题默认先行，第二题精简先行。模型读取引用的源码和测试表，只提出比较运算符。本地检查器验证原题失败，再从四个允许的运算符中应用建议，执行七个边界断言。第三题用新的候补人数规则，仅检查实际选择。精简把发给客户端的两条消息从 1,626 字符缩至 980 字符，但每轮上报的输入仍约 1.5 万 Token。由此不能把少发的字符直接换算为额度节省。

**另测库存调度。** 模型须调用读文件工具，按优先级和可用库存提出整单发货计划。检查器核对工具事件、顺序和模拟状态。仅跑了默认组，Astra 通过（7.725 秒，48,366 Token），Neon 未通过（104.740 秒，36,634 Token）。两者均有读取记录。单次未通过无法确定原因，也没有对应的候选组可用来判断学习收益。

**用量边界。** 含留出题与调度题，Astra 六轮共 127,935 Token，按 Standard 估算 19.68468 积分。Neon 六轮共 113,073 Token。两项均按提供方计量，不代表套餐实际扣款。最初的 120,000 Token 预算在轮间检查，Astra 的最后一轮超出预算 7,935 Token，随后停止。现有测试脚本在下一轮开始前预留 20,000 或 50,000 Token，并检查可用的积分估算。单次调用的总量在完成后才可见，因此这仍是软限制。

## 如何使用

在侧栏打开**工作记忆**，勾选**按模型和任务学习执行策略**并保存。引用文件和附件试验还需打开**预测上下文**。在**用量**为可评价的最近一轮选择**符合要求**或**未达要求**。取消勾选可暂停，也可单独清空性能记录。详见[桌面使用指南](../desktop/README.zh-CN.md)。

执行策略默认关闭。开启后在正常任务中比较已有操作，不为学习重复发送请求，也不改动模型权重、权限和推理强度。分组考虑项目、接口、模型、推理强度、任务、材料规模与会话状态。完整引用可精简重复说明，长附件可尝试常规预览，项目探索、调试、编辑与测试可比较预读策略。各条路径只有满足前提才会参与，未实测的模型和任务不作效果承诺。

四个不同会话中，前后两次默认与中间两次候选都要通过。候选的平均耗时和总 Token 均须降低至少 5%，两次配对中每项最多增加 10%，有可比积分时平均积分也不能增加。通过后定期再用默认策略核对。失败、单次代价过高或持续变差会使策略退回默认。30 天后重新收集。该门槛用于有限试行，不能证明统计显著性。

## 离线回放

对原主实验的每个模型各 60 对历史记录，按任务类别模拟在整段会话开始前选择原有开关，逐次只把已选分支的结果交给决策逻辑。它的粒度比新版真实逐轮策略粗。另一个分支仅供回放对照。每个模型有 16 对发送内容相同，服务端波动也会影响差额。

| 历史回放 | 固定开启 → 模拟选择，检查通过 | 总耗时（秒） | 总 Token |
| --- | --- | --- | --- |
| Astra | 162 → 162 / 174 | 1,316.858 → 1,262.804 | 4,296,236 → 4,452,064 |
| Neon | 165 → 165 / 174 | 7,656.625 → 7,587.967 | 4,221,661 → 4,281,143 |

两者模拟总 Token 都上升。Neon 的源码修复子组保持 8/8，耗时从 2,201.093 降至 2,064.448 秒，Token 从 906,698 降至 875,534。这条线索适合后续在匹配任务上验证。回放没有产生新的模型调用，也不会写入用户学习记录。

## English

The [0.12.0 archive](EXPANDED.md) keeps the earlier results, including the Astra follow-ups and their intervals. The new pilot compares a default and compact file context **within** the 0.12.1 development cycle. It used the signed-in Codex App Server and Antigravity CLI. Each model tried two small comparator fixes in opposite orders, followed by one new case using the chosen strategy. A local checker applied one of four permitted operators to trusted fixtures and ran seven boundary checks per case.

All paired fixes passed. Across two cases, Astra went from 5.972 to 5.933 seconds and from 31,900 to 31,709 tokens. Neon went from 26.547 to 24.096 seconds and from 30,743 to 30,401 tokens. Neither met the minimum reduction of 5% in **both** mean time and tokens. Both passed the next case on defaults. A separate default-only inventory dispatch required a tool read and a valid order plan. Astra passed and Neon failed. This provides no paired estimate for dispatch. The sample cannot establish sustained savings.

Each turn is timed from submission to completion. Setup, grading and gaps between turns are excluded. The six turns used 127,935 reported Astra tokens (19.68468 estimated Standard credits) and 113,073 reported Neon tokens. The last Astra turn exceeded the between-turn budget by 7,935 tokens. The current pilot reserves headroom before each request. The limits remain estimates. No additional live tests were run for subsequent safeguards and UI checks. The offline replay table above uses whole historical conversations. Both simulations used more tokens overall.

Enable **Learn execution strategies by model and task** under **Workspace memory** and rate eligible turns in **Usage**. This optional decision runs on normal tasks without extra model calls. [Desktop guide](../desktop/README.md) · [Fixtures](../scripts/learning/tasks.cjs) · [Pilot](../scripts/learning/pilot.cjs) · [Policy](../desktop/utility.cjs) · [Counters](learning-turns.json)

## 离线复核 / Offline verification

检出 0.12.1 并安装项目依赖后，以下命令复算计数和回放，核对网页展示。No model sign-in or live call is needed.

```sh
node scripts/expanded/recount.cjs
node scripts/learning/report.cjs --check
npm --prefix desktop run test:site
```
