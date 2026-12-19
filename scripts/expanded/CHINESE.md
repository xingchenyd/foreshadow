# Reading in Chinese · 中文长文问答

Use [LongBench v1](https://aclanthology.org/2024.acl-long.172/) MultiFieldQA-zh in an attachment workflow. Preserve the original language, document and question. The [upstream prompt](https://github.com/THUDM/LongBench/blob/main/LongBench/config/dataset2prompt.json) asks for a short answer. Refer to the attachment and give both arms identical directions to use only its contents. All 19 of the 200 questions with contexts longer than the app's normal 12,000 UTF-16 units are included. No selection by answer. This is a small application-level evaluation. The single-turn leaderboard protocol differs.

## Plan fixed before collection

Group identical texts, in order of first occurrence. Six sources have a single question. Attach them once. Six have two or three questions (13 in all). Pin those in each arm to answer the questions in sequence in one conversation. No subsequent questions or references are visible in advance. Off uses ordinary client context. On permits the app to select relevant passages or distribute sections over consecutive turns of a pinned attachment. Both arms can reread.

For each of the 12 texts evaluate both arms with fresh conversations, in alternating order by text, and reverse the order in a second pass. Run on both xhigh clients in [the main protocol](PROTOCOL.md), with the same permissions, timing and usage reporting. Compare within provider. Keep all answers. Report official mean Chinese word F1 on 38 responses per arm, overall and split by single vs repeated sources. Grade the complete returned text using the highest F1 among the reference answers for that question. F1 can penalize valid paraphrases. A score of 1 means matching normalized word counts. Report elapsed time and token totals with 10,000 paired resamples by document. Do not combine these scores with accuracies on other benchmarks.

This is a transfer check, with no tuning on these questions. It cannot establish a general Chinese-language advantage or justify a new language switch. Investigate any degradation alongside the held-document and Chinese retrieval studies. The shipping decision on pinning remains subject to the separate QuALITY tests.

## Reproduction

* Use a private folder outside the checkout, Python 3.11+ with pyarrow, jieba 0.42.1, rouge 1.0.1 and fuzzywuzzy 0.18.0. Save the unmodified [upstream metrics.py](https://github.com/THUDM/LongBench/blob/main/LongBench/metrics.py) there, Git blob `657cf773dcca6ef2aaeae96353055f208e95b35f`. The script verifies its digest before loading it. The [source archive](https://huggingface.co/datasets/zai-org/LongBench/tree/5e628be450b7e67fb7ae6e201bd6d8f7056f7672) is pinned by revision and digest in [linked.py](linked.py).
* Run `python /path/to/scripts/expanded/chinese.py --check-scorer` and `node /path/to/scripts/expanded/chinese.cjs --plan`. Use the built client and official accounts as in the main protocol. For each provider run `node /path/to/scripts/expanded/chinese.cjs PROVIDER IDS` with all IDs ending in -1, then all ending in -2. Grade using `python /path/to/scripts/expanded/chinese.py --grade PROVIDER`. Replace PROVIDER with codex or agy. Keep questions, reference files, responses and client logs private.

选取 LongBench 第一版 MultiFieldQA-zh 中超过普通预览长度的全部 19 道题。按原文完全相同分组，六篇只问一次，六篇固定在会话中连续提问。两轮交叉顺序，每个模型每组收集 38 个回答。用上游中文分词 F1，逐题取最高参考答案分数，再求平均。此处评价的是带附件、能补读的应用流程，分数不等于答对题数，也不能与官方榜单直接比较。
