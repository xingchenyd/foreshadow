# Offline repository replay · 开源仓库离线对照

[中文结论](#中文结论) · [English findings](#english-findings) · [Results / 数据](#results) · [Reproduce / 复现](#reproduce)

## 中文结论

在本机的 32 条固定任务中，**连续发起工具调用时，关闭预读最快**。每次调用后留出 10 毫秒时，`smart` 覆盖最多后续读取，每遍前台耗时中位数由 197.446 降至 184.500 毫秒。这个差距只涉及 131 次本地工具调用。测试没有调用模型，也没有测量用户从提问到得到回答的时间。

`adaptive` 适合关注后台读量的场景。与 `smart` 相比，在每步预读都完成的独立对照中，未被后续读取用到的文件从 49 个降至 32 个，对应字节从 635,627 降至 268,773，减少 57.72%。代价是少命中 7 次。在 Flask 上，`adaptive` 的命中还比 `balanced` 少一次。选择模式应结合实际任务间隔和本地资源成本。

## English findings

**Back-to-back calls were fastest with prefetch off.** With a fixed 10 ms gap, `smart` had the most hits and the lowest median foreground time in this run. The difference from `off` was 12.946 ms across 131 local calls. No model ran, so the results cannot establish end-to-end speed, token consumption or account usage.

In a separate diagnostic that lets prefetch finish, `adaptive` reduced unused file bytes by 57.72% versus `smart`, trading away seven hits. On Flask it had one fewer hit than `balanced`. Choose a mode based on available idle time and the cost of unused reads.

## Results

### Sources · 固定源码

The links pin the exact upstream commits. Counts include all regular files, with a separate count for the named extension, including tests. The ripgrep `HomebrewFormula` symlink was skipped. Only temporary regular files were materialized. No external project code is included in Foreshadow.

链接指向本次使用的固定提交。统计普通文件，语言列仅计所示扩展名，包含测试文件。ripgrep 中的 `HomebrewFormula` 符号链接未展开。外部源码只在测试时临时还原。

| Repository / 固定版本 | Language | Files | Bytes | Files by extension | Bytes by extension |
| --- | --- | ---: | ---: | ---: | ---: |
| [Express v5.1.0](https://github.com/expressjs/express/tree/cd7d4397c398a3f3ecadeaf9ef6ac1377bd414c4) | JavaScript `.js` | 225 | 743,122 | 142 | 538,295 |
| [Flask 3.1.1](https://github.com/pallets/flask/tree/7fff56f5172c48b6f3aedf17ee14ef5c2533dfd1) | Python `.py` | 234 | 1,774,151 | 83 | 572,524 |
| [Vue core v3.5.17](https://github.com/vuejs/core/tree/5f8314cb7f4b25efcc189987639bd9ac7f171926) | TypeScript `.ts` | 700 | 5,864,508 | 478 | 3,899,199 |
| [ripgrep 14.1.1](https://github.com/BurntSushi/ripgrep/tree/4649aa9700619f94cf9c66876e9549d83420e16c) | Rust `.rs` | 212 | 3,025,946 | 98 | 1,694,509 |

### Foreground wall time · 前台工具耗时

Windows x64, Node.js 22.17.0, 2026-12-12. Each row covers four counterbalanced passes. Hits are summed over 392 later reads. The middle two numeric columns show the median and range of **per-pass sums** for 131 calls, in milliseconds. The last column uses all individual file reads. Compare modes within one schedule.

每组轮换四次执行顺序。命中数按四遍合计，共 392 次非首步读取。每遍将 131 个工具的前台耗时相加，再取四遍的中位数和范围。末列为单次文件读取耗时中位数。请在相同间隔内比较各模式。

| Schedule | Mode | Ready + in flight / 命中 | Median pass ms | Pass range ms | Median read ms |
| --- | --- | ---: | ---: | ---: | ---: |
| No gap | off | 0 + 0 | 147.285 | 144.215–150.263 | 0.845 |
| No gap | balanced | 4 + 4 | 167.215 | 165.269–168.861 | 1.011 |
| No gap | smart | 8 + 4 | 199.536 | 194.313–203.249 | 1.135 |
| No gap | adaptive | 8 + 4 | 199.239 | 197.572–202.778 | 1.151 |
| 10 ms | off | 0 + 0 | 197.446 | 197.030–198.123 | 1.342 |
| 10 ms | balanced | 92 + 0 | 189.472 | 187.740–195.518 | 1.300 |
| 10 ms | smart | 136 + 0 | 184.500 | 182.182–191.617 | 1.256 |
| 10 ms | adaptive | 108 + 0 | 192.836 | 191.122–197.560 | 1.309 |

Timing surrounds the in-process MCP `handleJsonRpc` call. Neither timed schedule waits on `waitForPrefetch()`. The 10 ms timer runs independently of background readiness and is excluded from the stopwatch. These figures exclude process startup, stdio, model work and teardown. Files had already been materialized and read for validation. The OS page cache was not flushed. Four local passes cannot establish stable speedups elsewhere.

计时只包围进程内 MCP 调用。两种计时场景均不等待预读完成。固定间隔由独立定时器控制并从计时中剔除。进程启动、标准输入输出、模型推理和收尾时间均未计入。源文件已提前还原并用于校验，没有清空操作系统文件缓存。本机四次回放不足以证明其他设备也有稳定收益。

### Ranking diagnostic · 独立排序实验

A separate pass calls `waitForPrefetch()` after every action, including the last. It counts unused tail work and reports **no latency**. There are 98 non-initial reads. Each trace reads a given path only once. A hit can reuse a prediction from several steps earlier.

单独回放一遍，每步包括末步都等预读完成，末步触发却未使用的工作也计入。此处只衡量选择与复用，不报告时延。分母是 98 次非首步读取。每条轨迹内文件路径不重复，命中允许来自数步之前的预测。

| Mode | Hits / 98 | Admitted files | Unused files | Admitted bytes | Unused file bytes | Outside returned ranges |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| off | 0 | 0 | 0 | 0 | 0 | 0 |
| balanced | 23 | 54 | 31 | 787,313 | 400,067 | 81,427 |
| smart | 34 | 83 | 49 | 1,183,176 | 635,627 | 81,427 |
| adaptive | 27 | 59 | 32 | 581,385 | 268,773 | 58,501 |

| Repository | Calls | Later reads | Balanced hits | Smart hits | Adaptive hits |
| --- | ---: | ---: | ---: | ---: | ---: |
| Express | 34 | 25 | 8 | 10 | 9 |
| Flask | 33 | 25 | 8 | 9 | 7 |
| Vue core | 33 | 25 | 5 | 8 | 8 |
| ripgrep | 31 | 23 | 2 | 7 | 3 |

Admitted bytes sum the sizes of files accepted for read-ahead. Unused file bytes exclude the entire size of each file reused at least once. For a range hit the last column separately counts unread portions of that file. These are logical file sizes. OS caching, coalesced reads and metadata lookups affect actual physical I/O.

预读字节按获准预读的文件大小计算。未用字节只计后续从未复用的文件。如果命中仅用于部分行，文件内超出返回范围的字节另列。上述数据衡量逻辑文件大小，物理磁盘读量还受系统缓存、请求合并和元数据查询影响。

### Verification · 等价性

The [script](../scripts/eval-repositories.mjs) fixes eight hand-authored routes per repository. They include import chains, alternate dependencies, tests, line ranges, list and search operations, and unrelated jumps. The routes were chosen independently of agent logs. A fresh session uses `taskType: auto` and no Git history. It never sees the future route.

每个项目 8 条人工编排路线，包含依赖链、非首选依赖、测试文件、行范围、目录、搜索和跨模块跳转。每条路线使用独立会话，自动推断任务类型，关闭 Git 历史，不向预测器泄露后续步骤。样本覆盖多类行为，不能据此推断生产流量的构成。

- 131 calls per pass, including 115 file reads. 每遍 131 个调用，其中 115 个文件读取。
- 4,716 replies in total, including 131 baseline calls. All 4,585 other calls belonged to traces matching the baseline SHA-256 over ordered requests, tool text and semantic results. Telemetry is excluded. 全部轨迹校验一致，哈希覆盖有序请求、工具正文和实际结果，排除诊断信息。
- 4,140 file reads checked directly against pinned file text or selected lines. 逐次与固定源码或指定行内容核对。
- 1,589,860 UTF-8 bytes of compact tool text per pass for every mode. 每种模式每遍返回的工具正文均为 1,589,860 字节。实际模型请求还会包含历史消息与协议字段。

## Reproduce

Use Node.js 22+, Git and an installed Foreshadow checkout. Choose a **new cache directory outside the repository** with an existing parent. The commands below use a sibling directory. Only preparation downloads upstream Git objects. Running the evaluator afterward needs no network, API credentials or model. The cache can be reused. Each replay removes its temporary working trees automatically.

使用 Node.js 22 以上、Git 和已安装依赖的 Foreshadow 工作区。缓存请选仓库外的新目录，示例使用同级目录。首次准备仅下载指定提交的 Git 对象，不运行外部项目脚本。之后可断网重复评测。测试自动清除临时工作树，保留指定的可复用缓存。

```sh
npm run build
node scripts/eval-repositories.mjs --prepare --cache ../foreshadow-eval-cache
node scripts/eval-repositories.mjs --inventory --cache ../foreshadow-eval-cache
node scripts/eval-repositories.mjs --cache ../foreshadow-eval-cache --repeats 4 --details
```

The JSON report contains combined and per-project summaries. Counts are totals across the indicated passes. `--details` includes per-trace hashes and measurements without source text. Timing and races vary by host and load. JSON 报告提供整体和分项目汇总，计数按标示的遍数累加。详细输出包含各轨迹的哈希与测量值，不包含外部源码。耗时和抢先完成的次数会随运行环境变化。

| Fingerprint | SHA-256 |
| --- | --- |
| Reference traces / 基准轨迹 | `c30d0f1b688b36936d4da24227e1f6525c95ab7248af934f32d66e6b7fe2c53e` |
| `dist/mcp/prediction.js` | `73795e2252ada738757625d829955663b5f630ffd1ffc0e06b44def9f7a61f36` |
