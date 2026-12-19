# When a relevant passage names another section · 跟随文内引用

An attachment may introduce a project and name the committee that approved it. A later entry about the committee can contain the date. We try one hop between explicit, unambiguous titles present inside the same attachment. Two titles named in the query can also be selected directly. Extra space remains available for deeper matches. The general idea of following references between evidence documents is related to [Asai et al.](https://arxiv.org/abs/1911.10470). Foreshadow uses exact title matches and word counts locally. There is no trained graph, corpus lookup or model invocation.

## Frozen diagnostics

Use the same text and query in both arms. The comparison is against the previous window and paragraph ranking at [c2ef05d](https://github.com/xingchenyd/foreshadow/tree/c2ef05d551172750aa4865d42c89fe5441dc2a89). Every result includes non-activations of the new path.

- [HotpotQA](https://hotpotqa.github.io/) distractor. Format the ten entries as Markdown sections in their original order. Each title becomes a heading followed by the original joined sentences. For development take the first 1,450 training IDs sorted by SHA-256 in the first published parquet shard. For independent evaluation take the remaining validation questions after excluding the 200 used in the long-context comparison. Exclude one question with an unusable sentence reference. For each of the 7,204 questions, count complete containment of **every labelled sentence at its original position** in the returned text. A match in a different paragraph does not count. Check budgets of 1,600 and 2,400 UTF-16 units. These exercise the selector directly, including on short texts which would normally be attached in full.
- [LongBench](https://github.com/THUDM/LongBench/blob/main/LongBench/README.md) HotpotQA, [2WikiMultiHopQA](https://github.com/Alab-NII/2wikimultihop) and [MuSiQue](https://github.com/StonyBrookNLP/musique). Use the original contexts unchanged. Map by exact question to the corresponding development/validation release, then match the labelled support article titles. One question with conflicting source labels is excluded. The expanded Wikipedia articles differ from the sentence-labelled versions. For these 599 cases the metric is only **supporting-source coverage**. An article counts if at least 80 consecutive UTF-16 units in its body occur in one selected passage, or the whole body for shorter articles. Heading-only hits do not count. This proxy can count an article even when the exact fact is missing. Use 3,500 and 5,600 units. Also check presence of a literal answer alias of at least three characters other than yes or no among questions where such an alias appears in the input. Ignore whitespace variation and case.
- Register the acceptance tests before evaluating these splits. For Markdown, require more exact complete-sentence hits at both budgets, no more than one point lost on any-hit rate, and no more total serialized passage bytes. For numbered collections, require a net improvement in complete article coverage at both budgets with gains on at least two of three suites at each budget. Allow at most two percentage points of aggregate literal-answer recall loss at each budget. Keep unsuccessful results visible. These measurements never imply official answer quality or speed.

## Reproduction

Use a full checkout, Node 22 and Python 3.11+ with PyArrow. Work in a private directory outside the checkout. Replace REPO with the checkout path. Use a byte-preserving redirect in a POSIX shell, or Python on Windows.

```sh
python -c "import subprocess,pathlib; pathlib.Path('old-policy.cjs').write_bytes(subprocess.check_output(['git','-C','REPO','show','c2ef05d551172750aa4865d42c89fe5441dc2a89:desktop/context-policy.cjs']))"
python REPO/scripts/expanded/linked.py --train
node REPO/scripts/expanded/linked.cjs --train
python REPO/scripts/expanded/linked.py --held
node REPO/scripts/expanded/linked.cjs --held
node REPO/scripts/expanded/linked.cjs --check
```

The loader pins the four source datasets and five file digests. [HotpotQA](https://huggingface.co/datasets/hotpotqa/hotpot_qa) is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). [LongBench](https://huggingface.co/datasets/zai-org/LongBench), the [2Wiki mirror](https://huggingface.co/datasets/xanhho/2WikiMultihopQA) and the [MuSiQue mirror](https://huggingface.co/datasets/dgslibisey/MuSiQue) retain their respective authors and terms. Do not redistribute the inputs. Only bins and digests are published. A bin groups questions by target count, baseline hits, current hits and route activation. Its values sum cases, literal eligibility, characters before/after, serialized bytes before/after and literal hits before/after.

中文口径。短篇按原文坐标严格核验标注句是否拿全。长篇沿用 LongBench 的原始文章，百科版本与早期标注不同，只核验有没有读到每篇支持文章的正文。长文指标可以在缺少关键事实时命中，不能解读为答题正确率。两组都没有发起模型请求。

## Held out at [d15ba29](https://github.com/xingchenyd/foreshadow/tree/d15ba29)

[Recount the bins](../../docs/linked.json) with the command above. Rows below show counts before and after following references. Short-text and expanded-article hits have different meanings.

| Split | Budget | Complete | At least one | Literal answer present | JSON bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| HotpotQA sentences · 7,204 | 1,600 | 4,197 → 5,293 | 7,056 → 7,050 | — | 11,007,527 → 10,802,456 |
| HotpotQA sentences · 7,204 | 2,400 | 5,249 → 6,139 | 7,124 → 7,151 | — | 16,714,096 → 16,251,216 |
| LongBench HotpotQA · 200 | 3,500 | 121 → 154 | 198 → 199 | 104 → 129 of 160 | 722,626 → 688,611 |
| LongBench HotpotQA · 200 | 5,600 | 154 → 178 | 200 → 200 | 122 → 138 of 160 | 1,149,728 → 1,061,893 |
| LongBench 2Wiki · 200 | 3,500 | 122 → 158 | 197 → 199 | 108 → 150 of 178 | 724,929 → 653,880 |
| LongBench 2Wiki · 200 | 5,600 | 160 → 184 | 198 → 199 | 124 → 164 of 178 | 1,146,611 → 966,578 |
| LongBench MuSiQue · 199 | 3,500 | 72 → 102 | 191 → 191 | 59 → 81 of 180 | 717,884 → 708,707 |
| LongBench MuSiQue · 199 | 5,600 | 95 → 118 | 196 → 196 | 76 → 97 of 180 | 1,146,239 → 1,105,578 |

At the smaller HotpotQA budget, six fewer questions had any matching sentence. The number with every sentence increased by 1,096. The route met both prespecified thresholds. For LongBench, 5,600 units retrieved body text from every annotated source on 480 of 599 questions, up from 409. Of the 518 questions with an eligible literal answer, 399 included that string in the selection, up from 322.
