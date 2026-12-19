# Full table questions · DataBench

The short finance dialogues in the main comparison were largely unchanged at the client. Can the app actually save work on longer tables? Test on the full files released with [DataBench](https://huggingface.co/datasets/cardiffnlp/databench) and [SemEval 2025 Task 8](https://aclanthology.org/2025.semeval-1.324/). This is a limited, multi-turn adaptation with the official comparator. It has no leaderboard standing.

## Design frozen before collecting responses

Use the [pinned files and hashes](tables.json). Development used the SEO, wine, zoo and books datasets. Check eight additional public sources on varied subjects, avoiding individual health or personnel records. Of Roller Coasters, Food, Supermarket, World, Pokémon features, Taxonomy, Cost of Living and Fires, the first is above the 320,000 UTF-16-unit table limit and Cost of Living fits the usual preview. Include all six remaining full CSVs (153 to 1,072 data rows). No column annotations, sample answers or golden answers enter the client.

Take one question of each of the five official answer types per table. Within each type take the smallest SHA-256 of `fs-table-v1/{directory}/{zero-based index}`. Keep dataset order, supplying only the original question, answer format and a common request to use the CSV and attachment tools. These are independent questions about a shared source. Pin the same table throughout a five-turn conversation.

Use Astra and Neon at xhigh through the same two official adapters as the [main runs](PROTOCOL.md). No fast tier, command or web access requested. Give each arm a fresh client and thread. Authenticate before the stopwatch. Include local selection, startup of the task, model work, reading and recording a result. Apply the same provider timeout in each condition (420 seconds for Codex and 900 for Google). Use two crossovers. Rotate by table, reverse the order in the second repetition and run the entire first repetition before the second. Count all responses, including wrong answers. Only incomplete conversations from interrupted runs can restart.

* **Off** uses ordinary attachment previews. Codex can ask for a local table query as well as a page. Neon has its native snapshot reader.
* **On** has the same tools and the predictive context switch enabled. It may use locally computed field statistics and actual rows in the regular 2,200-character structured evidence budget. Use exact headings, word matches and mentioned cells to rank fields. Explicit threshold counts refer to each indicated column independently. Whole-coverage requests, incomplete data and uncertain calculations retain the ordinary paths. The idea of distinguishing schema and cell matches draws on [TableRAG](https://papers.neurips.cc/paper_files/paper/2024/hash/88dd7aa6979e352fda7c4952ca8eac59-Abstract-Conference.html) and [SpreadsheetLLM](https://arxiv.org/abs/2407.09025). The client uses no additional model.
* **Plain** is a separate Codex diagnostic from revision `4871a5a` before query_table. It uses ordinary previews and read_material. Compare it to Off to isolate the likely impact of offering an extra read-only tool. The two arms have different tool schemas. Never count a table query as a prepared-page hit. The Google adapter cannot use this tool.

The main estimand is On vs Off within provider. Use the official [databench-eval 4.0.1 comparator](https://github.com/jorses/databench_eval/blob/main/src/databench_eval/eval.py) on strings, including its number truncation and list handling. Count passing answers out of 60 and all-five passes out of 12 for each arm. Report the tool calls, elapsed time, provider token totals, and the Standard-rate estimate for Astra only. Group both repetitions per table in intervals. This small convenience sample is insufficient for claims about spreadsheets generally.

Keep automatic field selection on a measured provider only with no fewer correct answers and lower elapsed time and token totals. For Astra also require no increase in estimated credits. Otherwise use ordinary previews for these queries on that adapter. Keep the optional query tool if used on Codex with at least as many correct answers and lower total time or tokens than Plain. Review any failures separately. Do not promote mock API outcomes as provider results.

## Reproduction

1. In a private directory outside the checkout, use Python with pandas 2.3.3, pyarrow 21.0.0, requests, databench-eval 4.0.1 and datasets 3.6.0. Run `python /path/to/scripts/expanded/tables.py` and verify hashes. The input files contain just questions and CSV text. Keep the data local.
2. Build the two revisions with `npm ci`, `npm run build` and `npm --prefix desktop ci`. Set `FS_TABLE_CONTROL` to the absolute folder of the compiled `4871a5a` control and `FORESHADOW_CODEX_PATH` to the official executable. For each provider (`codex` and `agy`) run `node /path/to/scripts/expanded/tables.cjs PROVIDER --plan`. Pass the printed IDs instead of `--plan`, first all IDs ending in -1 then those ending in -2. Grade each provider with `python /path/to/scripts/expanded/tables.py --grade PROVIDER`.
3. Count successful and failed table queries, raw read calls and usage reports separately. Provider usage reports do not disclose hidden inference counts. Keep all model output and provider logs outside source control.

固定使用 DataBench 六张完整原表，每张各抽取五种答案类型中的一题，按原顺序在同一会话中连续提问。模型之间不作横向排名。主对照具备同样的工具权限。另用旧版测量 Codex 增加按需查表后的实际效果。Google 只使用原生快照读取。每组成绩按官方比较器判定，计时包括本机筛选与补读。自动选列未能同时通过准确性、耗时、Token 及适用的额度条件时，回退到常规预览。该样本不代表完整官方排行。

## Second question set and decimal support

During the first Astra pass on the original set (U, revision `c33658f`), several queries on U034 were declined because columns contained numbers with more than six decimal places. Keep that experiment unchanged for both providers and retain all results. The revised reader uses scaled integers for plain decimals with up to 18 fractional places and sorts by exact ratios. It continues to reject ambiguous formats.

Before collecting answers with the new reader, freeze [set V](tables-next.json). Take the second-smallest hash instead of the first for each table and type. Check that none of the 30 questions occurred in U. The tables are the same, so this checks other questions on familiar sources. Do not infer the causal effect of a code change from differences across sets. Run Off and On with the new reader for both repetitions under the same schedule. The optional tool in Codex is present for both arms. No Plain run in V. Run the Python commands with `--additional` and insert `--additional` before the provider in the Node command.

Report the two sets separately. Apply the same four acceptance criteria for automatic field selection to V for the current reader. Treat a failure in U as evidence against enabling that earlier implementation. Retain the original Plain comparison to assess the optional tool separately.

第二组仍用原来的六张表，换成每种题型按哈希排序的第二题，共 30 道新题。首组部分查表因小数位过多被拒绝，原始结果全部保留。新版本按第二组的组内对照决定是否自动选列。两组题目不同，不能用组间分差推断精度修正的作用。
