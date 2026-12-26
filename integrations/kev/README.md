# Local progress classifier experiment

This is an optional Node evaluation. The desktop package contains no ONNX weights, HTTP service or runtime dependency on this experiment. It has no authority to call tools, retry a request or approve changes.

Use Node 22 on a host supported by ONNX Runtime. Run in this directory with about 1 GiB free.

```sh
npm ci --ignore-scripts
node model.mjs download
node compare.mjs
```

The download command pins [Kev 0.6B ONNX](https://huggingface.co/onnx-community/kev-0.6b-ONNX/tree/5a827091b3d58fe4fdfc02a5a5b2ce364047d678) to one revision and verifies SHA-256 for every required file. The single inference check is `node model.mjs`. Inference loads the checked local files with remote models disabled. For a separate data volume, pass a model directory to the download command and use `node compare.mjs ../../scripts/bench/observer.cjs /path/to/models`.

[open-jev](https://www.npmjs.com/package/open-jev/v/0.1.2) runs Kev Q4 on CPU. It is an independent implementation. This test does not call TypeSafe Jev or run Mu. The output `observer.json` contains outcomes and timing for 24 synthetic prefixes. The hybrid keeps definite rule alerts, consulting Kev only on uncertain prefixes at probability 0.8 or greater. Kev alone uses 0.5. The evaluator runs Kev on all rows to measure both conditions. Some identical event sequences have different intent labels, so perfect classification is impossible with this evidence alone. This is a diagnostic fixture, not a model ranking.

## R2 comparisons

[Study notes (Chinese)](../../docs/KEV_R2.zh-CN.md) and [numeric receipts](../../docs/agent-v2/kev-r2.json).
The offline checks below run with Node 22, with no model dependencies or network.

```sh
node --test score.test.mjs
```

The R2 benchmark reuses 24 fictional R1 states and creates 128 bilingual examples across 16 scenarios. Each scenario has eight variants, some indistinguishable without results and user intent. Six scenarios calibrate a sampling veto and the other ten test it. All 200 distinct inputs are evaluated for both providers. The fixture hash is locked, each input has an ordered receipt, and every prediction can be rescored. The dataset is synthetic, with deliberate near-duplicates. Its accuracy cannot predict real-world task completion.

To repeat the full study from this directory, use the offline setup above to prepare the pinned model. Retrieve the [fixed upstream CSV](https://raw.githubusercontent.com/qybaihe/mu/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/docs/benchmarks/terminal-bench-2.1.csv) without newline conversion as `terminal-bench-2.1.csv` in a scratch directory. Pass its path below. The summary checks the raw digest before counting. An invocation of `node mu-summary.mjs` with no path fetches that same public CSV into memory.

```sh
node mu-summary.mjs /path/to/terminal-bench-2.1.csv
node collect.mjs --kev-offline kev.jsonl models
node collect.mjs --kev-offline-stress kev-stress.jsonl models
```

**Optional remote test.** Each command with the free-provider flag sends only the fixed synthetic fixture to [OpenCode's hosted System One endpoint](https://opencode.ai/docs/console/models#jev) with the model ID `jev-1.13-free`. It does not send keys, workspace contents or user data. The main run makes at most 200 requests, and the extra stress test makes 24 more. Each is sequential with a one-second gap. Free access may expire. It stops on service errors, unexpected billing metadata or incomplete answers. There is no automatic switch to a paid model. Rerunning with the same file resumes a complete prefix. Use a new file to start fresh. A fresh run can differ from the recorded run.

```sh
node collect.mjs --jev-free-synthetic-only jev.jsonl
node collect.mjs --jev-free-synthetic-only-stress jev-stress.jsonl
node report-r2.mjs /path/to/terminal-bench-2.1.csv kev.jsonl jev.jsonl kev-stress.jsonl jev-stress.jsonl > report-local.json
```

The desktop app never imports this tool or calls that endpoint. To audit results without a model call, read `arms[].measurements` in the checked-in report. Entries are ordered as `requests()` in `decisions.mjs` and contain probabilities and elapsed milliseconds, followed by hosted input and output token counts when available. Both providers use the same question text. Only the R1 states carry a single question. Every other input carries three. The separate post-hoc stress run follows the order of `extra()` in `stress.mjs`, and uses the frozen primary-study cutoffs even on a new run. Latency excludes model setup and the gap between requests. Costs in `cost1`, `cost4` and `cost10` weight an unnecessary alert at one, four and ten missed alerts respectively. They are independent of API pricing.
