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

- 默认每次请求最多 32,000 个 UTF-16 代码单元，可改为 16,000 或 64,000。按最终 JSON 正文计算，包含系统提示、工具定义、转义和协议字段。每轮最多 6 次只读工具调用。同一轮可能多次发送请求。
- 优先用 `read_file` 的 `startLine` 和 `endLine` 指定范围，从 1 开始，两端都包含。单次返回最多 160 行、12,000 个代码单元。超出时尽可能保留整行并标出续读位置，极长单行标记为 `partialLine`。目录和搜索结果按整条记录裁剪。
- 同一批完全相同的请求只执行一次。后续步骤再次请求同一文件或重复目录、搜索操作时，重新启动只读工具进程以复核内容。这会增加启动耗时，且旧进程的预读缓存会失效。相同结果只保留一份正文，更新后的内容替换同参数的旧结果。预读命中和结果去重分别统计。
- 只携带最近 6 组已完成的问答，历史序列化上限 24,000 个代码单元。失败、中断和工具原文不会转入后续对话。请求超限时先移除最早的完整问答，再压缩较早的工具结果。仍然超限时会在本地提示，保留本次问题的原文。
- `adaptive` 和 `smart` 模式支持 `auto / debug / test / explore / edit`。Git 文件关联需要用户另行开启。预读只在本地进行，未被模型请求的预测文件和预测分数不会附加到 API 正文。

## English

In the desktop API settings, select a protocol from the table above, paste the complete endpoint, enter a tool-capable model ID, then supply that provider's own key. Replace `MODEL_ID` in the Gemini URL with the identical model ID. The app only contacts the specified endpoint, uses non-streaming POST requests and does not follow redirects. HTTPS and a key are required except for `localhost` and `127.0.0.1`. Keep keys out of URLs. API settings stay in memory. The selected provider receives your prompt, retained conversation and requested tool results. The official Codex session uses a separate integration.

The adapter preserves [Anthropic tool groups](https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use) and [Gemini function calls](https://ai.google.dev/gemini-api/docs/function-calling), including opaque [Gemini signatures](https://ai.google.dev/gemini-api/docs/thought-signatures) on function-call parts within the active turn. Provider reasoning fields stay out of visible answers and history.

Each request has a 16,000, 32,000 (default) or 64,000 UTF-16 code unit budget on its final serialized JSON, including schemas and escaping. A turn can make up to six read-only calls. File ranges are inclusive and one-based. Each tool result has a 12,000-unit cap. File excerpts include at most 160 lines and a continuation hint where possible. Searches and listings retain complete rows. The oldest whole question-answer pairs are dropped before older tool results are reduced. If the prompt and required protocol fields alone exceed the budget, that request fails locally.

Identical calls within a batch share one read. A repeated file or scan in another step starts a fresh local tool process, adding startup work and losing its prior warm cache. Repeated results leave a short notice in the earlier response so every tool call still has its paired response. Only completed conversations enter future requests, up to six pairs and 24,000 serialized units. Speculative reads and prediction metadata stay local.

### Metrics · 指标

| Field | Meaning / 说明 |
| --- | --- |
| `requests`, `payloadBytes`, `peakChars` | Request attempts, cumulative UTF-8 body bytes and peak serialized UTF-16 length / 请求次数、正文累计字节、单次正文峰值 |
| `toolChars`, `trimmedChars` | Final tool text kept and removed across logical calls, excluding protocol wrapping / 本轮最终保留和裁去的工具文本长度，不累计重复传输 |
| `historyDropped`, `deduplicated`, `cacheHits` | Removed history pairs, duplicate tool bodies and SWAN hits / 淘汰问答对数、重复正文数、SWAN 命中数 |
| `elapsedMs` | Wall time in API send, including HTTP and local tool work / 本轮发送到结束耗时，包含接口等待与本地工具执行 |

Token counts are displayed when returned by the provider. Anthropic input includes cache reads and writes. Gemini output includes reported thought tokens. Cached input is a subset of input. 仅在服务返回有效用量时记录 token，缓存输入包含在输入总数内，请勿重复相加。

## Reproduce

From the repository root after installing dependencies / 安装依赖后从仓库根目录运行

```sh
npm run build
node --test desktop/test/api.test.cjs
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
