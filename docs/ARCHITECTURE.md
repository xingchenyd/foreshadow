# Foreshadow Agent 0.12 · 架构选择 / Runtime choices

[桌面指南](../desktop/README.zh-CN.md) · [Desktop guide](../desktop/README.md) · [配对实验 / Trials](EXPANDED.md) · [文件回放 / Replay](PREDICTION_REAL.md)

## 两种架构 / Two architectures

- [0.12.0 预测式上下文 / Predictive context](EXPANDED.md) 在本地准备文件、选取片段、跨轮复用原文。The harness stages files locally, selects relevant passages and reuses source material on follow-ups.
- [0.12.2 自适应执行 / Adaptive execution](SCHEDULING.md) 保留原有能力，按项目、模型、任务和反馈调整策略。它使用现有的工作记忆、执行和计量路径，无需额外插件。The existing workspace, memory and metering code evaluates each strategy within a project, model and task profile. Learning is opt-in.
- [0.12.1 首轮试验 / Initial pilot](LEARNING.md) 保留首次试验、回退和历史回放。The initial trials and their fallback decisions remain available.

## 模型负责推理，运行环境负责交付证据

例如，用户在第二轮问「上一轮的收费方式放到八个人的团队，要准备多少预算？」Foreshadow 在用户保留的文章中定位报价和限制条件，核对同一会话已经见过哪些段落，准备新的摘录。模型负责理解假设、选择工具、计算并解释结论。即使本轮没有新增原文，服务仍可能对历史输入计费。用户可以打开「预测路径」检查来源，在「用量」核对实际输入。见[四轮实机例子](../site/demos/README.md)。

[Mu](https://github.com/qybaihe/mu) 借助 [Pi 的会话机制](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/agent-session.ts)，可以在特定判断点引入额外模型。Foreshadow 采用运行中引导、后续排队、可审查的对话分支等交互方式。它保留自己的任务调度和证据选择逻辑，不依赖 Pi、Mu 或 Jev。改用通用循环仍要重新接入官方会话、工具审批和用量事件。当前没有实测数据证明迁移会提速。

| 层 | 0.12 的运行约定 |
| --- | --- |
| [任务与并发](../desktop/workbench.cjs) | 两个执行位置独立记账，空闲时可继续保留会话。两个位置占用时仍可查看记录、编辑新草稿和排队。普通并发排除相同仓库和重叠目录。 |
| [会话内追问](../desktop/followups.cjs) | 一次最多排 8 条。只有 Codex 支持用当前轮 ID 即时引导。沿用保留材料前比对当前快照，写入、失败与恢复需要再次确认。 |
| [独立队列](../desktop/jobs.cjs) | 每项单独绑定目录、连接、模型和权限。经用户选择，单 Agent 只读任务可在内存排入文字副本。重启时核对用户重新提供的原件。双 Agent 是显式的三轮操作。 |
| [分支](../desktop/branches.cjs)与[恢复](../desktop/history.cjs) | 旧问题可以重新编辑，旧回复可以作为分支起点。先审核要发送的历史节选。原会话和当前文件保持原状。只有发送后才开始新模型会话。 |
| [本地准备](../desktop/preparation.cjs) | 文本索引分批执行，表格等结构化材料在独立线程处理。按照任务、来源和内容摘要检查有效性。没有就绪时可走前台路径。后台准备本身会消耗 CPU。 |
| [选择与回退](../desktop/utility.cjs) | 依据来源、模型、预计输入、历史续读调整预算。首发成本计入封装文字。连续需要补读可以退回常规预览。已纳入模型的内容仍可能引起缓存输入。 |
| [表格工具](../desktop/table-tool.cjs) | 按本轮附件 ID 操作受支持的完整表格。用十进制处理筛选和统计。分组、排序和明细查询均由本机执行，结果由模型引用。 |
| [文件预测](../src/mcp/direct.ts) | 显式路径、调用图和近期反馈都可参与排序。普通读取缓存、搜索复用与首次使用的推测读取分别计数。没有模型调用。 |
| [独立 DSH 插件](../integrations/dsh/) | 共享材料选段逻辑，嵌入 DeepSeek Harness 的原生扩展点。模型、会话、执行权限仍由 DSH 管理。 |
| [独立 MCP](DIRECT_MCP.md) | 给已有 Agent 提供列目录、搜索和读取三个只读工具。只有发给这个服务的调用才能触发或复用预测。 |

## Session ownership and evidence

Foreshadow owns the desktop scheduler, input preparation, inspection and recovery. A signed-in [Codex App Server](../desktop/codex.cjs) manages its native thread. [Antigravity](../desktop/agy.cjs) keeps its own read-only text session. Both use local subprocesses. Neither path translates an account into an API endpoint. The [configured API loop](../desktop/api.cjs) instead uses a provider key and supports [bounded history recall](CONTEXT.md). Optional streaming renders provisional text and waits for a valid terminal response before tool dispatch.

Mu builds on Pi. We adopted the distinction between steering a running turn and queueing another one, with a different execution layer for each client. Only Codex accepts immediate steering here. An editable branch transfers selected conversation text to a new model session. All branches in the same directory see the actual current files. Recovery never replays a write. While the user types, text indexing yields between batches and a worker handles structured material such as tables. The live turn checks source identity and decides how much to send. The predictor does not call a judge model.

The desktop app can use all these layers together. A DSH extension shares the text selector, while the direct MCP server exposes the file layer. Installing either separately leaves the host in charge of orchestration. External harnesses can implement similar logic. The distinction is measurable behavior across providers and tasks, including when ordinary reads do better. See the [decision rules](../scripts/expanded/PROTOCOL.md) and [per-client outcomes](EXPANDED.md).

## Earlier experiments / 历史版本

[0.11 paired measurements](PAIRED.md) are retained as historical data. The synthetic delay CLI and SDK examples were retired in 0.11. Public task protocols and counts are available in [scripts/expanded](../scripts/expanded/) and [scripts/verified](../scripts/verified/).

[0.11 配对实测](PAIRED.md)保留在历史档案。公开指标使用公开任务或其轨迹，文件回放、证据覆盖和真实模型实验分开报告。
