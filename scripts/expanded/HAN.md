# Chinese paragraph selection · 中文段落检索

The desktop Word reader separates paragraphs with one newline. The earlier selector required a blank line. In a long Chinese document, a request can then receive a passage cut off before its conclusion. The candidate recognizes single breaks in long lines of Han prose. It preserves the original offsets, query weighting, budget, fallback for short lines, and full-coverage instructions. It adds no model or tokenizer.

Use the dev snapshots of [C-MTEB T2Reranking](https://huggingface.co/datasets/C-MTEB/T2Reranking) and [C-MTEB Mmarco-reranking](https://huggingface.co/datasets/C-MTEB/Mmarco-reranking) for an offline adaptation. See also [T2Ranking](https://github.com/THUIR/T2Ranking). This is a test of excerpt selection in one already identified file. It does not measure end-to-end answers, cold corpus search, text extraction or a leaderboard score.

1. In a new private folder, download the [T2 parquet](https://huggingface.co/datasets/C-MTEB/T2Reranking/resolve/76631901a18387f85eaa53e5450019b87ad58ef9/data/dev-00000-of-00001-65d96bde8023d9b9.parquet) as `t2.parquet` and the [mMARCO parquet](https://huggingface.co/datasets/C-MTEB/Mmarco-reranking/resolve/8e0c766dbe9e16e1d221116a3f36795fbade07f6/data/dev-00000-of-00001-3df8a0d7f3506d33.parquet) as `mm.parquet`. Keep all source text outside the repository.
2. With PyArrow installed use `python /path/to/scripts/expanded/han.py --held`. Per query take all unique stripped positive and negative passages. Remove rows without both labels, with contradictory labels or without a question. Order by SHA-256 of a fixed prefix and the passage alone. Separate with one newline. Keep 5,601 to 400,000 UTF-16 units. T2 retains 3,678 held queries and reserves 821 for development by a stable hash of each query. Exclude 221 with missing categories, 1,407 short and two oversized inputs. Use all 100 mMARCO queries for transfer. The development prototype also tested blank lines and heavier length penalties. The latter improved complete short matches but lost long evidence, so retain the original length weighting.
3. Copy `desktop/context-policy.cjs` and `desktop/linked-passages.cjs` from commit `1e1ba1b2fd245591fb7381aaa32b06503ac7afa2` into a separate folder named `prior`. Run `node /path/to/scripts/expanded/han.cjs --held prior han.json`. For development use `--dev` in both steps.
4. Each query receives 1,800 and 5,600 characters. Count queries containing at least one **whole** positive passage, total whole positives, and the average per-query fraction of positives fully selected. Separately average the fraction of each positive passage covered, including partial returns. Average first across positives in a query and then across queries. Track serialized UTF-8 bytes including offset metadata. The source labels and positions are supplied only to the scorer.
5. Keep the change if both budgets gain at least five percentage points on T2 whole-passage hits and improve macro recall. Require no loss of macro recall on mMARCO and at most three fewer hits there. At neither budget on either source may average coverage fall by over two points. The public recount uses 32 query-hash groups per source and `node scripts/expanded/han.cjs --check`. No raw queries or articles are included.

中文测试把 C-MTEB 中每个问题的候选段落按内容摘要排序，按 Word 导入时的单换行方式排成一份材料。只给选段器看问题与正文。评分时根据原始位置检查是否完整带入至少一段相关原文，并统计每题相关段落的平均召回率和部分覆盖率。每份材料最多 40 万个 UTF-16 单元。数据源、预算和两组验证分别报告。该实验衡量选段质量，无法直接推断回答正确率、模型调用或节省的额度。

## Held results · 留出数据

| Source | Budget | At least one complete positive | Mean recall | Serialized bytes |
| --- | ---: | ---: | ---: | ---: |
| T2 | 1,800 | 1,964 → 2,986 / 3,678 | 11.75% → 27.33% | +11.91% |
| T2 | 5,600 | 3,189 → 3,543 / 3,678 | 38.62% → 59.13% | −0.17% |
| mMARCO | 1,800 | 6 → 24 / 100 | 6.00% → 24.00% | +4.89% |
| mMARCO | 5,600 | 19 → 28 / 100 | 18.33% → 27.33% | −50.27% |

The change passed the prespecified criteria in [def1434](https://github.com/xingchenyd/foreshadow/commit/def1434). Keep the original full reading path. With about a thousand competing passages per mMARCO question, even the larger budget missed all complete positives in 72 of 100 questions. The selector limits how many short paragraphs it will combine. At the smaller budget, improved coverage requires more bytes on both sources. [Recount data](../../docs/han.json)

两组测试均达到事先设定的门槛。小预算下，增加内容覆盖也增加了序列化字节数。每题接近一千段候选材料的 mMARCO 最难，在 5,600 字符预算下仍有 72 题没有完整选中任何相关段落。必须保留补读原文的途径。
