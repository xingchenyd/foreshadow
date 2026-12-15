# Foreshadow Agent 0.8.0 · 预测上下文实测 / Predictive context trials

[实机录屏 / Recording](../site/demos/agent-0.8.0.mp4) · [交互图表 / Interactive results](https://xingchenyd.github.io/foreshadow/#trials) · [中文操作手册](../desktop/README.zh-CN.md) · [English guide](../desktop/README.md)

## 哪类任务受益

用户指出材料，模型通常还得花一轮去取，这时提前提供短摘录有机会省下往返。直接附上两份短报告时，常规流程已经能回答，额外整理也可能更慢。下表只描述这批样本。四道题重复两轮，**每个模型只有四种不同任务**。

| Codex · gpt-6.3-astra | 关闭 / Off | 开启 / On | 变化 |
|---|---:|---:|---:|
| 通过关键值校验 | 8/8 | 8/8 | 持平 |
| 累计时间 | 93.798 s | 50.350 s | −46.32% |
| 平均每次 | 11.725 s | 6.294 s | 少 5.431 s |
| 模型请求 | 未提供 | 未提供 | 无法估计 |
| 工具调用 | 6 | 0 | 少 6 次 |
| 输入 Token | 328,764 | 131,736 | −59.93% |
| 其中已缓存 | 189,670 | 0 | 少 189,670 |
| 其中非缓存 | 139,094 | 131,736 | −5.29% |
| 输出 Token | 957 | 680 | −28.94% |
| 总 Token | 329,721 | 132,416 | −59.84% |

| 两轮合计 | 核对的结果 | 关闭 → 开启，秒 | 关闭 → 开启，总 Token |
|---|---|---:|---:|
| 年度客运统计 | 合计 5,714 千人，峰值 622 千人 | 31.601 → 14.452 | 95,814 → 31,884 |
| 给经理的一句简报 | 未用字节减少 57.72%，少命中 7 次 | 25.083 → 14.448 | 99,552 → 33,832 |
| 跨两份报告找限制和样本数 | 64 KiB、2,048 行、32 条任务 | 10.573 → 12.058 | 38,421 → 34,712 |
| 读预取策略源码 | 默认 adaptive，ranked 接受 adaptive 和 smart | 26.541 → 9.392 | 95,934 → 31,988 |

8 对中有 7 对更快。关闭时出现 6 次 `read_file`，开启时模型直接拿到了选出的材料。开启各轮共计 12,084 个摘录及统计字符，工具请求复用预备附件页 **0 次**。本次对照无法独立估计工具预备、路径学习和材料选择各自的加速贡献。历史为空，未测个性化学习。用量统计来自 Codex 返回的 Token 事件，无法从中推算模型请求次数。总量下降的 197,305 个 Token 中有 189,670 个来自缓存输入差异。没有测量账单、订阅额度或 Fast 模式。

## 能直接数出多少次模型请求

本机 Qwen3-1.7B 通过兼容 API 运行，模型与 Codex 不同。每次 HTTP 推理请求算一次，单次答复可以要求多个工具调用。下表中的双方均完成指都返回答复，仍可能答错。

| 本机 CPU | 关闭 | 开启 | 降幅 |
|---|---:|---:|---:|
| 全部 8 对 · 模型请求 | 20 | 8 | 60.00% |
| 全部 8 对 · 时间，含两次超时 | 569.786 s | 286.522 s | 49.71% |
| 全部 8 对 · 关键值通过 | 0/8 | 2/8 | — |
| 全部 8 对 · 总 Token | 缺失 | 12,242 | — |
| 双方均完成的 6 对 · 模型请求 | 12 | 6 | 50.00% |
| 双方均完成的 6 对 · 时间 | 209.735 s | 185.839 s | 11.39% |
| 双方均完成的 6 对 · 总 Token | 8,860 | 7,362 | 16.91% |

**双方均通过的任务为 0 对，无法给出本机模型同等质量下的加速比。** 客运题关闭时合计答错，开启时合计正确却把峰值写成 472。源码题两组均提到了正确策略，但都没按约定的字段格式返回。简报题开启后两轮通过数字校验，耗时合计却由 48.098 秒增至 118.005 秒。跨报告题关闭时两次超时，开启时仍然答错。

两次超时均在约 180 秒中断。实验版在取消后忽略了请求计数事件，原始计数为 0，已在 `rawRequests` 保留。按独占服务的顺序记录逐条匹配 28 次启动和 2 次取消，两个超时各有 4 次请求，含在途请求。两行各自的 `serverTaskIds` 以取消的 658 和 1554 结束。部分用量保留在原始记录，汇总时按缺失处理。发布版修复了取消后的请求计数，并增加了极值核对。该核对在本地显示模型答复是否提及表格极值，不重写原答，实录和试验在补充该提示前完成。

## 试验方法与限制 / Methods

- **对照。** 每个模型使用相同的四份任务定义，每题跑关、开两种状态，第二轮交换先后。每个模型共 8 对，4 对先关。每对使用相同的临时目录、文件、指令和模型，新建只读会话。两组都保留自适应文件预读。只切换桌面端的预测上下文。系统缓存、服务端缓存、网络和机器负载无法完全控制。
- **计时。** 从 `Workspace.run` 前到任务结束，含本地准备、会话启动、模型和工具等待。首次登录、重连、选择文件、界面展示和启动推理服务的时间不计入。变化率按两侧总和计算。全部数据包含未完成的尝试，双方均完成和双方均通过的子集会产生选择偏差。
- **资料。** 客运量取自 [R AirPassengers](https://stat.ethz.ch/R-manual/R-devel/library/datasets/html/AirPassengers.html) 1960 年的十二个观测值，可对照 [flights.csv](https://github.com/mwaskom/seaborn-data/blob/master/flights.csv)。另三项直接使用本仓库的[项目回放报告](REPOSITORIES.md)、[范围读取报告](RANGES.md)和[桌面策略源码](../desktop/prefetch.cjs)。原文、问题和附件的 SHA-256 记录在各行的 `hash` 字段，换行符已统一。
- **评分。** [任务与检查器](../scripts/eval-harness.cjs)匹配指定数值或字段，并要求任务完成。客运题要求出现千人，源码题要求 Default 和 Ranked 字段。该检查不覆盖全部单位、事实关系和写作质量。指令要求查文件时仅用 `read_file`，两个附件实际还支持 `read_material`。小模型反复请求不存在的工作区文件可能受此措辞影响。失败调用后缀为 `!`。这四题不足以代表长文写作、大型项目、开放式研究等任务。
- **环境。** Windows x64，Codex CLI 0.177.1。另一组用本机 CPU、llama.cpp b13267 和 [Qwen3-1.7B-GGUF](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF) Q8_0，权重 SHA-256 为 `061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a`。独占本地 API 服务，单槽。两种模型数据分列。

### English summary

A general-purpose agent can save a round trip when a model would otherwise have to fetch an explicitly referenced file. Foreshadow prepares read-only material tools, selects bounded passages and table facts, and updates its forecast from task events. History-based ranking is optional and was inactive in these fresh sessions. No forecast triggers writes, commands or web requests.

Each provider ran two counterbalanced sets of four tasks with the same model, read-only permissions and adaptive prefetch. The measured interval begins just before the desktop workspace starts a task and excludes connection setup. Input hashes cover normalized files, attachments and instructions. The checks look for expected values and selected formatting, with no comprehensive grading of prose. The two-attachment prompt could confuse the small model by specifying the workspace file tool for file lookups.

On Codex, all 16 runs passed the key checks. Seven of eight pairs were faster. Combined time fell 46.32%, total tokens fell 59.84% and uncached input fell 5.29%. The two-report task got slower in aggregate. We counted six fewer file calls, no prepared-page hits, and no observable count of underlying model requests. None of these numbers measures billing. This experiment tested the combined switch and cannot establish the independent effect of each stage.

On the local Qwen API, all eight pairs used 20 vs 8 model requests, including two 180 s timeouts in the off arm. The six pairs returning answers in both arms used 12 vs 6 requests, 209.735 vs 185.839 seconds and 8,860 vs 7,362 tokens. No pair passed both checks. The code reading answers named the right strategies but missed the required field format. These numbers cannot demonstrate an equal-quality speedup. For the two timeouts the trial app reported zero requests during cancellation. We kept those raw counts and reconciled each to four attempts using the dedicated server log, including the cancelled request. Incomplete token sums are suppressed. The release fixes cancellation accounting and adds a local table-extrema check after the recorded runs.

## 复核与复现 / Reproduction

[Codex rows](harness-codex.jsonl) · [Local API rows](harness-api.jsonl) · [Server attempt IDs](harness-server.txt) · [Offline aggregator](../scripts/report-harness.cjs)

直接复算已发布结果。只需 Node.js 22，不需要模型、历史或密钥。The offline checks also match API attempts against redacted server start and cancellation lines.

```sh
node scripts/report-harness.cjs "docs/harness-*.jsonl"
node scripts/publish-trials.cjs --check
```

以下为可选的真实调用，使用独立的新输出路径。Codex 会消耗账号用量。关闭历史学习，保持同一模型，实验期间不要向本地服务发送其他请求。The following live tests use real resources. The API test expects a dedicated loopback server. Keep the optional `.jsonl.local` answer files private.

```powershell
npm ci
npm run build
npm --prefix desktop ci --ignore-scripts

# Use the installed official executable after signing in.
$env:FORESHADOW_CODEX_PATH = (Get-Command codex.exe -CommandType Application).Source
node scripts/eval-harness.cjs codex 2 run-codex.jsonl

# Start the CPU server in another terminal with the verified model.
llama-server --model model8.gguf --host 127.0.0.1 --port 19968 --alias Qwen3-1.7B --threads 4 --threads-batch 5 --ctx-size 8192 --parallel 1 --jinja --reasoning off --temp 0 --seed 42 --cache-ram 0 --no-cache-prompt --n-predict 256

# Run once the server is ready.
node scripts/eval-harness.cjs api 2 run-api.jsonl
node scripts/report-harness.cjs run-codex.jsonl run-api.jsonl
```
