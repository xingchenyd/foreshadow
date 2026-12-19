# Local history retrieval · 历史对话回查

Many requests name the subject in one message and a detail in the next. The candidate gives credit for additional matching words up to two messages away. Each returned message still needs its own match. Scores cannot propagate further. It also splits Han next to Latin script, recognizes capitalized two-letter abbreviations and groups some English inflections. No additional model, embeddings, external storage or extra excerpts. This is used by the API history selector and the topic fallback in a user-reviewed branch. It cannot replace a native provider's internal context.

[LongMemEval](https://github.com/xiaowu0162/LongMemEval) motivates separate checks for remembered details, time and speaker. Local support from neighboring statements relates to work on [chronological evidence retrieval](https://arxiv.org/abs/2608.27925). The comparison below evaluates a small change to the existing inverted index. No graph database or generated summary is involved.

## Evaluation fixed before the seven remaining conversations

- Use [LoCoMo](https://github.com/snap-research/LoCoMo), Maharana et al., [ACL 2024](https://aclanthology.org/2024.acl-long.747/). [CC BY-NC 4.0](https://github.com/snap-research/locomo/blob/main/LICENSE.txt). Read [the pinned text data](https://github.com/snap-research/locomo/blob/3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376/data/locomo10.json) privately. Do not bundle any source conversations. Rank conversation IDs by SHA-256 of `fs-topic/` plus the ID. Use the first three for development (498 eligible questions) and reserve the other seven. Keep non-adversarial questions with at least one source message and all evidence IDs present. Plain dialogue, speaker and session timestamp only. Omit images and generated observations. Pack adjacent A→B messages from the same session as pairs. Leave an unmatched slot empty rather than changing the speaking order.
- Revisit the earlier 470 scored [LongMemEval-S](https://huggingface.co/datasets/xiaowu0162/longmemeval) cases. Reuse its 127 development questions for selection. Report the previous 321 held and 22 live cases separately. Require that all 470 earlier counts match the archived experiment. These are repeat measurements. The live model runs retain their original selector.
- Each query has its own fresh read view. Use the same history retention and speaker rule for both selectors. Count evidence at the whole-message, partial-message and per-question levels. The primary measure requires every cited message in full. Count serialized characters including the recent window, speaker and date. Compare on the same questions. Require a gain of at least three percentage points in complete support on the seven LoCoMo conversations, and no more than a one-point drop on the 321 LongMemEval questions. In each split require no more than a one-point loss of aggregate evidence recall and no more than 4% growth in serialized length. These are engineering thresholds. Seven conversations cannot establish broad generalization.
- Use `git archive 74d238d desktop` to obtain the earlier implementation in a separate directory. Put the two source files named `locomo10.json` and `longmem.json` in the same private directory. From an empty output directory run `node <repo>/scripts/expanded/recall.cjs <previous-desktop-directory> <private-datasets>`. Use `--check` instead of both paths to recompute from the published counts. No data is sent to a provider.

评估只检查所选文字能否覆盖标注证据。每个问题最多 6 段历史摘录，合计最多 6,000 个 UTF-16 单元，最近一轮另计。对话里的标注只用于事后评分。LoCoMo 的七组留出对话来自另一数据源。LongMemEval 使用前一轮的划分做复核。实际回答、模型调用、额度与墙钟时间须单独验证。

## Results · 结果

| Set | Questions | All cited messages complete, earlier → candidate | Cited messages found | Serialized characters |
| --- | ---: | ---: | ---: | ---: |
| LoCoMo, 7 held conversations | 1,029 | 528 → 582 | 707 → 788 of 1,607 | 1,678,484 → 1,707,206 |
| LongMemEval-S, previous held split | 321 | 215 → 217 | 454 → 460 of 626 | 1,605,308 → 1,597,578 |
| LongMemEval-S, earlier live selection | 22 | 17 → 18 | 34 → 35 of 37 | 104,300 → 107,567 |

The candidate at [317935f](https://github.com/xingchenyd/foreshadow/commit/317935f) met the thresholds. [Public counts](../../docs/recall.json) include the development splits. LoCoMo complete support increased 5.25 percentage points with 1.71% more characters. The LongMemEval-S change was small. The new selector leaves literal lookup intact.

在七组留出对话里，完整找到全部证据的比例从 51.31% 升到 56.56%，序列化字符数增加 1.71%。LongMemEval-S 的 321 题复核中只多完整覆盖 2 题。保留了按主题回查时的相邻消息加权。精确查找仍按原文匹配。
