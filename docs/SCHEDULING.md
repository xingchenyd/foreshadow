# 自适应执行与作业调度 / Adaptive execution and scheduling

[官网交互对照](https://xingchenyd.github.io/foreshadow/?lang=zh-CN#adaptive) · [English results](https://xingchenyd.github.io/foreshadow/?lang=en#adaptive) · [0.12.2 下载](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.12.2) · [逐轮计数 / Turn counters](scheduling-turns.json)

**Neon 在两组调度对照里都更快、用量更低，第三题沿用新做法。Astra 在第二题慢了 16.74%，第三题沿用默认方式。** 两个模型的第三题都通过。每个模型只有两对样本，无法估计长期收益。

## 通用 Agent 如何选择策略

[0.12.0 预测式上下文](EXPANDED.md) 提供本地预读、按需选段和跨轮原文复用。[0.12.1 的首轮试验](LEARNING.md) 在工作记忆中加入按模型学习。0.12.2 在现有任务执行、记忆、工具和计量流程中继续改进。模型、推理档位、项目和权限由用户决定。没有额外的学习服务或训练请求。

1. 在「工作记忆」开启按模型和任务学习并保存。默认关闭。项目、接口、模型、档位、任务类型、权限、材料结构和规模等共同决定记录分组。新分组从默认策略开始。
2. 附件中的构建记录、工单或其他同结构数据可能反复出现相同字段名。如果能在本地逐字符还原完整输入，就可以只传一次字段名，并按原顺序传值。例如两条记录中的同一个字段名从重复两次变成只写一次。实际候选至少需要四条记录。算法不依赖字段的业务含义。
3. 仅尝试适用的单份完整附件或文件。支持紧凑 JSON 数组和 JSON Lines，要求相同的字段顺序，值为字符串、安全整数、布尔值或空值。重复键、嵌套、截断、要求原文或行号等情形跳过。根据最近最多三次通过评价的默认用量判断潜在收益。如果没有补读且预估空间加倍仍不足总量的 5%，就跳过该候选。字符数只用于筛选。
4. 在「用量」中评价结果。针对同一组的四次独立会话，采用默认、候选、候选、默认的顺序。试行要求全部通过，平均耗时和 Token 均降低至少 5%，任一配对的任一项最多增加 10%，可比时平均预估积分不增加。通过后每使用八次候选，就再用一次默认策略检查。失败、用量异常、评价过期或持续变慢会触发回退。每组最多保留最近 16 次，过期后重新收集。可在工作记忆暂停或清空。
5. 兼容 API 的只读任务可并发读取最多四个不同文件，按请求顺序回传。重复的成功读取在批内复用。相同的一组只读操作连续两轮全部失败，第三次相同请求在执行工具前停止。用户可核对路径后继续。写入和命令仍走原有权限与顺序。此路径单独做了离线测试。

[上下文准备](../desktop/anticipation.cjs) · [分组与决策](../desktop/utility.cjs) · [工具调度](../desktop/api.cjs) · [用量和评价](../desktop/ui/harness.js)

## 真实模型试验 / Live model pilot

每题给定一份合成构建队列，含 36 条记录、每条 7 个字段。按文件顺序选出最先满足 Linux、等待中、无需人工审核的三个作业。模型返回三个 ID，本地模拟器逐个核对顺序、资格和移除结果。更换种子会改变标识、顺序和数值。模型不调用工具，不执行外部作业。这个试验评估的是作业选择与输入表示，独立文件读取和重试控制的收益无法由此推断。

- Astra 通过 Codex app-server 调用 `gpt-6.3-astra`，推理档位 xhigh。Neon 通过 Antigravity CLI 调用 `gemini-4-neon-xhigh`。两者均使用已登录客户端和新只读会话。
- 第一题先用默认，再用共享字段名。第二题反序。第三题使用留出的新队列，只跑系统选择的一种策略。脚本用本地检查结果代替用户评价。客户端收到的任务正文从 8,873 缩至 2,386 字符，降幅 73.11%。模型总用量还包括客户端上下文等其他内容。
- 表中耗时从提交任务至本轮结束，包含本轮客户端准备和等待，不含轮间停机及判题。数据中的 `ms` 是外层时钟，`elapsed` 是应用决策时钟，`setupMs` 和 `clientMs` 记录发送前和客户端内耗时。两种时钟有毫秒级差异，此处的决策一致。

| 模型 / Model | 队列 / Case | 默认 → 共享字段名，秒 / Time (s) | 总 Token / Tokens | 通过 / Passed |
| --- | --- | ---: | ---: | ---: |
| Astra | 1 | 11.230 → 9.095 | 17,481 → 16,452 | 2/2 |
| Astra | 2 | 6.989 → 8.159 | 17,477 → 16,459 | 2/2 |
| **Astra** | **合计 / Total** | **18.219 → 17.254 (−5.30%)** | **34,958 → 32,911 (−5.86%)** | **4/4** |
| Neon | 1 | 23.677 → 19.020 | 18,397 → 16,597 | 2/2 |
| Neon | 2 | 25.828 → 19.423 | 18,597 → 16,651 | 2/2 |
| **Neon** | **合计 / Total** | **49.505 → 38.443 (−22.35%)** | **36,994 → 33,248 (−10.13%)** | **4/4** |

| 留出新题 / Unpaired holdout | 自动选择 / Choice | 秒 / Time (s) | Tokens | 通过 / Passed |
| --- | --- | ---: | ---: | ---: |
| Astra | 默认 / Default | 11.934 | 17,477 | 1/1 |
| Neon | 共享字段名 / Shared fields | 18.105 | 16,659 | 1/1 |

本次共 10 次模型调用。Astra 五次合计 85,346 Token，Standard 估算 17.24520 积分。Neon 五次合计 86,901 Token。实际订阅扣量未测。每个模型最多五轮，在下一轮前预留 22,000 Token，总量预算 105,000 Token，Astra 同时检查 18 积分预算。若出现未通过、工具调用、单次超过 60 秒或 22,000 Token 等情况即停止后续轮次。用量在轮后才可见，预算是软限制。

## 五类历史任务回放 / Five-workload offline replay

用每个模型各 60 对[历史记录](expanded-turns.json)模拟按任务类别选择整段会话的旧开关。每次只向决策逻辑提供所选一侧的结果，保留另一侧作比较。16 对的输入相同，服务时间也会波动。这里的固定策略为原有预测策略全开。此回放没有执行新版调度任务，也没有写入用户记忆。

| 模型 / Model | 固定 → 模拟，检查通过 / Checks | 总耗时，秒 / Time (s) | 总 Token / Tokens |
| --- | ---: | ---: | ---: |
| Astra | 162/174 → 162/174 | 1,316.858 → 1,263.230 (−4.07%) | 4,296,236 → 4,443,878 (+3.44%) |
| Neon | 165/174 → 165/174 | 7,656.625 → 7,572.905 (−1.09%) | 4,221,661 → 4,268,842 (+1.12%) |

两组都出现了耗时下降、用量上升。旧实验按会话模拟整体开关，本次真实试验按轮选择具体的输入表示。任务、粒度和对照均有区别。尚无证据证明通用 Agent 持续使用后在各类任务上都能同时提速和节省 Token。

真实试验后补充了回退原因显示和边界检查，并修复了连续 16 条默认记录会丢失本轮评价入口的问题。现在只移除最早的多余记录。两个模拟模型各 64 次任务验证跨重启、定期复核和异常回退。历史模式只在复算 0.12.1 时保留。新版规则对已保存的 10 次计量记录复算得到相同选择，未追加真实调用。

## English summary

The existing harness learns locally from rated work. Learning is off by default. A fresh task can use a single set of field names for regular JSON arrays or JSON Lines when the original input round-trips exactly. Shapes, sizes, projects, models and permissions separate histories. A rough character estimate can rule out a small trial. Actual time, tokens, feedback and available credit estimates determine adoption. The compatible API path separately supports up to four concurrent independent file reads in read-only mode and stops a third identical failed read-only batch before execution.

The live pilot used signed-in Codex and Antigravity clients with fresh read-only sessions. The models chose the first three eligible IDs in each synthetic 36-job queue. A local simulator checked eligibility, order and removal. There were no external jobs or tool calls. The first two cases ran in opposite orders. Both models passed all paired checks. To adopt, both measures must drop by at least 5% overall with no rise above 10% on either pair and no increase in estimated credits when available. Astra took 16.74% longer on the second case and kept defaults. Neon met both thresholds and reused the shared fields. Both passed a third unseen queue with only the selected option. This checks transfer to one new case without measuring its speedup.

Times run from workspace submission through completion, excluding grading, shutdowns and gaps. Five calls per model used 85,346 Astra tokens (17.24520 estimated Standard credits) and 86,901 Neon tokens. Subscription debits were not measured. The runner reserves 22,000 tokens before each turn against a soft budget of 105,000 per model. It checks estimated Astra credits against 18. Usage is available only after each call.

The historical simulation switches old whole-conversation settings on 60 archived pairs per model. Sixteen pairs have identical prompts. Both models used more tokens despite slightly lower total time. This limits any claim of persistent savings. Later changes added explanations, checks and a fix for feedback loss after 16 consecutive controls. The saved counters reproduced both live choices offline. Separate synthetic tests exercised 64 tasks per profile with restarts and fallback.

## 离线复核 / Offline checks

检出 0.12.2 并安装依赖后，在仓库根目录运行。以下命令只复核计数、回放、决策和脚本流程。模拟输出不计入实测。The dry runs use synthetic replies. None of these commands calls a provider.

```sh
npm run build
node scripts/learning/report.cjs --check
node --test desktop/test/performance.test.cjs desktop/test/api.test.cjs
node scripts/learning/pilot.cjs --dry codex schedule
node scripts/learning/pilot.cjs --dry agy schedule
```

[任务与检查器 / Fixtures and checker](../scripts/learning/tasks.cjs) · [用量限制 / Pilot](../scripts/learning/pilot.cjs) · [校验脚本 / Report](../scripts/learning/report.cjs) · [历史回放 / Replay](../scripts/learning/replay.cjs)
