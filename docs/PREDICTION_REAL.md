# Foreshadow 0.12 · 预读还是缓存？ / Prefetch or cache?

[文件选择、版本和计时 / Protocol](../scripts/verified/READS.md) · [混合操作 / Mixed operations](../scripts/verified/MIXED.md) · [实机对照 / Live models](EXPANDED.md) · [复算 / Recount](../scripts/expanded/recount.cjs)

## SWE-bench Verified · 335 道留出题

把 500 题中此前用过的 165 题全部排除。使用剩余 335 题中真实 SWE-agent 的 3,399 次 Python 文件查看。每个版本按相同顺序查同一份源码，核对返回文本和结构化读取的摘要。新策略只在有题目线索时才能提前判断第一个可能需要的文件。没有把补丁或未来工具调用给它。

The initial hint is derived from the issue alone. **Precision** is the number of distinct speculative reads first used by an actual request divided by the number admitted. A normal repeat read or a search index hit cannot earn prediction credit. **Immediate** counts use on the very next read. A later use still counts once. This local experiment does not grade generated patches or measure model latency.

| 策略 / Policy | 直接读取 / Direct | 命中 / Admitted | 紧接着 / Next | 第二步 / Second | 更晚 / Later | 未用字节 / Unused B | 计时中位数 / ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.11 Adaptive | 1,104 | 43/185 (23.2%) | 11 | 7 | 25 | 2,557,401 | 4,270.13 |
| 0.12 Cache | 1,147 | — | — | — | — | 0 | **3,278.84** |
| 0.12 Adaptive, tool results only | 1,111 | 36/137 (26.3%) | 5 | 7 | 24 | 2,202,565 | 3,320.55 |
| 0.12 Adaptive + task | **1,040** | **107/220 (48.6%)** | **63** | **12** | 32 | 2,542,711 | 3,314.08 |

[文件计数](remaining-counts.json)让每次预读先完成，测有多少机会真正用上。107 次成功中，73 次来自 88 次利用题目线索的尝试。预读总量由 3,422,989 增至 6,035,774 字节。未用字节只统计整个文件都未命中的情况。只读了一行也会算文件命中。

[八轮独立计时](remaining-times.json)将每次读取之前的定时器设为 5 毫秒。表中最后一列只算前台处理耗时，包含会话创建和线索提取，排除定时器及事后内容核对。旧版 340/1,420，新版含题目线索 856/1,728。新路径比旧路径快 22.39%，但比新版普通缓存慢 1.07%。因此，不能把缩短的时间全部归功于预测。

The counts allow prefetch to finish. The last column comes from a separate timed replay. Each of eight rotations measured foreground work over all 3,399 views on a warm local filesystem. Timer gaps and result verification were excluded. More timely guesses did not beat the new cache alone on this read-only trace.

## SWE-bench Lite · 207 个不同的题目

排除与 Verified 重合的 93 题，保留没有可用读取的题目。新版含题目线索时，[等待预读完成](lite-counts.json)命中 40/123，[八轮计时](lite-times.json)共命中 320/600。前台耗时中位数为 513.90 毫秒，旧的带题目线索策略为 528.38，普通缓存为 508.79。计时与等待条件下可完成的预读次数不同。这里的旧策略已能读题，与前表的 0.11 基线不同。

The disjoint issue set shares repositories with Verified. In the timed study both task-aware versions delivered 320 hits from 600 admissions. The change improved time by 2.74% against the earlier hint-aware revision and still trailed cache by 1.00%.

## 搜索与读取交错 / Mixed searches and reads

- [SWE-bench Multilingual](search-ranks.json) 的 1,410 次合格搜索中，有 978 次随后查看文件。相同搜索轨迹上，旧排序 787 次给出首选、496 次选对，新排序 965 次给出首选、628 次选对。这项检查只验证候选排名。
- [重复字面搜索](search-scans-fast.json)覆盖 38 个仓库、223 条查询、228 对次序交叉的计时。自适应模式缩短约 51.6% 的总耗时，但首次搜索总耗时增加约 19.6%。一次性调用尤其需要考虑这个代价。
- 在两组独立公开的 mini-SWE-agent 轨迹中，用同一索引回答搜索和行范围读取可以减少读盘。下面每组都覆盖 335 道题，计时各 8 轮。相对前一版自适应策略的收益包含共享索引与缓存。最后一列单独比较新版自适应与新版普通缓存。

