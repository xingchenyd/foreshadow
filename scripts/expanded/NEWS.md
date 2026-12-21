# Checking several sources at once · 多份材料联合选段

Does distributing one preview across a set of reports bring in **all** the needed facts? Use [MultiHop-RAG](https://github.com/yixuantt/MultiHop-RAG) by Yixuan Tang and Yi Yang ([paper](https://arxiv.org/abs/2401.15391), [dataset and ODC-By notice](https://huggingface.co/datasets/yixuantt/MultiHopRAG)). Use the same documents, order, filenames, query and provider settings for every comparison. This is an attachment retrieval check. It supplies a shortlist, so it does not test search over the open web or the whole database. No answers are generated.

## Design frozen before validation

- Use all 609 articles. Split by the SHA-256 integer of the original URL modulo three. Zero gives 204 development articles. The other 405 are held out. Use every question with at least one evidence fact and all supporting articles on the same side, giving 153 development and 849 held-out questions. Exclude 301 questions without facts and 1,253 cross-split cases. No article can occur on both sides. Several questions can reference the same article.
- For each question, include the supplied two to four evidence articles. Fill the six available attachment slots with other articles from the same split ordered by the hash of the question, a NUL and URL. Order the final six by URL hash. Each text contains the original title, publisher, publication date and article body. Only the query and attachments go into the selection logic. Filenames are source-1.md through source-6.md.
- Compare the ordinary preview, the separate per-file ranker at [45bb773](https://github.com/xingchenyd/foreshadow/tree/45bb773091caa9ff3f8ee8c7b0d322e13c74cfb3) and the joint selector. Run the actual first-turn attachment builder with a cold, empty history and Astra's local price setting. No provider calls. Include fallback cases. Count the UTF-8 bytes of the serialized request text, including the query, file labels, instructions, punctuation and offsets. This does not count model tokens or costs.
- A fact must occur in full inside a single selected passage of the correct file. Normalize whitespace only. The strict metric credits a question only if **every** reference fact was found. Also report any-hit, total facts recovered, source lengths, serialized bytes, and counts by query type. Keep the route if strict hits and individual facts increase over both comparators with no increase in total serialized bytes. Do not tune on the 849 held-out questions.
- This local selector uses within-set term frequencies, adjacent terms and the strength of nearby passages. Every source retains a label or a sample. It leaves room for stronger documents to contribute additional text. A request for complete coverage, a truncated file or an observed need to read further keeps the ordinary handling for those circumstances. No terms are shared across tasks.

## Reproduction

Run from a separate private directory with Python 3 and Node 22 after installing desktop dependencies. Replace REPO with the path to a full checkout. Only the metrics in news.json belong in a public result. Never commit the news corpus or prompts.

```sh
mkdir old-agent
git -C REPO archive --format=tar 45bb773091caa9ff3f8ee8c7b0d322e13c74cfb3 desktop > old.tar
tar -xf old.tar -C old-agent
python REPO/scripts/expanded/news.py --train
node REPO/scripts/expanded/news.cjs --train
python REPO/scripts/expanded/news.py --held
node REPO/scripts/expanded/news.cjs --held
node REPO/scripts/expanded/news.cjs --check
```

On Windows PowerShell 5.1, write the archive using Git's `--output` with an absolute path to avoid text conversion. The last command recounts the checked-in totals without a network connection. The corpus loader checks both upstream digests. Rebuilding verifies the old desktop modules before calling them.

中文说明见上面的固定口径。每道题模拟用户一次提交六篇文章，已知证据文章在其中，其他文章来自相同的数据划分。测试时仅使用问题和文章内容。只有每条标注事实都完整出现在对应文件的选段里，才算该题命中。开发集和验证集按文章网址分开。结果衡量第一轮选段的覆盖度和序列化字节数，模型回答质量、服务端用量和用户等待时间需要单独验证。

## Held-out results · 独立验证

[Recountable rows and totals](../../docs/news.json) at the frozen [implementation](https://github.com/xingchenyd/foreshadow/tree/f0f715b). One question fell back to the per-file path and remains in the denominator.

| First message | All facts in the correct sources | At least one | Individual facts | Serialized bytes |
| --- | ---: | ---: | ---: | ---: |
| Ordinary | 196 / 849 | 687 | 1,129 / 2,133 | 11,592,598 |
| Separate ranking | 254 / 849 | 719 | 1,230 / 2,133 | 5,953,494 |
| Joint selection | 430 / 849 | 796 | 1,551 / 2,133 | 5,167,245 |

联合选段在 849 题中完整覆盖 430 题。相对分别选段，完整覆盖多 176 题，首轮请求文本少 13.2%。仍有 419 题未带齐全部标注事实，后续随时可以补读。

## Live outcome by adapter

[New questions, two orders](PROTOCOL.md#prospective-six-attachment-comparison) · [Paired results](../../docs/EXPANDED.md)

Both clients completed 24 pairs each. On Astra the answer and both sources were right on 65 → 67 of 72 questions, with 35.34% less time and 41.78% fewer tokens. On Neon the same measure rose from 64 to 65, while time increased 30.23% and tokens increased 9.71%. The initial payload shrank by 48.10% in characters on Neon, but the client reported 819,368 thinking tokens versus 623,253 before. Thinking may already be included in the reported total. Do not add it again or infer causality from these aggregates. Keep the original preview when the native snapshot adapter would enter joint selection.

To reproduce the tested version use [c2ef05d](https://github.com/xingchenyd/foreshadow/commit/c2ef05d). The initial 420-second Neon turn limit was raised to 900 seconds after the third question of N7-off-2 timed out. It was raised to 1,800 seconds for all four N12 conversations after a timeout on the first question of N12-on-1. No completed conversation was replaced.
