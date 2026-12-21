# Foreshadow 0.12 · 什么时候值得提前准备材料？

[官网交互版 / Interactive](https://xingchenyd.github.io/foreshadow/#trials) · [逐轮计数 / Turn data](expanded-turns.json) · [完整统计 / Summary](expanded-summary.json) · [下载离线复算包 / Offline ZIP](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.0/Foreshadow-0.12.0-results.zip)

## 收录范围 / Coverage

这份 0.12.0 记录保留 Astra 的完整实验，以及 Neon 已完成并评分的主实验、历史问答、六份材料和源码修复。Neon 的 DataBench 首组已采集 11/12 对（110 次问答），停止时未完成评分，整组未纳入统计。其余未完成的 Neon 扩展组也不计分。没有用 Astra 的结果代填。报告中的测试来自下文标明的多个冻结版本。

The 0.12.0 record includes Astra's completed studies and Neon's graded primary, history, six-report and repair comparisons. Neon DataBench collection stopped at 11 of 12 pairs (110 answers) before grading. The entire group and the remaining unfinished Neon extensions are excluded. The revisions below identify which implementation ran each comparison.

## 结论 / Findings

**Astra 在保留长文和跨材料核对上受益，Neon 的跨材料测试却更慢。** 单次读取已经很快时，额外的预读和索引也会占用时间。桌面端将「预测上下文」作为逐工作区的可选设置。模型、资料长度和对话方式都会改变结果。

- **先看完整主实验。** 在同一组 30 个样本上，两种模型各跑 60 对。Astra 总耗时增加 3.86%，Token 减少 16.99%，按 Standard 费率估算的积分减少 12.29%。客观检查保持 162/174。Neon 总耗时减少 0.55%，Token 减少 9.11%，客观检查由 167/174 降至 165/174。两者的总耗时变化区间都跨过零。主实验保留最初实现的数据。
- **同一模型在不同任务上表现差别很大。** SCBench 上两种模型均保持 78/78，Astra 耗时减少 16.88%，Neon 减少 15.44%。主实验的已知文件修复却使两者都更慢。后续改用按行选段，分模型重新实测。Astra 的耗时与积分都下降，Neon 在全部修复通过的情况下仍花了更多时间和 Token，因此在该路径保留常规预览。
- **不能仅靠少发字符判断节省。** 另一次 QuALITY 对照中，Astra 每题重开并提供全文，比保留同一会话少用 2.90% 的 Token，预估积分却从 47.42 增至 204.29。缓存输入有价格，频繁重发非缓存输入也有代价。详见下方分解。
- **总量省了，个别任务仍可能超过 1.5 倍。** Astra 主实验的 Standard 估算积分从 307.70 到 269.87，合计为对照的 0.877 倍。60 对里有 39 对积分下降，30 对同时更快、积分更少且得分不降，也有 6 对达到对照的 1.5 倍或以上。其中 2 对的提示内容完全相同。Neon 有 32 对同时更快、总 Token 更少且得分不降，2 对总 Token 达到对照的 1.5 倍或以上。
- **工具次数不能当成模型请求次数。** 主实验记录到 Astra 的工具次数从 103 降至 58，Neon 从 258 降至 135。两个官方客户端都没有提供可核实的底层模型请求总数。无法从这些数据推出少调用了几次模型，或套餐实际少扣了多少额度。

**English.** The primary comparison contains 30 source cases and 60 paired runs per model. With predictive context, Astra spent 3.86% more time, with 16.99% fewer tokens and 12.29% fewer estimated Standard credits. Quality stayed at 162/174 checks. Neon took 0.55% less time with 9.11% fewer tokens and dropped from 167 to 165 of 174 checks. Both time intervals include zero. On SCBench, both kept 78/78 correct while taking about 15–17% less time. Known-file repairs initially got slower on both. The follow-up helped Astra on aggregate. Neon retains the ordinary source preview because the candidate increased both time and tokens. Astra’s combined Standard estimate fell from 307.70 to 269.87 credits, or 0.877×. Out of 60 pairs, 30 were faster with lower estimated credits and no score loss. Six reached at least 1.5× the control’s credit estimate, including two with identical prompts. On Neon, 32 pairs were faster with fewer total tokens and no score loss. Two used at least 1.5× the control’s tokens. Tool events fell from 103 to 58 and 258 to 135 in the primary run. The official clients do not disclose equivalent counts of underlying model requests or exact plan debits.

## 如何读表 / Reading the tables

同一行比较同一个模型的两种处理方法。每题两次，第二次反转顺序。箭头从对照到候选。**正数表示节省，负数表示增加**。比例按两边的总量计算。更快一栏为右侧更快的对数除以配对数。质量列显示通过数和总检查数，中文 F1 与 ROUGE-L 行改用百分制均分。真实产品会因条件未满足而回退，未采用的实验结果仍列在表中。

Each row uses the same model on both sides. Positive percentages are reductions in summed totals, negative values mean more time or usage. Brackets show descriptive 95% intervals from 10,000 stratified, paired resamples by case, keeping both repetitions together. Small samples and service variability limit generalization. The score is the number of passed checks out of the common denominator, except for the F1 and ROUGE-L rows on a 0–100 scale. A gate records a predeclared adoption criterion. A dash means there was no separate automatic decision for that row.

主实验汇总与五个分项互相包含。历史、重开、会议及插件能力各有单独对照，部分行共享观测。十篇合计复用两组文章。不能跨行累加，不能跨服务直接比速度或相加 Token。这里的实验记录按「样本 × 模型 × 组别 × 重复」计，重开组的一条记录可能启动多个线程。

The primary total contains its five subtotals. Some rows reuse a control or a candidate. A run is a case, model, arm and repetition. A restart run can involve multiple threads. Do not sum the rows or compare platforms as a speed ranking.

每张表下方可展开查看逐对表现。「同时满足」要求同一对中耗时和对应消耗严格下降，且客观检查通过数或该案例的平均得分没有下降。两边都答错也可能持平。另统计右侧达到左侧 1.5 倍及以上的次数，分母只含左侧大于零的配对。这是事后按配对统计的波动，不参与是否采用的判定。两组 Astra 都按 Standard 运行，**没有与 Codex 加速模式直接对照**。

Expand the tables for joint outcomes. A pair qualifies when time and the specified usage measure both decrease and its score holds or improves. The 1.5× columns count ratios at or above that threshold among pairs with a positive baseline. This descriptive check uses the two arms of each study. Both Astra arms used Standard service. No accelerated service tier was tested.

<!-- begin measured comparisons -->

1,008 条实验记录 / runs · 3,264 轮 / turns · 10,000 次分组重采样 / clustered bootstrap draws

### gpt-6.3-astra · xhigh · Standard

| 对照 / Comparison | 更快 / Pairs | 质量 / Score | 耗时 / Time % | Tokens % | 积分 / Credits % | 达标 / Gate |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **主实验 / Primary** | 35/60 | 162 → 162 / 174 | -3.86% [-28.31, 14.52] | 16.99% [12.79, 21.51] | 12.29% [2.44, 21.31] | — |
| SCBench | 13/20 | 78 → 78 / 78 | 16.88% [3.37, 30.14] | 20.72% [14.84, 28.49] | 26.27% [14.80, 36.60] | — |
| ConvFinQA | 6/12 | 56 → 56 / 68 | 0.55% [-9.53, 9.09] | -0.09% [-0.27, 0.04] | 10.60% [-33.39, 38.42] | — |
| τ²-bench | 5/12 | 12 → 12 / 12 | -0.93% [-8.24, 5.08] | 0.01% [-0.09, 0.10] | 2.70% [-25.77, 28.92] | — |
| GDPval | 7/8 | 8 → 8 / 8 | 23.29% [6.66, 41.99] | 0.27% [-0.34, 0.85] | 7.92% [1.31, 15.45] | — |
| SWE-bench Verified | 4/8 | 8 → 8 / 8 | -51.22% [-177.99, 18.84] | 44.21% [28.79, 62.49] | -2.47% [-31.77, 18.27] | — |
| MultiHop-RAG | 21/24 | 65 → 67 / 72 | 35.34% [22.16, 46.34] | 41.78% [29.13, 52.60] | 47.18% [34.50, 58.33] | 通过 / Yes |
| QuALITY · 保留 / Pinned | 12/12 | 113 → 117 / 120 | 17.51% [13.29, 21.56] | 40.55% [37.40, 43.89] | 57.42% [51.04, 61.16] | 通过 / Yes |
| QuALITY · 追加 / Shorter | 4/8 | 76 → 79 / 80 | -2.32% [-11.83, 8.70] | 39.74% [35.72, 44.30] | 52.75% [44.51, 61.22] | — |
| SWE-bench · 源码 / Source | 11/16 | 16 → 16 / 16 | 14.24% [-11.22, 34.79] | 56.69% [44.09, 67.61] | 38.64% [29.40, 48.15] | — |
| DataBench · 首组 / First | 9/12 | 59 → 60 / 60 | 12.69% [-7.24, 27.99] | 54.33% [49.46, 58.74] | 48.19% [44.06, 51.99] | — |
| DataBench · 新题 / New | 10/12 | 60 → 60 / 60 | 17.21% [2.97, 32.48] | 51.53% [44.04, 60.23] | 53.27% [48.18, 60.43] | 通过 / Yes |
| LongBench · 中文 F1 | 17/24 | 58.92 → 57.54 | 23.41% [10.83, 36.04] | 28.96% [17.55, 42.12] | 24.57% [2.82, 42.47] | — |
| QMSum · ROUGE-L vs Rank | 18/28 | 22.73 → 22.40 | -4.13% [-27.65, 12.84] | 7.16% [-2.80, 16.50] | 1.15% [-6.47, 7.98] | 未过 / No |
| QMSum · ROUGE-L vs Off | 22/28 | 21.76 → 22.40 | 0.67% [-20.95, 14.59] | 13.31% [5.03, 23.00] | 13.36% [9.16, 18.24] | — |
| LongMemEval-S · 扩展 / Wider | 22/44 | 36 → 38 / 44 | 1.46% [-6.80, 8.92] | 14.65% [12.72, 16.51] | 42.03% [27.38, 54.07] | — |
| LongMemEval-S · 近期 / Recent | 18/44 | 2 → 38 / 44 | -2.94% [-12.36, 5.87] | 7.82% [5.66, 9.83] | 33.10% [13.20, 48.15] | — |
| QuALITY · 重开 / Restart | 1/12 | 116 → 116 / 120 | -29.25% [-37.69, -22.22] | 2.90% [2.76, 3.05] | -330.77% [-403.44, -257.16] | — |
| QuALITY · 重开选段 / Restart + excerpts | 0/12 | 116 → 110 / 120 | -34.13% [-40.19, -26.37] | 17.04% [15.33, 18.67] | -157.18% [-202.55, -122.17] | — |
| DataBench · 查表 / Query | 10/12 | 59 → 59 / 60 | 29.19% [4.81, 45.69] | -9.74% [-40.06, 9.54] | -4.65% [-18.47, 6.77] | 通过 / Yes |
| SWE-bench · 导航 / Navigation | 10/16 | 16 → 16 / 16 | 1.62% [-6.04, 8.17] | 0.74% [-10.46, 9.48] | -5.65% [-24.00, 5.83] | — |
| SWE-bench · 邻行 / Context | 7/16 | 16 → 16 / 16 | 0.69% [-5.26, 6.49] | 4.76% [-1.47, 9.48] | -1.11% [-24.32, 16.94] | 通过 / Yes |

<details>
<summary>查看实际总量、调用和缓存 / Inspect observed totals, tools and cache reads</summary>

| 对照 / Comparison | 秒 / s | Tokens | 缓存读 / Cached | 工具 / Tools | 积分 / Credits |
| --- | ---: | ---: | ---: | ---: | ---: |
| **主实验 / Primary** | 1,267.87 → 1,316.86 | 5,175,749 → 4,296,236 | 3,969,891 → 3,265,421 | 103 → 58 | 307.70 → 269.87 |
| SCBench | 260.01 → 216.13 | 1,941,865 → 1,539,580 | 1,457,683 → 1,184,843 | 9 → 0 | 113.66 → 83.80 |
| ConvFinQA | 243.46 → 242.11 | 1,159,211 → 1,160,249 | 976,857 → 1,007,018 | 0 → 0 | 49.46 → 44.22 |
| τ²-bench | 177.71 → 179.36 | 706,029 → 705,927 | 530,499 → 536,836 | 0 → 0 | 44.14 → 42.95 |
| GDPval | 279.04 → 214.04 | 288,935 → 288,154 | 149,302 → 151,538 | 0 → 0 | 38.61 → 35.55 |
| SWE-bench Verified | 307.65 → 465.22 | 1,079,709 → 602,326 | 855,550 → 385,186 | 94 → 58 | 61.84 → 63.36 |
| MultiHop-RAG | 429.11 → 277.44 | 3,088,478 → 1,798,064 | 2,722,931 → 1,614,383 | 177 → 67 | 106.67 → 56.34 |
| QuALITY · 保留 / Pinned | 379.60 → 313.14 | 4,199,754 → 2,496,663 | 3,849,574 → 2,390,517 | 38 → 0 | 112.35 → 47.84 |
| QuALITY · 追加 / Shorter | 219.70 → 224.79 | 2,645,587 → 1,594,248 | 2,419,233 → 1,511,869 | 6 → 0 | 71.36 → 33.72 |
| SWE-bench · 源码 / Source | 520.51 → 446.40 | 2,242,925 → 971,359 | 1,964,659 → 801,823 | 217 → 21 | 88.17 → 54.10 |
| DataBench · 首组 / First | 405.75 → 354.26 | 4,727,785 → 2,159,182 | 4,202,370 → 1,884,859 | 197 → 127 | 152.71 → 79.12 |
| DataBench · 新题 / New | 352.46 → 291.82 | 4,156,336 → 2,014,370 | 3,616,666 → 1,774,915 | 70 → 46 | 148.61 → 69.45 |
| LongBench · 中文 F1 | 181.81 → 139.25 | 1,290,417 → 916,725 | 870,774 → 595,337 | 11 → 4 | 95.05 → 71.69 |
| QMSum · ROUGE-L vs Rank | 1,667.27 → 1,736.13 | 9,209,963 → 8,550,492 | 8,156,055 → 7,462,958 | 877 → 832 | 322.48 → 318.77 |
| QMSum · ROUGE-L vs Off | 1,747.78 → 1,736.13 | 9,862,914 → 8,550,492 | 8,625,356 → 7,462,958 | 1,276 → 832 | 367.94 → 318.77 |
| LongMemEval-S · 扩展 / Wider | 158.64 → 156.33 | 870,513 → 743,000 | 282,112 → 415,744 | 0 → 0 | 121.68 → 70.54 |
| LongMemEval-S · 近期 / Recent | 151.87 → 156.33 | 806,046 → 743,000 | 296,960 → 415,744 | 0 → 0 | 105.43 → 70.54 |
| QuALITY · 重开 / Restart | 329.53 → 425.92 | 2,453,412 → 2,382,288 | 2,346,048 → 1,444,352 | 0 → 0 | 47.42 → 204.29 |
| QuALITY · 重开选段 / Restart + excerpts | 329.53 → 442.00 | 2,453,412 → 2,035,336 | 2,346,048 → 1,514,496 | 0 → 0 | 47.42 → 121.97 |
| DataBench · 查表 / Query | 573.05 → 405.75 | 4,308,068 → 4,727,785 | 3,833,374 → 4,202,370 | 854 → 197 | 145.92 → 152.71 |
| SWE-bench · 导航 / Navigation | 424.53 → 417.64 | 1,915,078 → 1,900,954 | 1,817,814 → 1,788,046 | 101 → 92 | 46.81 → 49.46 |
| SWE-bench · 邻行 / Context | 432.89 → 429.90 | 1,990,594 → 1,895,763 | 1,865,009 → 1,761,886 | 100 → 91 | 53.23 → 53.81 |

</details>

<details>
<summary>多少对同时省时、少用且得分不降？ / How often did time and usage fall without a score loss?</summary>

| 对照 / Comparison | 同时满足 / Tokens | ≥ 1.5× Tokens | 同时满足 / Credits | ≥ 1.5× Credits |
| --- | ---: | ---: | ---: | ---: |
| **主实验 / Primary** | 30/60 | 0/60 | 30/60 | 6/60 |
| SCBench | 13/20 | 0/20 | 12/20 | 1/20 |
| ConvFinQA | 4/12 | 0/12 | 5/12 | 2/12 |
| τ²-bench | 4/12 | 0/12 | 2/12 | 2/12 |
| GDPval | 5/8 | 0/8 | 7/8 | 0/8 |
| SWE-bench Verified | 4/8 | 0/8 | 4/8 | 1/8 |
| MultiHop-RAG | 20/24 | 0/24 | 19/24 | 0/24 |
| QuALITY · 保留 / Pinned | 12/12 | 0/12 | 12/12 | 0/12 |
| QuALITY · 追加 / Shorter | 4/8 | 0/8 | 4/8 | 0/8 |
| SWE-bench · 源码 / Source | 11/16 | 0/16 | 9/16 | 0/16 |
| DataBench · 首组 / First | 9/12 | 0/12 | 9/12 | 0/12 |
| DataBench · 新题 / New | 10/12 | 0/12 | 10/12 | 0/12 |
| LongBench · 中文 F1 | 14/24 | 0/24 | 10/24 | 5/24 |
| QMSum · ROUGE-L vs Rank | 7/28 | 2/28 | 8/28 | 3/28 |
| QMSum · ROUGE-L vs Off | 12/28 | 0/28 | 12/28 | 0/28 |
| LongMemEval-S · 扩展 / Wider | 22/44 | 0/44 | 18/44 | 7/44 |
| LongMemEval-S · 近期 / Recent | 17/44 | 0/44 | 14/44 | 7/44 |
| QuALITY · 重开 / Restart | 1/12 | 0/12 | 0/12 | 12/12 |
| QuALITY · 重开选段 / Restart + excerpts | 0/12 | 0/12 | 0/12 | 11/12 |
| DataBench · 查表 / Query | 6/12 | 2/12 | 4/12 | 0/12 |
| SWE-bench · 导航 / Navigation | 6/16 | 1/16 | 8/16 | 1/16 |
| SWE-bench · 邻行 / Context | 6/16 | 0/16 | 7/16 | 2/16 |

</details>

### gemini-4-neon-xhigh

| 对照 / Comparison | 更快 / Pairs | 质量 / Score | 耗时 / Time % | Tokens % | 达标 / Gate |
| --- | ---: | ---: | ---: | ---: | --- |
| **主实验 / Primary** | 38/60 | 167 → 165 / 174 | 0.55% [-3.62, 4.67] | 9.11% [-3.85, 19.51] | — |
| SCBench | 16/20 | 78 → 78 / 78 | 15.44% [9.03, 21.35] | 22.57% [-6.47, 44.02] | — |
| ConvFinQA | 9/12 | 62 → 60 / 68 | 0.93% [-2.56, 5.07] | 2.03% [0.90, 4.06] | — |
| τ²-bench | 6/12 | 12 → 12 / 12 | -4.07% [-13.50, 4.19] | 3.85% [-4.62, 14.14] | — |
| GDPval | 6/8 | 7 → 7 / 8 | 10.87% [0.87, 24.53] | 6.97% [-19.41, 31.65] | — |
| SWE-bench Verified | 1/8 | 8 → 8 / 8 | -16.26% [-36.49, -1.67] | -11.56% [-28.18, 1.35] | — |
| MultiHop-RAG | 9/24 | 64 → 65 / 72 | -30.23% [-64.76, -1.13] | -9.71% [-31.10, 4.33] | 未过 / No |
| SWE-bench · 源码 / Source | 6/16 | 16 → 16 / 16 | -8.18% [-15.04, -1.94] | -2.01% [-8.08, 2.95] | 未过 / No |
| LongMemEval-S · 扩展 / Wider | 28/44 | 34 → 36 / 44 | 3.34% [-23.05, 29.85] | 12.49% [5.04, 20.29] | — |
| LongMemEval-S · 近期 / Recent | 9/44 | 2 → 36 / 44 | -267.88% [-550.27, -57.90] | -22.74% [-56.08, 1.74] | — |

<details>
<summary>查看实际总量、调用和缓存 / Inspect observed totals, tools and cache reads</summary>

| 对照 / Comparison | 秒 / s | Tokens | 缓存读 / Cached | 工具 / Tools |
| --- | ---: | ---: | ---: | ---: |
| **主实验 / Primary** | 7,698.92 → 7,656.63 | 4,644,954 → 4,221,661 | 13,374,089 → 8,169,515 | 258 → 135 |
| SCBench | 1,542.14 → 1,304.11 | 1,996,463 → 1,545,842 | 9,154,573 → 5,150,252 | 164 → 108 |
| ConvFinQA | 2,568.22 → 2,544.31 | 994,399 → 974,167 | 1,523,444 → 1,484,216 | 0 → 0 |
| τ²-bench | 643.39 → 669.60 | 392,527 → 377,412 | 429,487 → 449,187 | 0 → 0 |
| GDPval | 1,051.90 → 937.51 | 448,837 → 417,542 | 62,672 → 64,164 | 0 → 0 |
| SWE-bench Verified | 1,893.26 → 2,201.09 | 812,728 → 906,698 | 2,203,913 → 1,021,696 | 94 → 27 |
| MultiHop-RAG | 5,242.44 → 6,827.08 | 2,209,106 → 2,423,560 | 5,458,161 → 5,362,287 | 178 → 174 |
| SWE-bench · 源码 / Source | 4,063.74 → 4,396.09 | 1,659,987 → 1,693,381 | 4,084,002 → 3,962,146 | 142 → 132 |
| LongMemEval-S · 扩展 / Wider | 2,211.92 → 2,138.06 | 1,096,654 → 959,649 | 0 → 0 | 0 → 0 |
| LongMemEval-S · 近期 / Recent | 581.18 → 2,138.06 | 781,878 → 959,649 | 0 → 0 | 0 → 0 |

</details>

<details>
<summary>多少对同时省时、少用且得分不降？ / How often did time and usage fall without a score loss?</summary>

| 对照 / Comparison | 同时满足 / Tokens | ≥ 1.5× Tokens |
| --- | ---: | ---: |
| **主实验 / Primary** | 32/60 | 2/60 |
| SCBench | 14/20 | 2/20 |
| ConvFinQA | 6/12 | 0/12 |
| τ²-bench | 6/12 | 0/12 |
| GDPval | 5/8 | 0/8 |
| SWE-bench Verified | 1/8 | 0/8 |
| MultiHop-RAG | 8/24 | 3/24 |
| SWE-bench · 源码 / Source | 6/16 | 0/16 |
| LongMemEval-S · 扩展 / Wider | 28/44 | 0/44 |
| LongMemEval-S · 近期 / Recent | 8/44 | 6/44 |

</details>

<!-- end measured comparisons -->

## 长对话与缓存 / Long conversations and caching

[QuALITY](https://github.com/nyu-mll/quality) · 6 篇较长的授权文章，每篇固定 10 个问题，包含困难题。三种策略各完成两遍，每组共 120 个回答。每个问题都围绕同一篇文章，但未要求上一轮推导出下一轮答案。第一组在第一次发全文后保留原生线程。第二组每题重开线程并重发全文。第三组每题重开，只提供按题选择的内容。重开线程仍可能命中服务端缓存。

| Astra xhigh | 答对 / 120 | 用时 / s | 非缓存输入 / Fresh | 缓存输入 / Cached | 输出 / Output | 总 Token | 预估积分 / Credits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 全文一次，持续提问 / Native | 116 | 329.53 | 104,250 | 2,346,048 | 3,114 | 2,453,412 | 47.42 |
| 重开并重发全文 / Restart | 116 | 425.92 | 935,110 | 1,444,352 | 2,826 | 2,382,288 | 204.29 |
| 重开并选段 / Restart + excerpts | 110 | 442.00 | 517,522 | 1,514,496 | 3,318 | 2,035,336 | 121.97 |

[Astra Standard 参考费率](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business)按每百万 Token 计算，非缓存输入 200、缓存输入 10、输出 1,000 积分。第一行的算式为 `(104250 × 200 + 2346048 × 10 + 3114 × 1000) / 1000000 = 47.42448`。单就输入而言，删去 20 个缓存 Token 再新增 1 个非缓存 Token，估算成本持平。输出和工具回合也会改变成本。

**敏感性分析。** 把每对实验的缓存命中比例都设为这对实验两侧的算术平均数，保持各自输入总量和输出不变。原生与重发全文重算为 129.01 和 125.08 积分，原生与重开选段重算为 96.92 和 81.04。每一对的假设不同。只缩短输入确实有机会降低成本，但前提是缓存比例没有显著变差。这是对已观测用量的重新定价，客户端并没有控制服务端缓存。

**另一项独立测试**在同一原生线程反复附上材料。普通预览、每轮选段、保留同一份原文并渐进补入三组分别为 113、112、117 个正确回答。首尾两组的附件补读由 38 次变为 0，估算积分从 112.35 降至 47.84。保持双方缓存比例相同重新计价后仍减少约 39.82%。另用四篇较短的文章验证，正确数由 76/80 到 79/80，积分减少 52.75%，用时却增加 2.32%。不能将这项实验的第一组与上表第一行混为一谈。

**English.** Restarting a conversation does not switch off a provider cache. On six long QuALITY articles, resending the full text each time cut raw tokens by 2.90% but used 204.29 versus 47.42 estimated Astra Standard credits. At an identical hypothetical cache mix within each pair, those figures become 125.08 and 129.01. This separates the effects of input length and cache share arithmetically. It cannot identify why a cache hit occurred. The separate pinned trial kept the same thread and reattached the source on every turn. Staging new sections reduced the number of extra page reads from 38 to zero and the credit estimate from 112.35 to 47.84. On four additional shorter articles it saved credits but took 2.32% longer. Neon results above use provider totals without a guessed exchange rate.

## 分项实验 / What changed

| 实验 | 任务和判定 | 读数与限制 |
| --- | --- | --- |
| [SCBench、ConvFinQA、τ²-bench、GDPval、SWE-bench](../scripts/expanded/PROTOCOL.md) | 10 本书、6 组财务问答、6 个零售任务、4 项表格交付、4 项已知文件修复。按选择题、数值、模拟器状态、产物检查或指定测试计分。 | 主实验共 174 个检查点，每项权重和耗时不同。两模型各有 16 对实际发出的消息完全相同。Neon 少通过的两个检查都在这些对照中，模型波动不能排除。GDPval 未进行专家偏好评审。 |
| [LongMemEval-S](../scripts/expanded/RECALL.md) | 22 个案例。只看近期、近期加回查、聚焦旧证据三种上下文。表中两行的右侧共用同一组结果。 | 聚焦相对近期使 Astra 从 2/44 到 38/44，Neon 从 2/44 到 36/44。扩展回查基线更强，分别为 36/44 与 34/44。独立构造历史，只测上下文部件，未改写官方线程。 |
| [MultiHop-RAG](../scripts/expanded/NEWS.md) | 六份材料同时提供，12 组各三问，回答标签及两份出处都正确才通过。与离线评估的问题不重叠。 | Astra 标签 66 → 67、出处 70 → 72、两者同时正确 65 → 67，均以 72 为分母。177 次补读降至 67 次，其中只有 3 次是真实的预备页命中。Neon 同时正确 64 → 65，但多花 30.23% 时间和 9.71% Token。Google 路径保留常规预览。 |
| [DataBench](../scripts/expanded/TABLES.md) | 6 张原始 CSV 各 5 问。首组和新题组各 30 道，按官方比较器评分。第二组在同一批表上换题，支持最多 18 位小数。 | Astra 新题保持 60/60，工具从 70 到 46 次。仅开放查询工具的独立对照快 29.19%，但 Token 增加 9.74%，积分增加 4.65%。Google 使用自己的快照阅读器。 |
| [MultiFieldQA-zh](../scripts/expanded/CHINESE.md) | LongBench 中超过普通预览长度的全部 19 个问题，按相同原文分为 12 组，使用上游中文分词 F1。 | Astra 用时减少 23.41%，均分从 58.92 到 57.54。保持全文语义要求时仍需核对来源或完整阅读。 |
| [QMSum](../scripts/expanded/MEETINGS.md) | LongBench 的 14 份长会议记录，每份取前四问，三组各 112 个回答。按发言选择与常规选段的比较用于决策，另列普通预览。 | Astra 上按发言选择的方案比常规选段少用 7.16% Token，预估积分少 1.15%，总耗时增加 4.13%。ROUGE-L 从 22.735 降到 22.404，未采用。该指标只看词序重叠，无法证明摘要的事实完整性。 |
| [SWE-bench 源码修复](../scripts/expanded/PROTOCOL.md) | 固定 8 道题和已知文件，先诊断再编辑，用隔离的上游测试镜像验证。两个模型两侧各 16/16。 | Astra 在旧 4 题快 28.17%，新增 4 题慢 0.31%。总耗时减少 14.24%，区间跨零。Neon 慢 8.18% 且多用 2.01% Token。 |
| [SWE-bench 导航和邻行](../scripts/expanded/PROTOCOL.md) | Astra 单独两次对照，隐藏指定修复文件，要求先在只读项目中定位，生成单文件修改后评分。 | 项目预读 9/13 命中，占 51 次读取中的 9 次，另有 17 次普通缓存。邻行工具被明确请求 30 次，工具总数从 100 降至 91 次，积分却从 53.23 增至 53.81。默认仍只显示匹配行。 |

**English.** The initial tasks used original benchmark material and scoped objective checks. The long-memory rows compare selected histories prepared by the harness. The news task requires both the label and the correct article pair. Neon improved from 64 to 65 of 72, but took 30.23% longer and used 9.71% more tokens. The Google adapter retains the standard preview on this path. In the table study, the second question set used the same six CSVs with new questions after a decimal precision fix. The optional query tool alone increased estimated credits by 4.65%. MultiFieldQA-zh uses word F1, QMSum uses ROUGE-L. The QMSum candidate used fewer tokens than ordinary ranking, but took 4.13% longer overall and missed its quality criterion. The desktop keeps ordinary ranking. Known-file repairs and navigation are distinct restricted variants checked in isolated test images. On the additional four known-file repairs, Astra took 0.31% longer. In the navigation comparison 9 of 13 read-aheads were used, accounting for 9 of 51 reads. Offering neighboring lines reduced total tool events but cost more estimated credits. None of these results constitutes an official leaderboard submission.

## 实验环境与异常处理 / Method and interruptions

在 Windows x64 上使用 Node.js 22 和本机官方登录客户端。Codex 通过 [App Server](https://developers.openai.com/codex/app-server/) 选择 GPT-6.3-Astra、xhigh、默认服务层级。Google 通过 [Antigravity CLI](https://antigravity.google/docs/cli/headless/) 选择 Gemini 4 Neon XHigh。执行跨度跨越客户端更新，所选模型和档位固定，服务负载、缓存状态和远端版本无法锁定。两个服务可同时工作。按模型分别比较，保留顺序分组、相同请求子集及逐轮原始计数。

- **计时。** 从发送前开始，包含任务启动、客户端等待、工具和本地记录。排除一次性登录、准备语料与事后评分。主实验不假设用户一定会停下来等索引。另用 SCBench 原文验证本地准备，十篇合计的提交路径中位数从按需的 184.96 毫秒到已准备的 69.63 毫秒。把前置准备也算上要 211.46 毫秒。只测本机组装，不能用这个差值推断回答速度。
- **计量。** Codex 输入已含缓存，原始总量为输入加输出。Neon 直接用客户端总量，既不重复加思考量，也不从输入中扣缓存。部分 agy 记录的缓存读取高于输入。模型内部推理次数、账户扣费和订阅倍率无法由这些计数推出。
- **客户端版本。** Google 较早的附件实验在同一条消息中既有通用附件工具提示，又有原生快照说明。正式版已统一使用 `read_file` 快照提示。对 72 轮新闻和 32 轮源码的本地请求回放，移除这处提示差异后，回退路径逐条匹配原常规预览的请求摘要。该回放只核对输入，没有重新调用模型。下方修订记录保留各组原始代码版本。
- **评分修订。** 初始版将明确要求用户确认、但末尾没有问号的零售回复拒绝。T14 的第一批整组排除并保留汇总，Astra 4 组 10 轮，Neon 4 组 8 轮。修订后两个模型全量重采该题。W10081 和 W14508 的五个参数化测试名在公开数据中截短，按未修改镜像打印的完整 ID 恢复，保留原检查数。
- **中断。** Neon 的 T18 记录完成后，清理临时目录出现异常，从下一个未记录任务 T0 重新开始。源码复测的 W14539-on-2、W7233-off-2 及两次 CLI 检测出现客户端错误。MultiHop-RAG 的 N7-off-2 在第三问触发 420 秒超时，前两问的 70.243 秒、43,695 Token 单独留档。该会话从头重跑，Neon 单轮等待上限提高至 900 秒。N12-on-1 的第一问仍超时，四个 N12 会话统一允许等待 1,800 秒。DataBench 的 U015-on-1 在第二问触发 900 秒超时，首问的 14.441 秒及 16,313 Token 单独留档。重启该会话后，后续表格实验两侧的 Neon 单轮上限统一调至 2,400 秒。超时轮没有完整用量。已完成的低分、慢速和失败结果均纳入统计。只有完整会话进入表内，未完成尝试和试验批次可能另有额外用量。

**English.** Windows x64 and Node 22 with official signed-in clients. Requests used the named models at xhigh. The Codex client requested the default service tier. Timing starts at submission and includes orchestration, service waits, tools and task records. Environment preparation, initial authentication and grading are excluded. Client updates, cache state, service load and background work can affect timings. A separate SCBench preparation check saved time on the submit path when ready but increased total local work. Neither earlier preparation nor faster local reads imply an equal reduction in model latency.

Earlier Google attachment trials combined generic attachment hints and instructions for the native snapshots. The release now names the snapshot reader consistently. In an offline check of the fallback route, all 72 news and 32 repair turn prompts matched the control digests after normalizing that instruction alone. This is an input check, not another model trial.

T14 was rerun in full on both providers after an imperative confirmation request exposed a scoring error. The original eight runs were excluded as a block. Five truncated pytest labels were restored from unmodified image output before checking repairs. On Neon we resumed after a temporary-folder cleanup error following T18 and restarted two interrupted repair conversations. Two CLI discovery attempts also failed. N7-off-2 timed out on the third question with the initial 420-second limit. The first two turns (70.243 seconds and 43,695 reported tokens) were set aside and the conversation was restarted with a 900-second limit. N12-on-1 then timed out on its first question. All four N12 conversations were allowed up to 1,800 seconds per turn. The second question of DataBench U015-on-1 timed out at 900 seconds. Its first turn (14.441 seconds and 16,313 tokens) was set aside. The restart and all remaining Neon table conversations used a 2,400-second turn limit on both arms. Usage for the interrupted questions was unavailable. No responses from incomplete attempts were spliced into completed runs. Missing attempts, pilots and failed connections may incur usage outside the published comparisons.

## 复算 / Reproduce

使用 Node.js 22.13 或更新版本，从仓库根目录或离线包解压目录运行。无需模型、密钥或依赖安装。

```sh
node scripts/expanded/recount.cjs
node --test scripts/expanded/report.test.cjs
```

[复算和按单项重新采集 / Recount and rerun one study](https://github.com/xingchenyd/foreshadow/blob/agent-v0.12.0/scripts/expanded/README.md) · [原始方案 / Protocol](../scripts/expanded/PROTOCOL.md) · [本机文件实验 / File replays](https://github.com/xingchenyd/foreshadow/blob/agent-v0.12.0/docs/PREDICTION_REAL.md) · [0.11 历史档案 / Archive](https://github.com/xingchenyd/foreshadow/blob/agent-v0.11.0/docs/PAIRED.md)

公开包可以复算每项计数、区间和采用条件，并检查官网与此页的表格。模型原答、服务商日志和完整第三方材料未公开。重新评分需要原始回答，重新调用会消耗相应服务的额度。各研究使用冻结的阶段版本，详见逐轮文件的 `revisions`。回退的候选仍可在对应提交查看。

The bundle checks totals, intervals, decision criteria, the Markdown tables and the site projection without provider access. It contains measurement counters and grades. Regrading requires original responses. Collecting a new run uses provider quota. For candidate versions, see `revisions` in the turn log. Some tested behavior was subsequently retired.