| 轨迹来源 / Trace | 文件操作与搜索 / Operations | 旧自适应 / Prior s | 新缓存 / Cache s | 新自适应 / Adaptive s | 对旧版 / vs prior | 对新缓存 / vs cache |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [GPT](mini-gpt.json) | 3,275 | 34.069 | 30.841 | 30.373 | 10.85% | 1.52% |
| [Gemini](mini-gemini.json) | 3,863 | 71.530 | 64.578 | 64.094 | 10.40% | 0.75% |

These are sums across all eight rotations. Individual first operations were 0.64% and 2.41% slower in aggregate than the earlier Adaptive implementation. Shared search work can replace a disk prediction entirely. File prediction precision in the mixed runs was 638/1,556 and 630/1,580. The names GPT and Gemini identify upstream trajectories. No model was invoked by these replays. The live two-model study reports end-to-end latency and token counts separately.

```sh
node scripts/expanded/recount.cjs --local
node scripts/verified/replay.cjs --remaining --check
node scripts/verified/replay.cjs --lite --check
node scripts/verified/mini.cjs --check
```

## 0.11 历史对照 / Earlier 0.11 experiment


[公开题目](https://huggingface.co/datasets/princeton-nlp/SWE-bench_Verified) · [SWE-agent 轨迹](https://github.com/SWE-bench/experiments/tree/main/evaluation/verified/20250522_sweagent_claude-4-sonnet-20250514) · [题目、范围和文件校验值](../scripts/swe-views.json) · [逐题计数](prediction-real.json) · [六轮计时](prediction-latency.json)

本实验在本地回放公开的真实 Python 文件读取。每次调用都经过 Foreshadow 的只读 MCP 处理器。对照为 [0.10 源码](https://github.com/xingchenyd/foreshadow/tree/479112d008487f8981d22432ec4500bbcc943aa8)。只统计读取与复用，不执行上游命令、补丁或测试，不调用模型。结果不代表 SWE-bench 解题率、模型耗时或额度节省。

We replay real editor reads from a public SWE-agent submission through the local read-only MCP handler. This measures file access. The replay excludes command execution, model inference and task scoring. Timings cannot establish model or end-to-end speedups.

### 留出 20 题 / 20 held-out tasks

新增 20 题共 1,236 步，216 次成功编辑器文件查看，其中 211 次为基础提交中可复现的 Python 文件读取。对应 71 个会话内唯一文件。先固定抽样规则，完成调参后才运行新策略的留出评估。题目与开发组分离，仓库有重叠。

| Strategy / 策略 | Ordinary hits / 普通复用 | Direct reads / 前台执行 | Prediction hits / 预测命中 | Hit on next / second / later read | Speculative bytes | Unused bytes |
|---|---:|---:|---:|---:|---:|---:|
| 0.10 Adaptive | 119 | 88 | 4/18 (22.22%) | 1 / 1 / 2 | 214,484 | 153,887 |
| 0.11 Cache only | 140 | 71 | — | 0 / 0 / 0 | 0 | 0 |
| 0.11 Adaptive | 140 | 65 | 6/18 (33.33%) | 0 / 1 / 5 | 256,181 | 134,312 |

0.11 仅保留已解析的大文件行就将前台执行次数从 88 降至 71。跨文件预测再减少 6 次。额外读取量增加，未用字节减少 12.72%。6 次命中中 5 次出现在两次后续读取之后，紧接着就命中的次数从 1 降至 0。18 次尝试的样本较小。

A successful prediction is credited once, on first reuse of work that the prefetch itself initiated. Reopening a previously read file counts as ordinary reuse. Distances count retained reads, omitting other actions. Unused bytes count entire speculative files with no reuse. A partial hit does not measure how many individual lines went unused. The held-out improvement is two additional hits, with **zero immediate hits** in the new strategy.

#### 实际前台计时 / Measured foreground time

Windows x64 · Node 22.17.0 · 2026-12-19. Each cell is cumulative foreground time in milliseconds over 211 calls, excluding setup, inter-request gaps, hashing and shutdown. Every condition has six passes. A task rotates through all six condition orders. All 3,798 responses passed the same content checks as the baseline.

| Strategy | 1 | 2 | 3 | 4 | 5 | 6 | Median / 中位数 |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0.10 Adaptive | 260.321 | 247.390 | 234.243 | 248.406 | 252.603 | 229.061 | **247.898** |
| 0.11 Cache only | 232.269 | 233.444 | 223.526 | 228.626 | 223.220 | 211.586 | **226.076** |
| 0.11 Adaptive | 238.900 | 227.370 | 224.340 | 233.411 | 228.098 | 210.540 | **227.734** |

新版自适应比旧版中位数少 20.164 毫秒（8.13%），逐题中位数有 12/20 题改善。新版只开普通缓存还少用 1.658 毫秒。单独开启预测没有表现出稳定提速。计时使用 5 毫秒的请求间隔，不强制等预取结束。无进程间传输或网络开销。磁盘页缓存、机器负载和操作系统调度都会影响结果。重复计时没有增加独立题数。

Median foreground time fell 8.13% versus 0.10. Adaptive was 0.73% slower than 0.11 cache only. New ordinary window reuse explains most of the measured benefit. The local timer covers in-process tool handling with a 5 ms requested interval and no wait for predictions to finish. OS caching and scheduling matter. There are still only 20 independent task IDs.

### 开发组与合计 / Development and combined checks

| Tasks | Reads | Ordinary hits | Direct reads | Hits / attempts | Next read hits | Unused bytes |
|---|---:|---:|---:|---:|---:|---:|
| Development · 43 | 426 | 225 → 282 | 196 → 131 | 5/20 → 13/25 | 3 → 5 | 117,140 → 165,004 |
| Held out · 20 | 211 | 119 → 140 | 88 → 65 | 4/18 → 6/18 | 1 → 0 | 153,887 → 134,312 |
| Combined · 63 | 637 | 344 → 422 | 284 → 196 | 9/38 → 19/43 | 4 → 5 | 271,027 → 299,316 |

All 43 earlier examples count as development data, including the previous quarter split. Total unused bytes rose 10.44% across the combined set. The held-out figures above are the primary result. The combined 44.19% hit rate includes data used in design.

此前 43 道题全部算作开发样本。合计命中率从 23.68% 提至 44.19%，同时未用字节增加 10.44%。请以新增 20 题为主要验证依据，不能将开发数据与留出题合并后称为独立测试。

### Implementation / 实现

- Direct MCP already reads and partitions a file before projecting a narrow reply. It now retains up to eight additional ordinary windows, each bounded by 512 KiB of source and 16,384 lines. Cache hits still require a freshness check. Only requested lines reach the prediction graph and caller. No additional disk reads are needed to keep existing partitions.
- For Python, adaptive auto mode gives the first eligible implementation module one opportunity to match its own test file. The unlisted entry companion has an 80 KiB ceiling. Continuation modules need independent evidence. Equal passive Python imports without corroboration are skipped. Obvious low-score candidates are rejected before probing the filesystem. The final build restored TypeScript import precedence. All 63 Python traces reproduced the same counts and reply hashes after this change.
- Scheduling remains asynchronous. Each operation has up to four candidate probes and at most one speculative read. Unused work is capped at 512 KiB across tasks, with at most 64 admissions of at most 128 KiB per session. Foreground reads never wait for a separate prediction barrier.

### Protocol / 复现

1. Sort all 500 Verified test IDs lexically per repository. The prior sample used indices 0, n−1, floor(n/2), floor(n/4) when n was at least 1, 2, 3 and 4 respectively. Remove those 43 IDs. Sort the remaining IDs within each repository by SHA-256 of UTF-8 `foreshadow-v0.11-` followed by the instance ID. Take the lowest two per remaining repository, yielding 20 tasks across ten repositories.
2. Use [the public submissions archive](https://github.com/SWE-bench/experiments/blob/main/analysis/download_logs.py), run `20250522_sweagent_claude-4-sonnet-20250514`. Keep successful `str_replace_editor view /testbed/...` actions on Python files present at the pinned base commit. Preserve inclusive ranges, with −1 indicating EOF. Do not apply mid-run file mutations. No future steps enter the predictor.
3. Use a fresh direct session for every strategy and task, with Git history and personal habits disabled. Hash both compact text and structured results against the reference. The count replay waits for prefetch to finish after every read to give all strategies equal opportunity. The timing replay has no such barrier.
4. From the repository root, use Node 22 and Python 3.10+. Verify the committed figures offline, then optionally check public sources or build a live local replay. Prepare the [previous checkout](https://github.com/xingchenyd/foreshadow/tree/479112d008487f8981d22432ec4500bbcc943aa8) in a separate directory and run `npm ci` and `npm run build` there for historical comparisons. Only point the scripts at a trusted compiled build.

```sh
python scripts/swe-check.py
python scripts/swe-check.py --sources
npm ci
npm run build
python scripts/swe-snapshots.py ../read-snapshots
node scripts/replay-swe.mjs --previous-dist ../foreshadow-010/dist ../read-snapshots
node scripts/swe-latency.mjs ../foreshadow-010/dist ../read-snapshots
```

不传 `--previous-dist` 时，计数脚本读取清单中的历史计数。计时脚本始终运行两版实际实现。只复测耗时可向下载脚本传 `--held-out`。所有下载文件仅用作普通文本，不执行快照内的代码。网络下载前请预留本地磁盘空间。
