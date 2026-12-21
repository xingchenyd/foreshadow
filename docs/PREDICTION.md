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

### Source hints / 来源线索

With predictive context enabled and Adaptive selected, the desktop can derive [bounded path hints](../src/mcp/task-hints.ts) from the user's initial question. A literal relative path has priority over an inferred module. At most four normalized local candidates are handed to the reader. It rejects absolute paths, hidden and excluded directories and common sensitive filenames for this step. Foreground tool permissions still apply. Tool-only hosts can omit these hints.

自适应预读可以在模型首次调用工具前开始。打开预测上下文时，桌面端从当前用户提问中识别有限的源码路径，优先采用明确路径。普通 MCP 宿主可以只靠工具结果预测。读取已缓存文件、复用一次搜索建立的索引、首次命中预读是不同的计数。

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

Adaptive adds evidence from exact symbol names, extra declaration patterns and task-specific probes to the common ranker. The [admission policy](../src/mcp/prediction.ts) separately checks whether the first eligible candidate merits a read. No future tool request or model text enters the decision. All feedback resets when the direct MCP session ends.

* The minimum score is 48 for explore and 50 for the other task types. A shared importer by itself cannot trigger a read. For an import without a detected call, count import candidates with at least this score. A unique leader receives four extra points. Each doubling of the count costs four points. These are heuristic weights, separate from the public ranking score.
* Files above 12, 24, 48 and 96 KiB respectively cost 5, 10, 18 and 34 extra points, using the highest applicable bracket only. The usual limit is 128 KiB. A single explicit first path can access the shared unused-byte budget of 512 KiB.
* If the next two successful file reads go elsewhere, or a stale file has to be reread directly, the corresponding task's threshold rises by 12 points. Files over 24 KiB add another six. The total additional threshold is bounded to 0–48. A first successful reuse lowers it by 18, including a late hit. A file skipped solely due to recent misses lowers it by four, so otherwise promising reads can resume.
* `--stats` exposes path-free `adaptive` counters. `weak`, `ambiguous`, `cost` and `feedback` indicate rejected candidates. `budget` covers session and near-term byte limits. `unavailable` counts nonempty shortlists that yielded no safe usable file. `missedWithinWindow` counts misses within the two-read window and `lateHits` counts later recoveries. `unusedBytes` tracks the file sizes of outstanding unused speculative reads. A late hit decreases those bytes and still counts only once.

例如浏览代码时，某候选只有一个明确导入，原始分 62，唯一领先加 4 分。文件只有 8 KiB，初始门槛为 48，可以预读。连续两次预读在接下来各两次读取中都没用上，门槛会升至 72。相同的 66 分候选会被跳过。每次仅因近期失误而放弃预读，门槛下调 4 分，之后仍有机会重试。迟到的命中也会被记录，重复点击同一个已读文件不会反复获得预测功劳。

### Limits and fallbacks · 边界与回退

* Read windows are bounded to 64 lines and 8,192 UTF-16 code units. Lines over 512 code units are skipped. The graph retains up to 64 observed files and 16 direct edges per file. Sibling hints consider at most four recent parents.
* One active prediction, no queue, at most four path checks and one source file per admitted attempt (128 KiB, or at most 512 KiB for an explicit first path). The session allows at most 64 admissions or 8 MiB of source data. Hidden and common dependency/build paths are excluded. Smart and adaptive skip hard-linked candidates. Guessed files never create their own predictions.
* [Optional local history](../src/mcp/history.ts) uses one fixed, name-only Git log of up to 64 non-merge commits. A pair must occur together at least twice in commits involving 2–12 files. The Git subprocess has a two-second timeout and 256 KiB output cap, separate from the source read budget. Git history is unavailable in subdirectories and linked worktrees with a `.git` file. Missing history, missing Git or a failed query leaves other signals active. No log message, author or diff is requested. The session does not refresh this graph.
* 预读最多同时执行一项，没有排队或递归读取。每次最多检查四条路径，最多预读一个源码文件。通常上限为 128 KiB，首个任务显式路径最多可使用 512 KiB 未用预算。整个会话最多预读 64 个文件、合计 8 MiB。可选的 Git 查询只读取最近至多 64 个非合并提交涉及的文件名，输出上限 256 KiB、超时两秒。至少共同出现两次才参与排序。无法使用 Git 时仍可使用其他信号。

[公开 SWE-bench 轨迹与耗时 / SWE-bench trace replay and timing](PREDICTION_REAL.md)
