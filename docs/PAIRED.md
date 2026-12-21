# Foreshadow 0.11 · 同模型配对实测 / Within-model comparisons

> 历史存档。当前版本、分组结果和复算见 [0.12](EXPANDED.md)。 Historical comparison. See [0.12](EXPANDED.md) for the larger evaluation and recount.

2026-12-19 · Windows x64 · Node 22.17 · Codex CLI 0.178.0-alpha.5 · agy 1.5.30

[逐轮计数 / Turns](paired-turns.json) · [汇总 / CSV](paired-totals.csv) · [复现 / Reproduction](../scripts/paired/) · [文件预读单独试验 / MCP replay](PREDICTION_REAL.md)

共 13 组公开样本，104 个隔离会话，256 轮模型回答。两个模型都通过官方客户端连接。每项任务每个模型按两种设置各运行两遍，第二遍反转顺序。统计所有已完成任务，含判分未通过的结果。数据来自开发期间使用的桌面 Workspace，不是完整排行榜或签名安装包的计时。

We ran 13 public samples in 104 sessions, for 256 responses. Each client ran each setting twice in reversed order. We used the desktop Workspace during development, with sessions started in isolated read-only directories. Each result includes failed answer checks. These are adapted subsets and local scoring rules. No official leaderboard submission was made.

## Desktop workloads · 真实桌面路径

Five workloads toggle predictive context with the same model, effort and attachments. Both arms keep adaptive file prefetch available. The independent memory experiment follows below. Durations are sums of per-turn wall time from Workspace submission through completion, including startup of a fresh thread, local material selection, model and tool waits. Initial account detection, dataset staging, grader/renderer subprocesses and Docker are excluded. Some runs overlapped. Wall-clock sums are not the duration of the entire experiment.

五类任务只切换预测上下文。两组的工具预读均为自适应。每个模型各 16 对会话，每组 54 轮。计时含线程启动、桌面材料处理、模型和工具等待，排除登录检测、题目准备、外部文件生成及验收。不同批次有交叠，耗时对服务负载和缓存敏感。

| Model | Total seconds | Faster pairs | Median ms saved / pair | Total tokens | Checks passed |
|---|---:|---:|---:|---:|---:|
| Astra XHigh | 350.824 → 359.962 | 7/16 | −188 | 1,251,413 → 1,141,755 | 36 → 34 / 40 |
| Neon XHigh | 2,012.575 → 1,735.129 | 11/16 | +11,157.5 | 1,068,515 → 823,001 | 39 → 39 / 40 |

Rows below are off → on. Times and usage go down when the change is negative. The checks have task-specific denominators. Pooling them cannot yield a general accuracy score.

| Sample | Astra seconds | Astra tokens | Astra checks | Neon seconds | Neon tokens | Neon checks |
|---|---:|---:|---:|---:|---:|---:|
| SCBench | 41.893 → 39.413 | 374,432 → 324,251 | 16 → 16 / 16 | 350.341 → 185.485 | 332,755 → 128,059 | 16 → 16 / 16 |
| ConvFinQA | 43.067 → 40.717 | 239,821 → 240,210 | 10 → 10 / 14 | 371.723 → 382.413 | 141,016 → 138,561 | 14 → 14 / 14 |
| τ²-bench | 59.958 → 81.738 | 222,294 → 208,747 | 4 → 4 / 4 | 252.665 → 236.964 | 126,667 → 125,186 | 4 → 4 / 4 |
| GDPval | 152.432 → 143.614 | 148,136 → 147,607 | 4 → 2 / 4 | 617.741 → 591.674 | 278,060 → 274,508 | 3 → 3 / 4 |
| SWE-bench | 53.474 → 54.480 | 266,730 → 220,940 | 2 → 2 / 2 | 420.105 → 338.593 | 190,017 → 156,687 | 2 → 2 / 2 |

**How to read the results.** Astra reduced tokens by 8.76% and took 2.60% longer. It was slower in all four retail pairs. Neon reduced tokens by 22.98% and time by 13.79%. Long reading and the single repair account for 246.368 of 277.446 seconds saved on Neon. A few slow turns and provider tool choices materially influence these totals. These observations do not establish the independent effect of speculative file reads. See the [held-out MCP comparison](PREDICTION_REAL.md).

