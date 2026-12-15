# Foreshadow Agent 0.9.0 · 极高推理强度对照 / XHigh trials

[交互图表 / Charts](https://xingchenyd.github.io/foreshadow/#trials) · [Astra 逐次记录 / Rows](harness-astra.jsonl) · [Neon 逐次记录 / Rows](harness-neon.jsonl) · [0.8.0 历史对照 / Earlier trials](HARNESS.md)

## 主要结果 / Findings

四项只读任务各跑两轮，每轮交换开关先后顺序。每个模型有 8 对，两个模型共 32 次运行。全部完成并通过脚本的关键值校验。以下只比较**同一模型**开关预测上下文前后的变化。

- **Codex · GPT-6.3 Astra 极高**有 7 对更快，累计少用 32.979 秒（43.43%）。总 Token 减少 59.94%，非缓存输入却多了 6,796 个（5.46%）。
- **Antigravity · Gemini 4 Neon 极高**有 6 对更快，累计少用 12.088 秒（5.07%）。总 Token 减少 13.83%。经理简报两轮都变慢，合计多用 10.801 秒。
- 两组各自的工具调用均由 6 次降至 0 次。两个客户端都未提供底层模型请求数。本实验无法确认节省多少次模型请求，也没有测量账单、订阅额度或 Fast 模式。

We ran four read-only tasks twice per setting, reversing the order in the second round. Each model contributed eight matched pairs. All 32 runs finished and passed the scripted key checks. Compare each model **against its own baseline**.

- **Astra XHigh** finished faster in seven pairs. Elapsed time fell by 32.979 seconds (43.43%). Total tokens fell 59.94%, while uncached input grew by 6,796 tokens (5.46%).
- **Neon XHigh** finished faster in six pairs. Elapsed time fell by 12.088 seconds (5.07%). Total tokens fell 13.83%. Both executive brief runs slowed down, adding 10.801 seconds in aggregate.
- Each model made six tool calls with prediction off and zero with it on. Both clients left underlying model request counts unknown. No billing, subscription quota or Fast mode comparison was performed.

表内变化按 `(开启合计 − 关闭合计) / 关闭合计` 计算，负号表示减少。脚本的 `reductionPct` 采用相反符号，正值表示减少。缺失指标或分母为零时显示“—”。所有时长先按毫秒相加再转为秒。

The tables use `(on − off) / off` on sums. Negative values indicate decreases. The offline script uses the opposite sign for `reductionPct`. A dash indicates missing data or a zero baseline. Times were summed in milliseconds before conversion to seconds.

## 1 · Codex · `gpt-6.3-astra` · `xhigh`

| 指标 / Metric | 关闭 / Off | 开启 / On | 变化 / Change |
|---|---:|---:|---:|
| 完成 / Finished | 8/8 | 8/8 | 0.00% |
| 关键值校验通过 / Key checks | 8/8 | 8/8 | 0.00% |
| 累计耗时 / Elapsed | 75.933 s | 42.954 s | −43.43% |
| 单次均值 / Mean per run | 9.492 s | 5.369 s | −43.43% |
| 底层模型请求 / Model requests | — | — | — |
| 已记录的模型回复步骤 / Recorded model response steps | — | — | — |
| 工具调用 / Tool calls | 6 | 0 | −100.00% |
| 失败工具调用 / Failed tools | 0 | 0 | — |
| 输入 / Input tokens | 328,551 | 131,348 | −60.02% |
| 已缓存输入 / Cached input | 203,999 | 0 | −100.00% |
| 非缓存输入 / Uncached input | 124,552 | 131,348 | +5.46% |
| 输出 / Output tokens | 1,096 | 725 | −33.85% |
| 思考 / Thinking tokens | — | — | — |
| 总 Token / Total tokens | 329,647 | 132,073 | −59.94% |
| 带入材料字符 / Evidence units | 0 | 12,084 | — |
| 预备附件页命中 / Prepared page hits | 0 | 0 | — |

**每题两轮合计，关闭 → 开启 / Per task, both rounds combined, off → on**

| 任务 / Task | 耗时 / Time | 变化 / Change | 总 Token / Total tokens | 工具 / Tools | 更快 / Faster |
|---|---:|---:|---:|---:|---:|
| 年度客运统计 / Passenger totals | 22.425 s → 10.245 s | −54.31% | 95,600 → 31,785 | 2 → 0 | 2/2 |
| 经理简报 / Executive brief | 23.831 s → 15.305 s | −35.78% | 99,917 → 33,792 | 2 → 0 | 2/2 |
| 双文档核对 / Two reports | 9.724 s → 9.067 s | −6.76% | 38,388 → 34,608 | 0 → 0 | 1/2 |
| 源码理解 / Code reading | 19.953 s → 8.337 s | −58.22% | 95,742 → 31,888 | 2 → 0 | 2/2 |

第一轮 38.449 → 22.626 秒，第二轮 37.484 → 20.328 秒。双文档核对第一轮慢了 1.149 秒，第二轮快了 1.806 秒。两轮都没有额外读取工具调用。关闭时的 203,999 个已缓存输入 Token 全部计入总量，开启时为 0。非缓存输入从 124,552 增至 131,348，不能按总 Token 的降幅推算费用。

Round one took 38.449 → 22.626 seconds and round two took 37.484 → 20.328 seconds. The two-report task slowed down by 1.149 seconds in the first round and sped up by 1.806 seconds in the second. Neither round needed a tool for that task. The off arm counted 203,999 cached input tokens within its total. The on arm recorded none. Uncached input rose from 124,552 to 131,348, so the total-token reduction alone cannot establish cost savings.

## 2 · Google Antigravity · `gemini-4-neon-xhigh`

| 指标 / Metric | 关闭 / Off | 开启 / On | 变化 / Change |
|---|---:|---:|---:|
| 完成 / Finished | 8/8 | 8/8 | 0.00% |
| 关键值校验通过 / Key checks | 8/8 | 8/8 | 0.00% |
| 累计耗时 / Elapsed | 238.473 s | 226.385 s | −5.07% |
| 单次均值 / Mean per run | 29.809 s | 28.298 s | −5.07% |
| 底层模型请求 / Model requests | — | — | — |
| 已记录的模型回复步骤 / Recorded model response steps | 14 | 8 | −42.86% |
| 工具调用 / Tool calls | 6 | 0 | −100.00% |
| 失败工具调用 / Failed tools | 0 | 0 | — |
| 输入 / Input tokens | 125,382 | 104,504 | −16.65% |
| 缓存读取 / Cache reads | 64,409 | 0 | −100.00% |
| 非缓存输入 / Uncached input | — | — | — |
| 输出 / Output tokens | 21,374 | 21,955 | +2.72% |
| 思考 / Thinking tokens | 20,771 | 21,665 | +4.30% |
| 总 Token / Total tokens | 146,756 | 126,459 | −13.83% |
| 带入材料字符 / Evidence units | 0 | 12,084 | — |
| 预备附件页命中 / Prepared page hits | 0 | 0 | — |

**每题两轮合计，关闭 → 开启 / Per task, both rounds combined, off → on**

| 任务 / Task | 耗时 / Time | 变化 / Change | 总 Token / Total tokens | 工具 / Tools | 回复步骤 / Response steps | 更快 / Faster |
|---|---:|---:|---:|---:|---:|---:|
| 年度客运统计 / Passenger totals | 55.638 s → 39.965 s | −28.17% | 35,203 → 28,564 | 2 → 0 | 4 → 2 | 2/2 |
| 经理简报 / Executive brief | 107.268 s → 118.069 s | +10.07% | 43,993 → 40,426 | 2 → 0 | 4 → 2 | 0/2 |
| 双文档核对 / Two reports | 42.720 s → 40.058 s | −6.23% | 35,524 → 30,758 | 0 → 0 | 2 → 2 | 2/2 |
| 源码理解 / Code reading | 32.847 s → 28.293 s | −13.86% | 32,036 → 26,711 | 2 → 0 | 4 → 2 | 2/2 |

第一轮 117.301 → 113.009 秒，第二轮 121.172 → 113.376 秒。经理简报的已记录回复步骤从 4 步减至 2 步，但思考 Token 从 11,352 增至 13,757。虽然同时观察到了耗时增加，这两轮无法证明具体原因。

Round one took 117.301 → 113.009 seconds and round two took 121.172 → 113.376 seconds. On the executive brief, recorded response steps fell from four to two while thinking tokens rose from 11,352 to 13,757. The two trials cannot establish which factors caused the slowdown.

## 方法与边界 / Methods and limits

### 任务和评分 / Tasks and scoring

| 任务 / Task | 原始材料 / Source | 目标结果 / Expected result |
|---|---|---|
| `traffic` | [AirPassengers](https://stat.ethz.ch/R-manual/R-devel/library/datasets/html/AirPassengers.html) 1960 年十二个月 / 12 monthly observations | 全年 5,714 千人，峰值 622 千人 / total 5,714 and peak 622, in thousands |
| `brief` | [回放分析 / Repository replay](REPOSITORIES.md) | 一句经理简报，未用字节减少 57.72%，少命中 7 次 / 57.72% fewer unused bytes for seven fewer hits |
| `limits` | [范围读取 / Range reads](RANGES.md) 和 [回放分析 / Repository replay](REPOSITORIES.md) 两份附件 | 64 KiB、2,048 行、32 条固定任务 / 64 KiB, 2,048 lines, 32 fixed tasks |
| `source` | [预读策略 / Prefetch policy](../desktop/prefetch.cjs) | `Default=adaptive, Ranked=adaptive/smart` |

[任务脚本](../scripts/eval-harness.cjs)只校验某些数字和字段。客运题要求出现“千人”，源码题检查两个字段和策略名称。其他题目的数字关系、全部单位、措辞与是否符合“一句话”等要求没有全面评分。记录保留了每次的状态和校验标记，未公开原始对话。离线复算可以核对计数与分组，无法重新判读未发布的答案。

The [task runner](../scripts/eval-harness.cjs) checks selected values, the Chinese unit for the traffic question and named fields for the code question. It does not fully grade relations between numbers, units, wording or the one-sentence constraint. Public rows contain completion and pass flags. Offline checks can verify counts and grouping but cannot regrade unpublished answers.

### 开关、计时和局限 / Switch, timing and limitations

- **同题配对。** 每次从空的 Foreshadow 任务历史开始，不开启个性化学习。相同的中文问题、材料、模型、档位和只读权限下，只切换预测上下文。两侧均传入自适应文件预读设置。每对共用同一份源文件，第二轮交换每题的开关顺序。四份输入的 SHA-256 覆盖统一换行后的文件内容、附件与原始提示。自动添加的证据自然随开关变化。
- **计时范围。** 从调用 `Workspace.run` 前至任务完成，包含本地准备、模型处理和工具等待，不含安装、登录、连接检查、生成测试文件和界面显示。Codex 的 app-server 在计时前已连接，计入新建线程和发送回合。Google 的模型列表在计时前查询，每次新启动的推理 CLI 及制作只读材料快照计入耗时。这些差异使两组绝对时间无法用于模型排名。
- **归因。** 每个模型开启组各带入 12,084 个 UTF-16 代码单元的摘录和统计，预备附件页实际命中均为 0。两个关闭组各有 6 次 `read_file`。实验没有拆开材料选择、路径预测和工具预备的独立贡献。Google 用 CLI 阅读临时副本，不通过 Foreshadow 的附件续读工具。
- **不确定性。** 仅有四种短任务。网络、服务端负载、缓存、模型采样、本机并发工作和后台进程未受控。没有重复到足以估计稳定的置信区间。长文写作、跨轮研究、文件修改和开放式任务的效果尚待验证。

Each run starts with empty Foreshadow history and no learned preferences. The same Chinese request, materials, model, effort, read-only permissions and adaptive prefetch setting are used for each pair. The predictive context switch changes what evidence accompanies the prompt. The order is reversed per task in round two. Each input SHA-256 covers the normalized files, attachments and original prompt.

Timing starts immediately before `Workspace.run` and ends at task completion, including local preparation, model time and tool waits. Installation, sign-in, connection checks, fixture creation and UI rendering are excluded. Codex connects its app-server before timing, then starts a fresh thread and turn inside the interval. Google lists models before timing, then starts the inference CLI and stages read-only snapshots inside the interval. These different service paths prevent a direct speed ranking.

Each on arm supplied 12,084 UTF-16 code units of excerpts and local facts. Neither had prepared attachment page hits. Each off arm made six `read_file` calls. Google reads staged copies through its own CLI. The experiment does not separate evidence selection, forecasting and tool preparation. Four short tasks with two repetitions cannot support reliable confidence intervals or generalization to long writing, multi-turn research or changes to files. Network conditions, service load, caches, sampling, background processes and other local workloads were uncontrolled.

### 模型与用量确认 / Model and usage checks

测试机为 Windows x64。复核环境为 Node.js 22.17.0、Codex CLI 0.177.1、Antigravity CLI 1.5.30。Google CLI 在早期连通性检查时显示 1.5.29，后续检查为 1.5.30。原始 JSONL 记录包含模型和推理档位，未逐次记录 CLI 版本。

The Windows x64 environment was checked with Node.js 22.17.0, Codex CLI 0.177.1 and Antigravity CLI 1.5.30. An earlier Google connectivity probe showed 1.5.29. The logs identify model and effort on each run. They do not pin the CLI build per turn.

- [Codex 适配器 / Adapter](../desktop/codex.cjs) 通过本机官方 `app-server` 的标准输入输出连接。`thread/start` 必须回报要求的模型及 `reasoningEffort`，`turn/start` 再指定 `xhigh` 和默认服务层级。按使用量事件的相邻差值累计输入、输出和已缓存输入。总量为输入加输出，非缓存输入为输入减已缓存输入。
- [Google 适配器 / Adapter](../desktop/agy.cjs) 通过 [Antigravity CLI 的 stream-json 模式](https://antigravity.google/docs/cli/headless/)通信。提交前核验 `init` 回报的含档位模型名称、独立目录和审核模式。它只为本轮明确引用的文本和需要续读的附件准备独立副本，原工作区不作为 CLI 工作目录。总量优先使用 `reportedTotal`。思考与缓存读取单列，不重复加到总量。缓存读取不从输入中扣除。只将有用量记录且已完成的 `agent_response` 步骤去重计入 `responses`。底层请求数保留为 `null`。

Codex uses the official local app-server over stdio. A mismatched model or reasoning effort in `thread/start` stops the run. The turn repeats the selected effort on the default service tier. Usage comes from changes between cumulative notifications. Total tokens equal input plus output. Uncached input equals input minus cached input.

Google uses the [official headless CLI](https://antigravity.google/docs/cli/headless/). Before sending the prompt, the adapter verifies the model identifier with its effort suffix, the isolated directory and review mode in `init`. It stages only explicitly referenced text and attachments that may require further reading, using a scratch directory in place of the project root. The CLI total takes precedence. Thinking tokens and cache reads are shown separately and never added again. Cache reads are not subtracted from input. The `responses` field counts distinct completed model-response steps with usage records. Underlying request counts stay `null`.

## 复核与复现 / Reproduce the results

### 离线复算 / Offline

在仓库根目录使用 Node.js 22 运行，无需账号。第二条命令验证官网数据、四个任务哈希、模型与档位、每组 8 对和反向顺序，也会校验 0.8.0 历史组。

Run from the repository root with Node.js 22. No account is required. The second command checks the [site data](../site/trials-data.js), task hashes, models, efforts, eight pairs per group and reversed order, including the historical groups.

```sh
node scripts/report-harness.cjs docs/harness-astra.jsonl docs/harness-neon.jsonl
node scripts/publish-trials.cjs --check
```

### 可选的真实调用 / Optional live rerun

以下 PowerShell 命令会向两个服务商发送公开测试材料，完整执行需要各 16 次任务运行，会消耗相应账号用量。先用官方 CLI 完成登录，并确认账号支持这两个模型和档位。在 0.9.0 源码根目录的新终端中运行。请为每轮实验选择新的输出文件名，不覆盖已发布记录。

These PowerShell commands send the public fixtures to the providers and consume account usage for 16 runs per provider. Sign in through the official CLIs and confirm model access first. Run in a fresh terminal at the root of the 0.9.0 source tree, with unused output paths.

```powershell
npm ci
npm run build
npm --prefix desktop ci --ignore-scripts

$env:FORESHADOW_TRIAL_ANSWERS = '0'
$env:FORESHADOW_TRIAL_REVERSE = '0'
$env:FORESHADOW_CODEX_PATH = (Get-Command codex.exe -CommandType Application).Source
$env:FORESHADOW_TRIAL_MODEL = 'gpt-6.3-astra'
$env:FORESHADOW_TRIAL_EFFORT = 'xhigh'
node scripts/eval-harness.cjs codex 2 run-astra.jsonl

$env:FORESHADOW_TRIAL_MODEL = 'gemini-4-neon-xhigh'
node scripts/eval-harness.cjs agy 2 run-neon.jsonl

node scripts/report-harness.cjs run-astra.jsonl run-neon.jsonl
```

模型权限、CLI 更新、限流、超时或网络错误可能中断实验。遇到中断时保留原始记录并标注原因，不要以 0 填补缺失项。检查完整性后再解释结果。0.8.0 的 Codex 数据未记录推理档位，不能并入本次极高组。

Access limits, CLI changes, throttling, timeouts or network failures may interrupt a rerun. Preserve incomplete logs and record the reason. Leave unobserved metrics missing. The [0.8.0 trial](HARNESS.md) did not record Codex effort and remains separate from these XHigh results.
