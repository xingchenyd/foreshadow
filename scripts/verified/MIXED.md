# Reusing one known source across tool types

A local file tool can do work twice when an agent searches inside a file it just read, or opens a file it just searched. Test two changes together. A direct literal search can use a current foreground line index. Adaptive mode can also keep one matched file the model explicitly searched in. It can reuse those bytes on a subsequent view. Neither path reads any other file to obtain that index.

## What qualifies

* Each request still resolves its workspace path. A file has to be regular, unchanged by device, file ID, byte length, modification and change times, single-linked and outside the one-second write guard. A search must explicitly name one file. No recursive result is memoized. Indexes are limited to 512 KiB and 16,384 lines. The search still runs its matcher, caps and context extraction. An unclaimed speculative read never counts as a foreground source.
* For search → view retention, require an eligible source, actual match, complete round-trip UTF-8 text and a second stat on the same open file. Keep one unclaimed source within the eight-entry expansion budget. Validate again at the time of the request. A first matching view increments `reusedFileViews` once, separately from `predictionHits`. Reusing a search input counts a pass, never a saved model call. Every fresh direct client starts empty.

## Predeclared comparison

Use the two public mini-SWE-agent v2.0.0 **Bash Only** submissions to [SWE-bench Verified](https://www.swebench.com/), [GPT-5.2 Codex](https://github.com/SWE-bench/experiments/blob/main/evaluation/verified/20260219_mini-v2.0.0_gpt-5-2-codex/metadata.yaml) and [Gemini 3 Pro High](https://github.com/SWE-bench/experiments/blob/main/evaluation/verified/20260226_mini-v2.0.0_gemini-3-pro-high/metadata.yaml). Develop with the earlier 165 issues in the first submission. Freeze both implementations and checks before extracting these two sets of 335 trajectories. The 335 issue IDs and their base revisions are the same as in the [earlier SWE-agent study](READS.md). This checks different agents on familiar projects. No unseen-repository or autonomous repair claim.

In every trace keep successful, nonempty single-command actions on Python sources available at the pinned base revision. Map recognized `cat`, `nl`, `head` and `sed` windows to `read_file`, and simple single-file literal grep to `grep_search`. Ignore shell formatting, numbering, optional output pipes to head and unrecognized actions. A snapshot never changes. No shell command, dependency, model, patch or reference solution is run. The replay checks returned tool results against the previous engine on the same snapshot. It does not assert equality with the output of the original shell. Include IDs with zero recognized actions. Keep both submissions separate.

Start a direct client per issue and arm. Measure client creation, adaptive issue hint parsing when applicable and wall time awaiting foreground calls, on a warm local disk. Before each call request a 5 ms timer to give concurrent prefetch a chance. Exclude timers, digest checks, disk preparation and shutdown. Use cache-only and adaptive at revision `a02f294` and the same two modes with cross-tool reuse. Repeat eight times. Rotate four balanced orderings by issue index and pass. Retry a whole recording only for a technical failure. Store no file content, question, agent reply or commands in the published count records.

Keep the cache path if the reply text plus structured file and search results have identical SHA-256 digests throughout, total foreground time is lower in **both submissions** for cache-only, and the median across passes improves on more than half the issues with both kinds of request in each submission. Require those same conditions for adaptive vs previous adaptive, plus at least 60% of retained sources used for an explicit view, and reduced total file-view time or fewer admitted prefetch bytes per submission. Report the first access, all passes, any negative comparisons and the separate adaptive vs cache-only gap. Never combine these retention counts with disk read-ahead precision. These timings can vary by operating system and cache warmth.

### Schema correction

The first Gemini extraction produced zero recognized steps on all 335 traces. That recording is invalid. The two submissions label a tool response differently. Normalize Gemini's adjacent `tool_call_id` and `content` fields to the `call_id` and `output` used by the GPT extractor. Keep the same action filters, IDs, frozen builds and thresholds. Verify the same source hashes and repeat the entire Gemini recording. A publication check rejects an empty mixed workload.

## Reproduction

Use Node 22 or later, Python 3.11+ and a new output directory outside the working tree. Build both revisions with `npm ci` and `npm run build`. Set `ROOT` to the absolute path of this checkout and `BEFORE` to the earlier build's absolute `dist` directory. Public files are fetched from Hugging Face, GitHub and the SWE-bench submission archive.

```sh
python -B "$ROOT/scripts/verified/prepare.py" --remaining snapshots
python -B "$ROOT/scripts/verified/mini.py" snapshots gpt held
python -B "$ROOT/scripts/verified/mini.py" snapshots gemini held
node "$ROOT/scripts/verified/mini.cjs" "$BEFORE" snapshots gpt mini-gpt.json
node "$ROOT/scripts/verified/mini.cjs" "$BEFORE" snapshots gemini mini-gemini.json
node "$ROOT/scripts/verified/mini.cjs" --check
```

The last command validates counters in the published files. Append the new output directory to that command to compare the replayed input and output digests per ID with both files.

## Results on the 335 remaining issue IDs

Both routes met the retention criteria in both submissions. All four modes delivered identical checked outputs on the same trace. Time is cumulative foreground seconds over eight rotations. The first-call column reports the change in time relative to the earlier implementation of **that same mode**. A positive change is slower.

| Public trace | Mode | Earlier → current seconds | Reduction | First call | Faster median, mixed IDs |
| --- | --- | ---: | ---: | ---: | ---: |
| [GPT](../../docs/mini-gpt.json), 3,275 actions including 782 searches | Cache | 33.7453 → 30.8412 | 8.61% | +0.57% | 194/223 |
| GPT | Adaptive | 34.0694 → 30.3730 | 10.85% | +0.64% | 212/223 |
| [Gemini](../../docs/mini-gemini.json), 3,863 actions including 1,234 searches | Cache | 71.5189 → 64.5780 | 9.71% | −1.40% | 225/268 |
| Gemini | Adaptive | 71.5301 → 64.0935 | 10.40% | +2.41% | 239/268 |

The improvement over the **new cache** is much smaller. Adaptive saved 1.52% on the GPT traces and 0.75% on Gemini. The largest gains came from reuse during search. In adaptive mode, total search time fell by 27.51% and 18.87% respectively. Total file-view time fell by 1.10% and 1.90%. First accesses can cost more.

Across the eight rotations, 1,512 of 1,608 retained GPT sources and 2,256 of 3,312 Gemini sources were subsequently opened. Admitted prefetch bytes fell from 57,013,149 to 47,667,443 on GPT and 64,094,346 to 47,327,882 on Gemini. As reuse took over, fewer predictions resulted in a read-ahead hit. The earlier GPT path had 1,204 hits in 2,166 attempts and the new one had 638 in 1,556. On Gemini those counts were 1,274/2,553 and 630/1,580. We keep reuse because less work reached the foreground even with that lower precision. The trace names identify the public submissions. No model was queried during replay and these timings cannot measure end-to-end agent speed or model costs.
