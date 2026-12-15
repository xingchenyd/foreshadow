# Desktop API context and native protocols · 桌面 API 上下文与原生协议

[中文](#中文) · [English](#english) · [Reproduce / 本地复现](#reproduce)

## 中文

在桌面设置中切换至 **API**，选择服务协议，依次填写完整请求地址、支持工具调用的模型 ID 和该服务的 API Key。Gemini 地址中的 `MODEL_ID` 需要换成输入的同一个模型 ID。不同服务使用各自的密钥、模型与计费方式。官方 Codex 登录走独立路径，这里的预算只作用于 API 模式。

| 服务及协议文档 | 完整地址示例 | 请求头 |
| --- | --- | --- |
| [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) 或兼容服务 | `https://api.openai.com/v1/chat/completions` | `Authorization: Bearer …` |
| [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create) | `https://api.anthropic.com/v1/messages` | `x-api-key` 与 `anthropic-version: 2023-06-01` |
| [Gemini generateContent](https://ai.google.dev/api/generate-content) | `https://generativelanguage.googleapis.com/v1beta/models/MODEL_ID:generateContent` | `x-goog-api-key` |

仅向填写的地址发送非流式 POST 请求，不自动追加路径，不跟随跳转。远端需要 HTTPS。仅 `localhost` 和 `127.0.0.1` 允许 HTTP 或空密钥。请勿在地址中填写密钥。API 配置仅保留在当前应用进程内。**问题、历史对话和模型实际请求的工具内容会发给该服务。** 请选用可信的服务和合适的项目目录。

### 如何控制请求内容

- 默认每次请求最多 32,000 个 UTF-16 代码单元，可改为 16,000 或 64,000。按最终 JSON 正文计算，包含系统提示、工具定义、转义和协议字段。只读模式每轮最多调用工具 6 次，可写模式最多 16 次。同一轮可能多次发送请求。
- 优先用 `read_file` 的 `startLine` 和 `endLine` 指定范围，从 1 开始，两端都包含。单次返回最多 160 行、12,000 个代码单元。超出时尽可能保留整行并标出续读位置，极长单行标记为 `partialLine`。目录和搜索结果按整条记录裁剪。
- 同一批完全相同的请求只执行一次。后续步骤再次请求同一文件或重复目录、搜索操作时，重新启动只读工具进程以复核内容。这会增加启动耗时，且旧进程的预读缓存会失效。相同结果只保留一份正文，更新后的内容替换同参数的旧结果。预读命中和结果去重分别统计。
- 请求超限时先移出最早的完整问答，再压缩较早的工具结果。仍然超限时会在本地提示，保留本次问题的原文。
- `adaptive` 和 `smart` 模式支持 `auto / debug / test / explore / edit`。Git 文件关联需要用户另行开启。预读只在本地进行，未被模型请求的预测文件和预测分数不会附加到 API 正文。

### 历史和单轮材料

1. **当前轮**。附件摘录、单次偏好和恢复对话时附加的节选只进入本轮请求。切换附件不会重写系统提示。可用工具仍随授权和任务阶段变化，是否命中缓存由服务商决定。
2. **随问答发送的历史**。只携带最近至多 6 组已完成的用户原话和可见回答，序列化上限为 24,000 个代码单元。隐藏推理、原始工具结果、拒答、中断和不完整响应不会进入历史。回答本身可能引用材料。
3. **同会话暂存**。在当前 API 进程的会话内存中，连同上述历史最多保留 1,500 组，序列化上限为 2,000,000 个代码单元。超限时先淘汰最早的记录。单组问答超过总上限时跳过该组并提示。新建连接或重启会话会清空暂存，桌面应用的本地对话记录另行管理。

有移出当前请求的问答时，模型可通过只读工具 `recall_history` 按主题、已完成的轮次编号（从 1 开始）或精确关键词查找。每次只返回一段，最多 2,000 个 UTF-16 代码单元，所有读取都计入当轮的工具预算。节选会发送给当前 API 地址。该工具无法访问其他任务或重新打开旧附件。例如，想核对早期财务结论时，可以问“请从第一轮的回答中找出北区合计，再与本月比较”。需要核对原始表格时，请重新提供表格。

主题检索使用增量倒排索引，按关键词稀有程度、短语匹配及文本长度排序。可以用 `rank` 从前 6 条候选中选一条。每条消息只索引前 16,000 个代码单元中最早出现的至多 192 个不同词项，整个索引上限为 100,000 个词项与消息的关联。只要原问答尚在会话中，未被索引的内容也支持按轮次或原文精确查阅。可参阅 [LongMemEval 回查实验](../scripts/longmem/README.md)。

## English

In the desktop API settings, select a protocol from the table above, paste the complete endpoint, enter a tool-capable model ID, then supply that provider's own key. Replace `MODEL_ID` in the Gemini URL with the identical model ID. The app only contacts the specified endpoint, uses non-streaming POST requests and does not follow redirects. HTTPS and a key are required except for `localhost` and `127.0.0.1`. Keep keys out of URLs. API settings stay in memory. The selected provider receives your prompt, retained conversation and requested tool results. The official Codex session uses a separate integration.

The adapter preserves [Anthropic tool groups](https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use) and [Gemini function calls](https://ai.google.dev/gemini-api/docs/function-calling), including opaque [Gemini signatures](https://ai.google.dev/gemini-api/docs/thought-signatures) on function-call parts within the active turn. Provider reasoning fields stay out of visible answers and history.

Each request has a 16,000, 32,000 (default) or 64,000 UTF-16 code unit budget on its final serialized JSON, including schemas and escaping. The tool limit per turn is six in read-only mode or 16 in writable mode. File ranges are inclusive and one-based. Each tool result has a 12,000-unit cap. File excerpts include at most 160 lines and a continuation hint where possible. Searches and listings retain complete rows. The oldest whole question-answer pairs leave the request before older tool results are reduced. If the prompt and required protocol fields alone exceed the budget, that request fails locally.

Identical calls within a batch share one read. A repeated file or scan in another step starts a fresh local tool process, adding startup work and losing its prior warm cache. Repeated results leave a short notice in the earlier response so every tool call still has its paired response. Speculative reads and prediction metadata stay local.

### Session history and temporary materials

1. **Current turn.** Attachment excerpts, one-time preferences and excerpts added when resuming a task apply only to this turn. Adding an attachment keeps the system prompt stable. Tool availability can change with permissions and task progress. The provider controls cache hits.
2. **Recent conversation.** Later requests carry up to six completed pairs of original questions and visible answers within 24,000 serialized UTF-16 units. The adapter excludes tool transcripts, hidden reasoning, refusals, interrupted turns and incomplete replies. Answers may quote material.
3. **Session memory.** Including the recent pairs, the API session keeps up to 1,500 pairs and 2,000,000 serialized units in memory. Oldest records expire first. A single exchange too large to fit is skipped with a notice. Starting another connection or restarting the session clears this store. The desktop transcript has its own storage policy.

When earlier exchanges leave the request window, the model can use the read-only `recall_history` tool with a topic, a one-based completed turn number or an exact keyword. Each lookup counts against the tool limit and sends one excerpt of up to 2,000 UTF-16 units to the current endpoint. The tool cannot open old attachments or other tasks. For example, ask the agent to compare this month’s revenue with the North region total from its first answer. Reattach the source table for verification.

Topic search uses an incremental inverted index, scores terms by rarity, rewards phrase matches and accounts for text length. Use `rank` to pick one of the top six results. The index stores up to 192 distinct terms from the first 16,000 units of each message and up to 100,000 term-to-message associations overall. A retained record outside these index bounds is still accessible by turn number or exact text. See the [LongMemEval retrieval experiment](../scripts/longmem/README.md).

### Metrics · 指标

| Field | Meaning / 说明 |
| --- | --- |
| `requests`, `payloadBytes`, `peakChars` | Request attempts, cumulative UTF-8 body bytes and peak serialized UTF-16 length / 请求次数、正文累计字节、单次正文峰值 |
| `toolChars`, `trimmedChars` | Final tool text kept and removed across logical calls, excluding protocol wrapping / 本轮最终保留和裁去的工具文本长度，不累计重复传输 |
| `historyDropped`, `deduplicated`, `cacheHits` | Pairs moved outside the active window, duplicate tool bodies and SWAN hits / 移出活跃窗口的问答组数、重复正文数、SWAN 命中数 |
| `ephemeralChars`, `historyPairs`, `archivedPairs` | Temporary prompt units, live pairs and pairs available only through recall after this turn / 本轮临时附加长度、轮末活跃问答组数和仅按需查阅的组数 |
| `recalledChars`, `historyEvicted` | Excerpt units fetched before transport clipping and exchanges lost to the session limit / 本轮查回的节选长度（传输裁剪前）、因会话上限而失去的问答组数 |
| `elapsedMs` | Wall time in API send, including HTTP and local tool work / 本轮发送到结束耗时，包含接口等待与本地工具执行 |

Token counts are displayed when returned by the provider. Anthropic input includes cache reads and writes. Gemini output includes reported thought tokens. Cached input is a subset of input. 仅在服务返回有效用量时记录 token，缓存输入包含在输入总数内，请勿重复相加。

## Reproduce

From the repository root after installing dependencies / 安装依赖后从仓库根目录运行

```sh
npm run build
node --test desktop/test/api.test.cjs desktop/test/api-history.test.cjs
node scripts/eval-context.cjs
```

The local tests cover all three protocols using synthetic HTTP responses and the actual read-only CLI. The comparison below uses an OpenAI-compatible loopback fixture, prefetch off, and a fixed tool plan. It compares observed request bodies against a replay using the previous system prompt and independent 12,000-unit tool clipping, with the same tool definitions and source files. The fixture uses no paid inference.

本地协议测试使用模拟 HTTP 响应和真实只读 CLI。下表采用 OpenAI 兼容协议、固定调用顺序和相同源文件，关闭预读。基线按旧系统提示和每条结果单独截取 12,000 个代码单元的规则重放。表中单位为一轮累计请求正文的 UTF-8 字节。

| Fixture / 场景 | HTTP requests | Baseline | 16,000 | 32,000 | 64,000 | Δ at 32,000 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 3-line file / 3 行小文件 | 2 | 4,274 | 4,224 | 4,224 | 4,224 | −1.17% |
| Four 400-line files / 4 个各 400 行的文件 | 5 | 132,807 | 53,195 | 61,264 | 61,264 | −53.87% |
| Six reads, two repeats / 6 次读取含 2 次重复 | 5 | 204,730 | 55,949 | 60,959 | 60,959 | −70.22% |

The short-file difference comes from the shorter system prompt. Long examples intentionally omit lines and preserve a way to request another range. A real model may make additional requests. The fixture measures payload size only. It cannot establish answer quality, token savings, billing or latency.

短文件的差异来自系统提示精简。大文件会省略部分行，真实模型可能发起续读。以上结果只衡量固定轨迹下的请求正文大小，不能直接推算回答质量、token 节省、实际费用、Codex 额度或端到端速度。
