# Codex paired trials · Codex 真实任务对照

[简体中文](#中文解读) · [English](#english) · [JSONL](codex-pairs.jsonl) · [Verifier and prompts / 脚本与提示词](../scripts/eval-codex.mjs)

## 中文解读

两组各四项均通过。**这次开启自适应预读后，四轮都更慢**。合计用时增加 20.326 秒（31.06%）。工具内部报告的累计等待只增加 0.488 毫秒。两组各 15 次 Foreshadow 工具调用，预读未能减少模型向工具发出的请求次数。不能把这 20 秒归因于读盘，也无法从一组小样本中分离模型输出长度、调度、服务波动与缓存状态的影响。

总 token（输入加输出）从 358,975 增至 376,182，约为 1.048 倍。非缓存输入反而少 5.08%，输出多 41.57%。各类 token 的计费权重和订阅额度折算并未测量。**本次没有测试 Codex Fast，也无法判定是否比任何额度倍率便宜。** 两组都注册了相同 MCP 工具，关闭组保留常规结果缓存。

## English

All four checks passed in both conditions. **Adaptive took longer on all four pairs in this run.** Total turn time increased by 20.326 seconds (31.06%). The sum of internal tool waits differed by only 0.488 ms. Both modes made 15 Foreshadow calls. A cache hit did not remove the agent’s tool request. These observations cannot isolate the effects of output length, caching, network or service variability.

Combined input and output tokens increased from 358,975 to 376,182 (1.048×). Uncached input fell 5.08% and output rose 41.57%. No subscription multiplier, billing weights or Fast mode were measured. Both groups registered the same tools and kept ordinary result caching.

## Measurements · 逐轮数据

2026-12-12 · Windows x64 · Node 22.17.0 · Codex CLI 0.177.1 · `gpt-6.3-astra` · default service tier · Foreshadow 1.4.0

| Task | Policy | Turn s | Input | Cached¹ | Output | Calls² | Prediction hits | Tool wait ms³ | Pass |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| cart | off | 11.625 | 80,204 | 63,616 | 165 | 3 | 0 | 6.967 | ✓ |
| cart | adaptive | 20.010 | 95,783 | 79,232 | 264 | 3 | 1 | 6.609 | ✓ |
| shipping | adaptive | 21.339 | 97,414 | 80,768 | 373 | 4 | 2 | 7.383 | ✓ |
| shipping | off | 15.807 | 96,587 | 79,744 | 162 | 4 | 0 | 13.054 | ✓ |
| wire | off | 14.345 | 65,305 | 54,016 | 216 | 3 | 0 | 12.828 | ✓ |
| wire | adaptive | 15.347 | 65,673 | 57,472 | 272 | 3 | 1 | 12.907 | ✓ |
| repair | adaptive | 29.071 | 116,011 | 98,688 | 392 | 5 | 2 | 17.847 | ✓ |
| repair | off | 23.664 | 115,960 | 98,816 | 376 | 5 | 0 | 11.409 | ✓ |

| Total / 合计 | Off | Adaptive |
| --- | ---: | ---: |
| Correct answer and file state / 答案及文件均正确 | 4/4 | 4/4 |
| Session startup / 会话启动 | 0.913 s | 0.960 s |
| Model turns / 整轮耗时 | 65.441 s | 85.767 s |
| Input / 输入 | 358,056 | 374,881 |
| Cached input / 缓存输入 | 296,192 | 316,160 |
| Uncached input / 非缓存输入 | 61,864 | 58,721 |
| Output / 输出 | 919 | 1,301 |
| Tool calls / Foreshadow 调用 | 15 | 15 |
| Confirmed predictions / 预测命中 | 0 | 6 |
| Sum of tool waits / 工具等待合计 | 44.258 ms | 44.746 ms |

1. Cached input is included in input. A single turn can include multiple model requests. 缓存输入已计入输入，一轮可包含多次模型请求。
2. Calls only counts Foreshadow tools reporting a source. Each edit turn also reported one other action. Neither group reported a tool error. 调用数仅计带来源的 Foreshadow 工具。两次写入任务还各有一次其他操作。两组均无工具报错。
3. Tool wait sums per-call `waitMs`. It excludes transport and may double-count overlapping calls. Turn time begins at send and ends at completion, excluding session startup and validation. 工具等待按每次调用的内部计时累加，不含传输，若并行会有重叠。整轮时间从发送到完成，不含启动和事后校验。

## Protocol · 方法

Four small, controlled coding tasks, each run twice in a fresh temporary project. The same prompt, file bytes, task type, selected model and access mode apply within each pair. Order alternates between off-first and adaptive-first. The agent chooses the tool sequence. No wait is inserted for prefetch. Git history is disabled. No Fast mode or request proxy is involved.

四项任务各执行两次，每次建立独立临时目录和新会话。组内提示词、文件字节、任务类别、模型和权限相同。先后顺序交替，工具调用由模型决定，不强制等待预读，也不开启 Git 历史。均为小型可核对任务，不能代表长期开发或大型仓库。第一次关闭预读的结果在清理临时目录前已记录。随后修复了 Windows 下的目录占用问题，保留首轮数据并从第二轮继续，未重复请求首轮。

| ID | Input and independent checks / 任务与核对方式 |
| --- | --- |
| cart | Trace a TypeScript subtotal. 核对单价 42、数量 3、总价 126。 |
| shipping | Diagnose a Python boundary error. 核对现值 8950、期望 8300 和正确运算符 `>=`。 |
| wire | Follow Foreshadow’s MCP source to its compact encoder. 核对必填参数和四列的传输顺序。 |
| repair | Fix a JavaScript project's discount config. 只允许将 JSON 中的折扣改为 1250 基点，验证其余字段和文件未变，重新计算收据为 1750。 |

The verifier checks the final JSON object and every regular file. It rejects unexpected, missing or modified files and does not execute model-authored code. The first three workspaces are read-only. Only the last task permits writes. Each row retains the task fingerprint, aggregate counters and verdicts. No prompts from other projects, raw responses, IDs of accounts or local paths are recorded.

校验器核对末尾的 JSON 对象以及项目文件，拒绝意外新增、缺失或改动的文件。前三项只读，最后一项在副本中写入。记录只保留输入摘要、计数和判定，不执行模型编写的代码。

## Reproduce · 复现

These offline commands test the checker and recompute the published totals. 下面两条命令均不使用模型额度。PowerShell 可使用 `Get-Content docs/codex-pairs.jsonl | node scripts/eval-codex.mjs --report`。

```sh
node scripts/eval-codex.mjs --dry-run
node scripts/eval-codex.mjs --report < docs/codex-pairs.jsonl
```

**Live runs use your signed-in ChatGPT allowance.** Build first. The default invocation below starts two turns for a single task. Remove `cart` to run all eight turns. Use the resolved model available to your account, or set `FORESHADOW_EVAL_MODEL` explicitly. Changes to upstream models or the source fixture can change results. A false `sameFixtures` indicates that the current inputs differ from the recorded run.

**在线复跑会消耗当前账号额度。** 下面仅执行购物车任务两轮。删去 `cart` 可跑全部八轮。可设置 `FORESHADOW_EVAL_MODEL` 选择账号有权使用的模型。组内会锁定解析后的模型。若报告中 `sameFixtures` 为 false，表示当前任务内容与录制时不同。

```powershell
npm ci
npm run build
$env:FORESHADOW_CODEX_PATH = (Get-Command codex.exe).Source
node scripts/eval-codex.mjs --live cart | Tee-Object -FilePath cart.jsonl
Get-Content cart.jsonl | node scripts/eval-codex.mjs --report cart
```

A partial run may be continued with `FORESHADOW_EVAL_PREFIX` pointing to its saved UTF-8 JSONL file. Use the same task selection and save new rows in a separate file. Concatenate both files in order before reporting. 断点续跑时只输出新增行，请保留原始文件，按顺序合并后再汇总。

[Cross-repository replay / 跨仓库回放](REPOSITORIES.md) · [Ranking and adaptation / 排序与反馈](PREDICTION.md) · [API request bytes / API 请求体积](CONTEXT.md)
