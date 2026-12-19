# Foreshadow Agent 0.11 · Runtime choices / 架构选择

[桌面版](../desktop/README.zh-CN.md) · [Runtime](../desktop/workbench.cjs) · [Session](../desktop/workspace.cjs) · [Host adapters](../desktop/providers.cjs) · [Evaluation](PAIRED.md)

## 为什么保留现有运行时

[Mu](https://github.com/qybaihe/mu/blob/main/README.md#L232-L236) 复用 Pi 的工具、会话和执行循环，用扩展对具体判断问题调用 Jev 等模型。[Pi 的会话接口](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/agent-session.ts) 把运行中的引导和下轮再发拆开，能让用户不必等待模型结束才能输入。

Foreshadow 自己实现桌面调度、会话隔离、材料检索、权限与用量记录。官方 Codex 通过 app-server 管理模型线程，Antigravity 通过 agy 管理会话。自配 API 的循环由本地实现管理。若把三条路径整体切到 Pi，仍需为官方登录、权限和现有工具事件编写并验证适配器。当前没有证据表明换框架会更快。

0.11 采用两种消息语义，继续维护现有宿主协议。没有引入 Mu、Pi 或 Jev 运行依赖。预测候选仍在本地打分，无需另发隐私材料给判断模型。更多模型判断可能带来额外延迟或费用，应在同样本上验证。

## 操作与数据边界

| 层 | 运行约定 |
|---|---|
| [追问](../desktop/followups.cjs) | 按会话排队，最多 8 条文字。写入、切换、失败、重启时等待用户确认。系统密钥可用时加密保存。 |
| [当前轮](../desktop/codex.cjs) | Codex 确认线程和轮次后，通过 turn/steer 与 expectedTurnId 绑定。未确认的消息保留编辑状态。 |
| [文档索引](../desktop/context-policy.cjs) | 长文本按词的数字指纹生成位置索引。内容摘要和任务一致才可复用，匹配后用当前原文复核。进程内仅缓存最近一份，不写入工作记忆。 |
| [历史回查](CONTEXT.md) | 兼容 API 通过只读调用补回较早证据。外部官方客户端仍各自控制自身历史。 |
| [文件预测](PREDICTION_REAL.md) | 普通缓存计入已经执行过的读取。成功预测只记首次使用。单独观测未使用的预读字节和前台延迟。 |
| [插件](../integrations/dsh/) | DeepSeek Harness 只共享经用户选择的文本检索逻辑。宿主管理自己的模型和权限。 |

## Why the host adapters remain

Mu extends Pi with a decision model. Foreshadow coordinates desktop work directly, retaining a distinct authenticated session in each official client and a separate local loop for compatible APIs. A wholesale migration would require porting and revalidating both native protocols, approvals and usage reporting. There is no measured latency advantage for that migration.

We adopted the separation of live steering and queued follow-ups. Only Codex supports immediate steering here. Queued text belongs to one conversation, with separate confirmation for writes. The local passage index recomputes source identity on each attachment. It reuses numeric offsets within a task and checks candidate words against the current source. The runtime does not call a separate judge model.

## Migration / 迁移

The bundled CLI and SDK no longer contain the synthetic delay benchmark, including the old bench subcommand and benchmark helper exports. Historical experiments remain in the 0.10 tag. Use the public task scripts for evaluation. Standalone MCP setup is documented in [DIRECT_MCP](DIRECT_MCP.md).

已移除自拟延迟测试命令及其 SDK 测试辅助导出。历史实验保留在旧版本标签，当前对外评估使用公开数据集样本。
