# Long conversations as source material

A question about a meeting may require the speaker, surrounding replies and a decision several minutes later. Test an extractive selector that keeps utterances intact and ranks separated matches before filling the space with neighboring discussion. It uses the existing task-local term positions and does not train a model or ask a second one. Files with too few speakers, labels, changes of speaker, or character budget keep the same path.

## Predeclared retrieval check

Use the [QMSum](https://aclanthology.org/2021.naacl-main.472/) data from [Yale-LILY](https://github.com/Yale-LILY/QMSum/tree/83d7768c1f2b4dfeb091385d3dc7e239b8e5bb7e/data/ALL/jsonl). Development uses train only. On validation, concatenate the original turns as `speaker: content` with LF separators. Keep all transcripts over 27,000 and no more than 400,000 UTF-16 units, and all their specific queries. General queries have no span labels. Selection sees only the transcript and that query. The scorer takes inclusive utterance indices and merges overlapping reference intervals before counting character overlap.

Compare the existing extractive selector at `ce1b22f` with the candidate in [transcript.cjs](transcript.cjs). Failure to activate keeps the existing result. Count precision, recall and harmonic mean for each query before averaging. A region is touched if at least one character is selected. Count queries touching all regions separately. Verify that both selections are exact substrings with non-overlapping offsets, that the joined passages fit, and that the candidate with and without a prebuilt index agrees. All counts reflect this local retrieval task. The official benchmark scores generated summaries, a different outcome.

At **both** 3,200 and 5,880 units require higher mean precision and recall, at least a one-point gain in mean F1, no more than a two-point drop in touching all regions and at most two percent more selected text. Otherwise keep the ordinary selector. Run `node /path/to/scripts/expanded/meetings.cjs --train` and then `--val meetings.json` in a private directory with the two published JSONL files. The script verifies their hashes. The published file contains only indices and measurements. Recount with `node scripts/expanded/meetings.cjs --check`.

The validation split yielded 30 eligible meetings and 211 specific queries. At 3,200 characters, overlap F1 rose from 22.84 to 25.99 and all-region touches from 141 to 148. At 5,880 they rose from 23.95 to 26.91 and from 168 to 173. Both gates passed. The [counts](../../docs/meetings.json) include two cases where ordinary selection remained active.

## Live repeated questions

Does the retrieval gain survive real model inference? Use [LongBench v1](https://aclanthology.org/2024.acl-long.172/) QMSum. The answer metric is the [upstream ROUGE-L implementation](https://github.com/THUDM/LongBench/blob/main/LongBench/metrics.py), multiplied by 100. It measures textual overlap and cannot establish factual equivalence. The source is the same collection as the local check. The two scores are not interchangeable.

Group the 200 English prompts by identical transcript. Take all 14 transcripts of at least 60,000 UTF-16 units that fit the desktop limit, using the first four queries per transcript in dataset order. Use the same pinned transcript on each turn and preserve public questions. No labels or subsequent questions enter an earlier request. Start each condition in a separate client and conversation. Start timing at submission. Keep startup of a new model thread and tools within timing, initial client connection and scorer outside. The user asks for one or more sentences. This repeated-question attachment workflow differs from leaderboard inference.

Use official Codex, GPT-6.3-Astra xhigh, Standard rate. This follow-up tests a change restricted to the low cached-input rate on that client. The unchanged Google path is outside this comparison. Rotate three conditions by meeting and reverse the order on the second repetition. Keep all results and use the reporting and interruption rules in [PROTOCOL.md](PROTOCOL.md).

* Off and Rank use `ce1b22f`. Off supplies the ordinary preview. Rank selects passages with predictive context enabled.
* On uses the same client with the transcript candidate and predictive context. Reuse matching speech from the prior two successful turns for the same live, pinned source only. A prior extra read clears that opportunity. Report reused characters separately from file or page hits.

The decision concerns On versus Rank. Require no lower aggregate ROUGE-L, reductions in at least two of elapsed time, reported total tokens and estimated Standard credits, and at most five percent more in any one of those three. Also show Off and all paired uncertainty intervals by meeting. If the candidate misses the gate, leave the existing behavior on the client. No retries for low scores.

Use the data zip, metrics module and Python environment in [CHINESE.md](CHINESE.md), including `rouge==1.0.1`. In a new private directory run `python /path/to/scripts/expanded/speech.py`, then `node /path/to/scripts/expanded/speech.cjs --plan`. Build both revisions and point `FS_SPEECH_CONTROL` at the absolute compiled control checkout. Use [6dbef9b](https://github.com/xingchenyd/foreshadow/commit/6dbef9b) for the candidate and the runner. Pass `codex` and the printed IDs for the first repetition, then the second, in blocks of up to four meetings. Run `speech.py --grade codex` after both repetitions.

## Live decision

**Keep the original passage selector.** Across 28 pairs (112 replies per arm), the [speaker-aware path](transcript.cjs) used 7.16% fewer reported tokens and 1.15% fewer estimated Standard credits than Rank. It was faster in 18 pairs, but total time rose from 1,667.27 to 1,736.13 seconds. Mean ROUGE-L fell from 22.735 to 22.404, a change of −0.331 points with a paired 95% interval of [−0.752, +0.070]. A total of 13 candidate turns reused 25,040 characters. These are prior passages, not predictive file hits. The offline gain did not meet the live quality rule. The detector remains here for reproducibility and is excluded from the app. See the [three-way comparison](../../docs/EXPANDED.md).