**成本。** [Astra Standard 参考单价](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-plus-and-pro-plans)按每百万非缓存输入、缓存输入和输出分别 200、10、1,000 积分计算。用量换算为 89.998 → 75.672 积分，下降 15.92%。把每个会话首轮的缓存读取都按新输入重算，结果为 120.649 → 108.028，下降 10.46%。这项敏感性分析包括首轮工具往返，不能当作强制关闭缓存的实验。Neon 的缓存列可能超过输入，仅采用客户端上报的 total。Google 的账号剩余比例没有按任务或开关拆分。两边都没有逐任务实际扣款或底层模型请求数。

**Metering.** Astra uses (200 × uncached + 10 × cached + 1,000 × output) / 1,000,000. Estimates fell 15.92%, or 10.46% after repricing first-turn cache reads as regular input. Neon reports totals and separate cache counters that can exceed input. No quota conversion is assumed. Tool events and provider updates do not count underlying model invocations.

## Memory experiment · 隔离测量历史检索

[LongMemEval S](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/tree/98d7416c24c778c2fee6e6f3006e7a073259d48f) 的第 0、70、233、366、444 题分别取自用户记忆、多会话、时间推理、知识更新、助手记忆。每题各两次。关闭时使用最近问答，开启时用当前问题取回至多六条较早的原文。由脚本调用同一个 SessionHistory 并注入证据，官方客户端不会默认相应地读取往期个人对话。答题使用实际模型。第 444 题初版判据把人名当成了答案，复核原题后改为检查周日的 8 am 至 4 pm 班次，两个模型的全部开关组都重新评分，四个开启结果从未通过变为通过。第 70 题开启后两个模型仍都少算了一件物品。

| Model | Correct | Seconds | Tokens |
|---|---:|---:|---:|
| Astra | 2 → 8 / 10 | 32.402 → 37.651 | 190,375 → 205,905 |
| Neon | 2 → 8 / 10 | 135.302 → 333.883 | 185,499 → 232,546 |

This separate test supplies up to six older passages in addition to recent pairs. The script controls retrieval. It does not grant official clients access to personal prior threads. We corrected a name-versus-shift scoring error on item 444 across both arms. Both models still missed the clothing count on item 70. Including these 40 responses, Astra took 383.226 → 397.613 seconds and used 1,441,788 → 1,347,660 tokens (128.199 → 117.152 estimated credits). Neon took 2,147.877 → 2,069.012 seconds and used 1,254,014 → 1,055,547 tokens.

## Sources and checks · 数据来源与判分

- [SCBench](https://huggingface.co/datasets/microsoft/SCBench/tree/283310bb8c5ba6909dd9a6b1be087d2937f76f6d/data) · English choice rows 36 and 40 from the earlier corpus. Four questions per document, exact option match. Reattach the document on each turn. These texts were used previously. No claim of blind evaluation. Both turned-on runs reused the numeric document index on subsequent questions. The clients can still choose to read more.
- [ConvFinQA](https://github.com/czyssrs/ConvFinQA/tree/cf3eed2d5984960bf06bb8145bcea5e80b0222a6) · development row 12. Seven sequential numeric questions. Relative tolerance 0.0001, absolute tolerance 0.00001. Percent signs are normalized. The two arms supplied identical desktop prompts.
- [τ²-bench retail](https://github.com/sierra-research/tau2-bench/tree/d92229001ad574251e4696545abcae1e74c3edaf/data/tau2/domains/retail) · tasks 0 and 11. A scripted customer replaces the generative user simulator. The model chooses actions with arguments, executed against disposable local data using the upstream retail methods. Each three-turn result is checked against the expected final database state.
- [GDPval](https://huggingface.co/datasets/openai/gdpval) · two tasks, tour accounts and municipal scheduling. Each model supplies two structured replies. The local renderer creates XLSX and PDF deliverables. Reopening 16 workbooks and 8 memos verified 12/16 task runs against all checks. The G8 date/section checks and the memo keyword checks are separate. Wording and dates written as numbers can fail literal checks. Both arms supplied identical prompts. This is a limited automated assessment, with no expert grading. [Adapters and limitations](../scripts/workbench-eval/)
- [SWE-bench Verified](https://huggingface.co/datasets/princeton-nlp/SWE-bench_Verified) · pytest-dev__pytest-10051. A two-turn, file-localized task supplies the issue and the relevant source file, followed by a request for structured edits. The [official evaluation image](https://www.swebench.com/SWE-bench/guides/evaluation/) runs the original test patch and the affected test module offline. The unmodified control fails the new test and passes all 15 regressions. Eight model patches passed all 16. This measures a bounded repair, with no full-repository localization or general solve-rate claim.

[查看离线核对与联网复现命令 / Verification and replay](../scripts/paired/README.md)
