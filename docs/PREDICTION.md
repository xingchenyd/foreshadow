# Smart and adaptive read-ahead · 智能与自适应预读

Use **balanced** for the original low-cost relative import and single-file search hints. Choose **smart** when navigating between a caller, its dependencies and tests. Choose **adaptive** to reduce extra reads when navigation is unpredictable or files are large. It can forgo useful hits. **Off** disables prediction and keeps the normal foreground cache. All four profiles share the same three read-only MCP tools. No proxy, model request, prompt capture or API key is involved.

默认的 **balanced** 按导入顺序和单文件搜索结果预读。**smart** 结合已读代码里的调用、依赖、测试文件和搜索结果调整优先级。**adaptive** 在同一排序上根据证据、文件大小和近期复用情况决定要不要读，可能少读也少命中。**off** 关闭预测，常规读取缓存仍然有效。只处理通过这个 MCP 服务发起的工具请求，宿主自己的文件工具不会触发预测。

~~~sh
npm ci
npm run build
node dist/cli.js direct --workspace . --prefetch adaptive --task-type debug --stats
~~~

For a stdio host, supply the absolute CLI and project paths as in [Direct MCP](DIRECT_MCP.md). The CLI waits for JSON-RPC on stdin. Add `--git-history` only if you want the optional local Git signal. The JavaScript options are `createDirectMcp({ workspaceRoot, prefetch: 'adaptive', taskType: 'edit', gitHistory: true })`. Replace `adaptive` with `smart` for ranking without feedback.

在宿主中按 [Direct MCP](DIRECT_MCP.md) 配置命令，把 CLI 和项目目录替换成绝对路径。`--task-type` 和 `--git-history` 适用于 `smart` 和 `adaptive`。Git 历史默认关闭。只有明确开启且工作区根目录内有普通 `.git` 目录时，才会在后台查询一次本地提交涉及的文件名。

## How to choose a task · 任务类型

| `--task-type` | Preference | 适用场景 |
| --- | --- | --- |
| `auto` | A test path selects test mode. A recent search can suggest debug or test. Otherwise use explore. | 默认。根据文件路径和搜索线索推断，不读取用户提示词。 |
| `debug` | Called imports and call sites in search results | 从调用点跟进具体实现，排查错误。 |
| `test` | Matching source and test names, test files in search results | 编写或检查测试，从失败测试返回源码。 |
| `explore` | Direct dependencies, called symbols and definitions | 了解模块结构，查找函数定义。 |
| `edit` | Related implementation files, with extra weight for repeated Git co-changes when enabled | 修改代码前判断经常一起变动的文件。 |

The [ranker](../src/mcp/prediction.ts) builds a small graph from lines **already returned** to the caller. If one module imports two others, reading one dependency can bring its sibling into consideration. It also recognizes common relative JS/TS imports, assigned CommonJS calls, Python relative imports, quoted C/C++ includes and simple Rust module declarations. Names, aliases and call order are lexical hints. They can be wrong for dynamic imports, comments, shadowed variables, generated files or unusual project layouts.

A complete search with up to 16 matches can choose between a definition, a caller and a test. A tie for the best file produces no search prediction. An explicit directory listing can confirm names. Listings never trigger a separate crawl. Only the first 256 entries per listing are considered and the session remembers at most 512 names.

### Reading a prediction · 如何看分数

For example, a debug read of a module that imports `pay` and calls `pay()` can lead to this additional field on the **first** matching read's `structuredContent`.

~~~json
{
  "prediction": {
    "taskType": "debug",
    "score": 88,
    "reasons": ["import", "call"],
    "rank": 1,
    "candidates": 6
  }
}
~~~

Here 53 points for a debug dependency plus 35 points for a call give 88. Additional evidence, alternatives for the same import and known directory entries can change the ordering. Scores are capped at 100. **88 does not mean an 88% success probability.** Candidate counts include inferred names whose existence is still unknown. At most four paths are checked and only one file can be admitted. The metadata contains no source text or file names. A host that forwards structured metadata to the model may use extra context. Compact text and the actual tool result stay unchanged.

`--stats` sends path-free diagnostics to stderr. The `predictionHits` counter in smart and adaptive measures first actual reuse. A background request that simply joined foreground work or found an existing cache entry earns no credit. Ordinary repeat reads can increase `completedHits` without increasing `predictionHits`. Programmatic users can optionally supply `onPrediction` to inspect up to four shortlisted **relative paths** locally. Do not forward that callback to logs if paths are private.

例如调试时，导入关系计 53 分，代码中出现调用再加 35 分，合计 88 分。分数用于排序，不能当作命中概率。候选数包括尚未验证是否存在的路径。`predictionHits` 只统计预读后首次成功复用，重复打开同一文件不会再计一次预测命中。若客户端把整个结构化对象一并发送给模型，附加字段仍可能占用上下文。

