# File prediction on public read traces · 文件预测实测

Source snapshot [c38ad94](https://github.com/xingchenyd/foreshadow/tree/c38ad94ea31c46e78bf220479255470c9d07bb1b) is the historical Adaptive control. [Per-case counters](prediction-real.json) and the [read manifest](../scripts/swe-views.json) include ordinary reuse and first reuse of successful predictions separately.

These are offline reads from [SWE-bench Verified](https://huggingface.co/datasets/princeton-nlp/SWE-bench_Verified) and [SWE-agent Claude 4 Sonnet trajectories](https://github.com/SWE-bench/experiments/tree/main/evaluation/verified/20250522_sweagent_claude-4-sonnet-20250514). They measure wasted speculative bytes, timing in retained reads and foreground work. No upstream commands, patches, tests or models run. No issue-resolution score, wall-clock improvement or token savings can be inferred.

这是工具层的离线回放。普通命中指没有使用本次预测额度的缓存读取，预测命中只给每个预取文件首次成功复用计一次。所有策略逐条校验可见结果，预取完成后才继续，所以这里不测并发速度、任务解决率或模型费用。

## Results · 结果

Each cell shows **old Adaptive → new Adaptive**. Unused bytes include the full admitted bytes of a file with zero forecast reuse. A single ranged hit credits the file, so this measure cannot describe unused lines in a partially read file.

| Split | Cases | Reads | Ordinary hits | Direct reads | Prediction hits / prefetches | Hits on next read | Unused bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| First | 12 | 101 | 63 | 37 → 36 | 1/7 → 2/8 | 0 → 2 | 134,940 → 53,250 |
| Last | 11 | 105 | 54 | 49 → 50 | 2/2 → 1/1 | 1 → 0 | 0 → 0 |
| Median | 10 | 140 | 71 | 68 → 68 | 1/6 → 1/6 | 0 → 0 | 28,163 → 33,082 |
| Quarter · held out | 10 | 80 | 37 | 42 → 42 | 1/5 → 1/5 | 1 → 1 | 30,808 → 30,808 |
| Total | 43 | 426 | 225 | 196 → 196 | 5/20 → 5/20 | 2 → 3 | 193,911 → 117,140 |

Across 43 traces, speculative bytes fell from 291,694 to 184,885, and unused bytes fell 39.59%. The number of foreground executions and prediction hits stayed flat. The last split lost one useful prefetch, and the median split spent more unused bytes. The held-out results were unchanged. Explicit test mode reached 11/29 hits and 188 foreground reads, spending 734,725 speculative bytes with 390,085 unused. Running that mode indiscriminately would increase background work.

43 条轨迹合计 426 次读取。默认策略预取字节减少 36.62%，未用字节减少 39.59%，前台直接读取与预测命中总数未变。末位组少一次有用预测，中位组未用字节反而上升，留出组持平。强制测试模式共命中 11/29，但预取 734,725 字节，未用 390,085 字节，宜仅在确有测试意图时启用。

The first split reproduces the original 12-case study. We used the first, last and median groups to develop the policy. A more aggressive candidate that guessed test files without evidence in auto mode obtained 5 hits from 8 trials on the first group. On the median group it obtained 1 hit from 8 trials, with 58,336 unused bytes against 28,163 previously. That regression affected the final decision. Only the quarter group was held back until the current thresholds were fixed. These groups share repositories. They do not establish generalization to unrelated projects.

初版积极策略在原 12 题中预取 8 次、命中 5 次，但中位数组未用字节升至 58,336。最终版在自动模式下仅根据近期测试读取、目录中已出现的同名测试或明确测试意图提高测试文件优先级。显式 `--task-type test` 仍可使用主动测试配对。表中前三组都参与了设计，只有第四组在最终规则冻结后才评测。它是同仓不同题的留出组。

## Policy · 策略

- Python imports include `from . import module as alias`. Exact nested test names can be paired in either direction. Only returned windows are parsed, with at most four path probes and one speculative operation per foreground call.
- A second view of the same consecutive cached range does not trigger another guess. Different windows, changed content, search or listing can add evidence.
- Adaptive exploration limits unlisted targets to 32 KiB. Near-term outstanding bytes per task fall from 128 KiB to 32 KiB after misses. All tasks share a 512 KiB limit on unredeemed work, with the existing lifetime limit of 64 files at up to 128 KiB each. Useful reuse or cancellation releases outstanding bytes.
- Local summary counters include `immediateHits`, `secondHits`, `lateHits`, `budget` and `peakUnusedBytes`. The timing unit is a subsequent retained file read. A hit at distance 1 can span non-editor actions in the original trajectory.

## Protocol · 复现方法

1. For each repository, sort the 500 Verified test IDs in ascending lexical order within that repository. Take index 0, index n−1 when n≥2, index floor(n/2) when n≥3, and index floor(n/4) when n≥4. These disjoint samples are named first, last, median and quarter.
2. Use public run `20250522_sweagent_claude-4-sonnet-20250514` from the [SWE-bench submissions archive](https://github.com/SWE-bench/experiments/blob/main/analysis/download_logs.py). The source path below the archive is `verified/<run>/trajs/<id>/<id>.traj`. Retain only confirmed successful `str_replace_editor view /testbed/...` calls to Python files present in the base commit, preserving the inclusive line ranges. End −1 means EOF. The manifest contains paths, ranges, source hashes and counters only.
3. Each strategy starts an independent direct MCP session with Git history and personal habits disabled. Read the base snapshot, omitting edits and files created mid-run. Wait for prefetch after each call. Hash the compact user-visible reply and structured result together. Reject any mismatch with the recorded control hash, missing file or replay error.
4. The baseline column comes from the earlier implementation. Current runs recompute off, smart, adaptive and the explicit test setting. The latter is a separate scenario and never substitutes for the auto result.

From the repository root with Node 22 and Python 3.10 or newer, build the TypeScript project and prepare a fresh folder outside the checkout. The downloader needs network access and verifies pinned archive SHA-256 hashes. Once snapshots are present, the Node replay needs no network or model login.

```sh
npm ci
npm run build
python scripts/swe-snapshots.py ../foreshadow-read-snapshots
node scripts/replay-swe.mjs ../foreshadow-read-snapshots
```

下载脚本仅写入校验后的 Python 普通文件，不执行第三方代码。快照不会被提交。回放脚本可以接受多个本地快照目录，报告保留所有组别与单题计数。若上游重新打包导致校验和变化，先核对来源，切勿直接替换校验和。
