# Measuring local read-ahead

The unit is a user-requested Python file view inside a fresh checkout of the relevant base commit. Extract successful `str_replace_editor view` calls from the public SWE-agent submissions for [Verified](https://github.com/SWE-bench/experiments/tree/main/evaluation/verified/20250522_sweagent_claude-4-sonnet-20250514) and [Lite](https://github.com/SWE-bench/experiments/tree/main/evaluation/lite/20250526_sweagent_claude-4-sonnet-20250514). Keep only regular sources available at the base revision. Ignore commands, changes to the tree, failed actions, directories and other tools. This is file access replay and cannot score autonomous issue resolution. The issue is available from the start only in the indicated conditions.

## Splits and revisions

* [SWE-bench Verified](https://huggingface.co/datasets/princeton-nlp/SWE-bench_Verified) contains 500 issues. The 63 older traces and the next 102 are the development pool for the later version. Select the first 12 remaining issues per repository, or all remaining if fewer, sorted by SHA-256 of `foreshadow:v12:` plus issue ID. This gives the 102. The other **335** use the policy frozen at `4094c10`. Use `9c238d2` for the earlier 102 traces. The baseline for both runs is `f426da5` (0.11). Later work never replaces the 335 measurements.
* [SWE-bench Lite](https://huggingface.co/datasets/SWE-bench/SWE-bench_Lite) contains 300 issues. Remove all 93 IDs also present in Verified. Keep all 207 other IDs, sorted, including those with zero usable views. Repositories overlap. The list of ID, repo and base commit, serialized as a Python list of dicts in that key order with keys `id`, `repo`, `base_commit` by `json.dumps` with default separators, has SHA-256 `3e6147ad00edf9fe2bf2966efa679707815d71e47dc54cbc76991b330f063bb5`.
* On Lite compare current cache only, the earlier task-aware policy at `6799afe`, the revised policy with no task hints and the revised policy with hints. Both task-aware conditions use the same initial issue. The revision probes existing canonical paths asynchronously, recognizes a relative installed-package frame and allows a **single explicit initial source** to use up to the existing 512 KiB unused-work limit. The 8 MiB lifetime cap stays in place. A second path guess after a first hit and short module imports proved too ambiguous on the development traces. Neither is enabled. No trajectory-specific paths, answers or future actions are given to the predictor.

## Denominators

A hit counts the first actual reuse of a speculative read. Report the number of immediate, second and later hits separately. Ordinary reuse of pages from a previous user request cannot count. A read-ahead that merely joins a foreground read cannot earn credit. Precision divides hits by admissions. Also report admissions, total views, direct executions and unused bytes. Any reuse counts for that file, so unused bytes do not measure unseen lines within a partially read file.

The untimed pass waits for each prefetch, measuring an opportunity ceiling. The timed run offers a 5 ms timer before each view (actual scheduling varies) and measures foreground handling including session creation and hint extraction. The timer and post-request verification are outside that measurement. Four orderings balance position and predecessor twice over eight passes. Check the same reply text and structured read results by digest across every condition. All tools run on a local disk with a warm OS cache. An earlier file hit may be too small to recover the cost of making the prediction.

## Ranking after a search · separate multilingual check

Use all 300 [SWE-bench Multilingual](https://www.swebench.com/multilingual.html) cases with the [published mini-SWE-agent trajectories](https://github.com/SWE-bench/experiments/blob/main/evaluation/multilingual/20260220_mini-v2.0.0_gpt-5-2-codex/metadata.yaml). Use the first byte of SHA-256 of `foreshadow-multi-dev/` followed by the instance ID. Bytes below 64 select 64 development trajectories. Freeze this protocol and code before downloading the remaining 236. Keep trajectories with no usable search.

- Use only single successful `grep` commands with line numbers, an unambiguous file on every result line and 1–16 visible lines. Require a complete response below the size cap. Reject a pipeline except a supported `head` whose limit was not reached. The parser conservatively skips other shell constructs. No recorded command is executed.
- The ranker receives only the search pattern, literal or regex status, and paths and line text in the recorded order. It sees no solution or later action. Test `SmartPredictor.search` in adaptive mode before and after adding Ruby and PHP sources, whole-stem symbol matches, more definition forms, and abstention on weak repetitive evidence. No Git, history, lists or task-path hints.
- Count a correct suggestion only if the **very next** decision is a recognized successful, nonempty single-file view of the exact same path. Recognize simple forms of `sed -n`, `cat`, `nl`, `head` and `tail` as defined in [searches.py](searches.py). Unrecognized commands, failures and further searches give no credit. Repeated matching text inside a file cannot earn extra credit.
- The primary count uses the highest-ranked path that has neither been viewed nor previously suggested by that policy in this trajectory. Also score the first candidate without this filter. Report correct, suggested, total searches and how often the next path was in the results to begin with. This isolates the decision **before** disk checks, size limits, timing, admission and feedback. It cannot establish a cache hit rate or elapsed time. The earlier file replays cover a different question.
- Keep the change if both correct counts increase and precision falls by at most two percentage points for fresh files and three points overall. Otherwise retain the comparison as a rejected candidate. Development gave 55/75 → 86/104 correct fresh suggestions in 395 searches. Weighting repeated calls by count reduced fresh precision and was removed.

### Reproduction

From a fresh directory outside the checkout, build the repository and a copy at `351a3c4d218aa9c9a00d47edef2e5ce34e7a1ec9` using Node 22. Pass the previous build's absolute `dist` directory as `BEFORE` and the current checkout as `ROOT`. Python 3.11+ uses only the standard library. Re-running the extraction resumes after a transport interruption. Compare the resulting counters and source digests with the published JSON. Development uses `dev` in both steps and no output argument.

```sh
python "$ROOT/scripts/verified/searches.py" held
node "$ROOT/scripts/verified/searches.cjs" --held "$BEFORE" ranks.json
node "$ROOT/scripts/verified/searches.cjs" --check
```

In the [236 evaluation trajectories](../../docs/search-ranks.json), 1,410 searches met the criteria. A recognized view followed 978. Of these, 933 targets appeared in the results, including 450 not previously viewed. Correct fresh suggestions rose from 187 of 259 to 263 of 332. That is 41.6% → 58.4% of the 450 opportunities, with 72.2% → 79.2% precision. The unfiltered comparison gave 496 of 787 → 628 of 965. These are recorded-path decisions before admission, with no timing claim.

## Explicit project references

The desktop app already sends a small summary for a single, explicitly named long source file when predictive context is enabled. A user asking to diagnose a bug can benefit from original lines around a stack frame or symbol. Keep the 2,200 UTF-16 unit budget, whole-file preview ceiling and the fallback summary. Do not change or expand a line range. The attachment policy remains separate. The local selector gives extra weight to quoted and code-like identifiers and the issue heading. Shorter windows leave room for multiple distant clues. It also ignores directory names in @ references. Structure-aware retrieval was motivated in part by [BLUiR](https://users.ece.utexas.edu/~perry/work/papers/1311-RS-ase.pdf). No learned ranker or additional model is involved.

Tune on the same 166 Verified source issues as the attachment selector. Freeze before inspecting location scores on the 207 disjoint Lite tasks. Use unchanged-path Python files that fit a 256 KiB preview and exceed 16,000 characters. Evaluate the earlier summary, the attachment method with a reduced budget, and the compact project selector. All include their ordinary fallbacks. The scorer gives location credit to exact spans only and includes the summary's fact labels in consumed units. Keep the change if complete and any-target retrieval both improve against the previous summary without increasing the cap. This tests a supplied target path, not file discovery or patch quality.

Save the three public Lite pages from `prepare.py` as `data0.json`, `data100.json`, `data200.json`. Run `node scripts/verified/references.cjs DATA_DIR SNAPSHOT_DIR` from a private output folder, using the script's full path. For the committed counts use `node scripts/verified/references.cjs --check`.

### Lite location check

Frozen at `b584557`. Of 207 tasks, 59 files already fit. The other 148 had 551 target lines. In [the saved counts](../../docs/source-references.json), the short selector increased complete coverage from 17 to 38 files. In 81 of 148 files the initial excerpt still contains no edited line. The normal reader remains available.

| Same 2,200-unit limit | All targets | Any target | Lines covered | Units sent before wrapping |
| --- | ---: | ---: | ---: | ---: |
| Prior symbol summary | 17 | 36 | 74 | 325,600 |
| Attachment selector | 32 | 57 | 150 | 322,614 |
| Compact project selector | 38 | 67 | 178 | 317,623 |

## Repeated literal searches on the multilingual source trees

The multilingual traces above also let us test whether an ephemeral filter for absent four-character sequences repays its cost on later searches. The filter only sees files read by an explicit search. Keep it in adaptive direct sessions only if the following replay has identical outputs on every pass, at least 10% less total measured time, a positive median saving across multi-search projects, and no more than one third extra time on first searches in aggregate. Also test local edits, replacements and query grouping separately.

1. Start with the 236 trajectories in `search-held`. Within each repository take the first trajectory with a printable ASCII literal in the recorded, parsed searches, ordered by SHA-256 of `fs-scan1/` plus instance ID. Preserve repeats and order. Keep single-search projects too. No regular expressions, recorded commands or project code are executed.
2. Run `python <repo>/scripts/verified/scans.py <new-short-path>` from the same private directory. Extract regular source files of at most 512 KiB at the corresponding base commit, keeping only the portable paths and source suffixes in the script. Discard archives over 80,000,000 bytes or projects over 16,384 files or 64 MiB of eligible source. This excludes three.js and Babel, leaving 223 queries across 38 base commits. Check each source tree digest and warm disk caches before measuring.
3. Build the package and run `node <repo>/scripts/verified/scans.cjs <path>` outside the checkout. Search the whole source snapshot with each recorded literal, default case-insensitivity and 100 matches. This standardizes the scope and options, so the recorded shell outputs are not the reference. Compare the same engine with and without the filter, retaining exact matches, totals and ordering. Use six pairs per project, alternating order each time and fresh state per arm. Time only the matcher and its I/O. Check output digests separately. Group the first query and the whole sequence by project. This measures local search work on a warm disk, separate from model speed, prefetch hits and solution quality.

### Result on the repeated-search workload

With [74d238d](https://github.com/xingchenyd/foreshadow/commit/74d238d) on Windows and Node 22.17, all 228 pairs had matching sequence digests across 2,676 search outputs. The six rotations gave 228 paired project sequences on 43,589 source files. The filter reduced cumulative matcher time from 142.772 s to 71.743 s (49.75%). First searches alone increased from 27.292 s to 35.319 s (29.41%). Median paired time fell on 29 of 38 projects, including 29 of the 32 with multiple searches. Filtering stayed within the thresholds, so adaptive sessions keep it. Single-search workloads can be slower. Neither literal rejection nor a matching digest is a prediction hit. The direct setting `--prefetch off` avoids the filter.

[Sums and per-project measurements](../../docs/search-scans.json) can be checked with `node scripts/verified/scans.cjs --check`. Dollar or quota savings cannot be inferred from local matcher time.

在 38 个 SWE-bench Multilingual 项目的源码快照上，固定搜索范围，顺序回放 223 条公开轨迹中的字面查询。每个项目交换顺序运行六对，比较精确结果摘要。首查合计变慢 29.41%，全序列合计缩短 49.75%。仅查询一次时可能得不偿失。过滤掉不包含查询词的未变文件，既不记成预读命中，也不折算成任务加速或模型费用。

### Reducing first-search work

The initial 29.41% overhead was high. Run the same protocol and the same 38 projects again after replacing a per-character callback with direct bit writes. A 64 KiB buffer per reader did not consistently improve the development timings and is omitted. Compare each build with its own unfiltered control, since runs across builds were separate.

The [second measurement](../../docs/search-scans-fast.json) had the same sequence digests. First searches took 27.657 s with the filter disabled and 33.071 s with it enabled (+19.58%). The complete sequences went from 144.622 s to 69.946 s (51.64% less). Median time fell in 30 of 32 multiple-search projects and in 30 of 38 overall. These repeat measurements do not add new independent projects.

保留首查开销后，我们又在同一批项目上做了一轮对照。减少逐字符调用后，第二轮首查额外耗时 19.58%，整组查询累计耗时减少 51.64%。两轮分开运行，不从跨轮的绝对时间差推断提速。