### How adaptive decides · 如何决定是否预读

The ranking score stays the same as in smart mode. The [admission policy](../src/mcp/prediction.ts) separately checks whether the first eligible candidate merits a read. No future tool request or model text enters the decision. All feedback resets when the direct MCP session ends.

* The minimum score is 48 for explore and 50 for the other task types. A shared importer by itself cannot trigger a read. For an import without a detected call, count import candidates with at least this score. A unique leader receives four extra points. Each doubling of the count costs four points. These are heuristic weights, separate from the public ranking score.
* Files above 12, 24, 48 and 96 KiB respectively cost 5, 10, 18 and 34 extra points, using the highest applicable bracket only. Files over 128 KiB remain ineligible.
* If the next two successful file reads go elsewhere, or a stale file has to be reread directly, the corresponding task's threshold rises by 12 points. Files over 24 KiB add another six. The total additional threshold is bounded to 0–48. A first successful reuse lowers it by 18, including a late hit. A file skipped solely due to recent misses lowers it by four, so otherwise promising reads can resume.
* `--stats` exposes path-free `adaptive` counters. `weak`, `ambiguous`, `cost` and `feedback` indicate rejected candidates. `unavailable` counts nonempty shortlists that yielded no safe usable file. `missedWithinWindow` counts misses within the two-read window and `lateHits` counts later recoveries. `unusedBytes` tracks the file sizes of outstanding unused speculative reads. A late hit decreases those bytes and still counts only once.

例如浏览代码时，某候选只有一个明确导入，原始分 62，唯一领先加 4 分。文件只有 8 KiB，初始门槛为 48，可以预读。连续两次预读在接下来各两次读取中都没用上，门槛会升至 72。相同的 66 分候选会被跳过。每次仅因近期失误而放弃预读，门槛下调 4 分，之后仍有机会重试。迟到的命中也会被记录，重复点击同一个已读文件不会反复获得预测功劳。

### Limits and fallbacks · 边界与回退

* Read windows are bounded to 64 lines and 8,192 UTF-16 code units. Lines over 512 code units are skipped. The graph retains up to 64 observed files and 16 direct edges per file. Sibling hints consider at most four recent parents.
* One active prediction, no queue, at most four path checks and one source file up to 128 KiB per admitted attempt. The session allows at most 64 admissions or 8 MiB of source data. Hidden and common dependency/build paths are excluded. Smart and adaptive skip hard-linked candidates. Guessed files never create their own predictions.
* [Optional local history](../src/mcp/history.ts) uses one fixed, name-only Git log of up to 64 non-merge commits. A pair must occur together at least twice in commits involving 2–12 files. The Git subprocess has a two-second timeout and 256 KiB output cap, separate from the source read budget. Git history is unavailable in subdirectories and linked worktrees with a `.git` file. Missing history, missing Git or a failed query leaves other signals active. No log message, author or diff is requested. The session does not refresh this graph.
* 预读最多同时执行一项，没有排队或递归读取。每次最多检查四条路径，最多预读一个 128 KiB 以内的源码文件。整个会话最多预读 64 个文件、合计 8 MiB。可选的 Git 查询只读取最近至多 64 个非合并提交涉及的文件名，输出上限 256 KiB、超时两秒。至少共同出现两次才参与排序。无法使用 Git 时仍可使用其他信号。

## Reproduce the comparison · 可复现实测

Run from this checkout with Node.js 22+, Git and the development dependencies installed. The script writes only to its own temporary fixture. It does not alter this checkout or inspect its Git history.

~~~sh
npm run build
node scripts/eval-prediction.mjs
node scripts/eval-prediction.mjs --details
npm run build:test
node --test dist-test/tests/prediction.test.js dist-test/tests/direct-mcp.test.js
~~~

The [replay](../scripts/eval-prediction.mjs) creates a fresh session per trace and profile. It awaits background completion after each call, including the final call, to isolate completed reuse and count wasted admissions. No explicit file repeats within a trace. SHA-256 comparisons cover compact text and result data against off. Runtime timing, cache source and prediction metadata are excluded. A follow-up is any explicit read after the first tool in a trace. The numerator counts reads served by completed warm files, potentially predicted more than one step earlier. Byte counts use file sizes at admission and can vary with checkout line endings and revisions.

**Foreshadow checkout, nine hand-written routes.** Each profile has 24 reads and 15 follow-ups. No Git history is used. All 24 outputs matched off in every profile. The short traces illustrate the initial admission policy. No candidate was rejected due to learned feedback in this group.

| Profile | Hits / follow-ups | Files admitted | Foreground executions | Bytes admitted | Bytes unused |
| --- | ---: | ---: | ---: | ---: | ---: |
| Off | 0 / 15 | 0 | 24 | 0 | 0 |
| Balanced | 5 / 15 | 17 | 19 | 127,800 | 99,858 |
| Smart auto | 7 / 15 | 21 | 17 | 157,987 | 113,418 |
| Adaptive auto | 7 / 15 | 15 | 17 | 95,737 | 51,168 |
| Smart with task | 8 / 15 | 20 | 16 | 149,856 | 99,089 |
| Adaptive with task | 8 / 15 | 14 | 16 | 83,353 | 32,586 |

**All local static import/export pairs.** The TypeScript compiler independently enumerated all 75 distinct directed relative edges resolving to source files under `src/`. Each session read one importer and then one target. All profiles matched off on 150/150 outputs. No feedback can accumulate in these two-step sessions.

| Profile | Hits / follow-ups | Files admitted | Bytes admitted | Bytes unused |
| --- | ---: | ---: | ---: | ---: |
| Off | 0 / 75 | 0 | 0 | 0 |
| Balanced | 19 / 75 | 116 | 1,025,046 | 885,051 |
| Smart auto | 19 / 75 | 140 | 957,065 | 825,399 |
| Adaptive auto | 19 / 75 | 115 | 778,145 | 646,479 |

**Synthetic fixture.** Fourteen traces cover 29 calls and 15 follow-ups, including a deliberately unrelated read and two possible next files after the same first request. The temporary Git repository has two small commits. All profiles matched off on 29/29 outputs. Adaptive gives up one hit on a sibling dependency supported only by a common importer.

| Profile | Hits / follow-ups | Files admitted | Bytes admitted | Bytes unused |
| --- | ---: | ---: | ---: | ---: |
| Off | 0 / 15 | 0 | 0 | 0 |
| Balanced | 4 / 15 | 9 | 331 | 179 |
| Smart auto | 9 / 15 | 19 | 778 | 370 |
| Adaptive auto | 8 / 15 | 15 | 664 | 295 |
| Smart with task | 12 / 15 | 19 | 718 | 253 |
| Adaptive with task | 11 / 15 | 15 | 604 | 178 |
| Smart with task and Git | 13 / 15 | 20 | 754 | 253 |
| Adaptive with task and Git | 12 / 15 | 16 | 640 | 178 |

### Scrambled order and recovery · 乱序与恢复

Eight deterministic shuffles of the 24 TypeScript source files use seeds 1–8. A second run stops each permutation halfway through. Across each group all compact text and result hashes matched off. The table reports **hits / admissions**, so a complete traversal will eventually use every speculative read. That does not establish next-file prediction accuracy.

| Workload | Calls | Off | Balanced | Smart auto | Adaptive auto |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full shuffles | 192 | 0 / 0 | 61 / 61 | 95 / 95 | 50 / 50 |
| First half of each shuffle | 96 | 0 / 0 | 19 / 45 | 24 / 69 | 13 / 34 |
| Ignore every dependency | 24 | 0 / 0 | 0 / 24 | 0 / 24 | 0 / 7 |
| Ignore 12, then follow 12 | 36 | 0 / 0 | 12 / 24 | 12 / 24 | 8 / 13 |

Only 10 of the 95 smart hits and 4 of the 50 adaptive hits in the full shuffles occurred on the immediately following read. Nine adaptive hits occurred within two reads and 41 came later. Halfway through, adaptive reduced unused bytes from 430,210 to 159,750 compared with smart, but also lost 11 eventual hits. All 13 adaptive hits in the half-length traces were late.

The two synthetic sequences use distinct source files with one direct import each. Ignoring all 24 dependencies caused 17 feedback skips. In the recovery session, adaptive admitted five files during the first 12 ignored imports and eight during the next 12 followed imports. All eight were used, but recovery cost four potential hits relative to smart. Stats are session-local. Run `--details` for each trace's hash, counters and recovery phases.

**结果边界。** 这些数据来自 Windows、Node.js 22.17.0。本仓库 9 条人工导航路线中，指定任务后两种排序策略均命中 8/15，预读从 20 次降到 14 次。全部 75 条静态相对导入和导出关系逐条回放，均命中 19 次，预读从 140 次降到 115 次。这两组短路线展示的是首次筛选效果。长序列才会体现反馈作用。

恢复也需要时间。连续忽略 24 个依赖时，预读从 24 次降到 7 次。先忽略 12 个、再跟进 12 个时，自适应模式在后半段命中 8 次，智能模式命中 12 次。完整乱序遍历时，所有预读最终都会用上，但自适应模式的 50 次复用中只有 4 次发生在紧接着的下一次读取。只看最终复用次数会高估预测能力。

脚本在每步后等待预读完成，计入最后一步之后未使用的预读。真实会话中，下一次请求可能早于预读完成，也可能完全转向别处。各组紧凑文本和工具结果与关闭预读时一致。这里没有使用真实用户轨迹或模型对话，数据不能证明交互延迟、模型用量或费用下降。
