# Agent 2.0 evaluation

For the 2.0.1 cross-project, live transfer, correction and packing studies use the [R2 instructions](R2.md). For the historical measurements below, use [the original checkout](https://github.com/xingchenyd/foreshadow/tree/811a3ec2e2b200eeff9a01d7732213a92937d9c5).

The desktop default requires no benchmark, Docker service or local model. All paid paths are separate opt-in commands. Use a new private results directory for each study. Raw model output is written there and must stay out of Git.

## Recount without model calls

From the repository root on Node 22, run the following after the usual build.

```sh
node scripts/bench/report.cjs --check
node --test desktop/test/execution.test.cjs scripts/bench/report.test.cjs
node scripts/bench/replay.cjs
```

The [local Kev comparison](../../integrations/kev/README.md) is optional. It requires a separate model download if the verified model is absent.

## Frozen public inputs

Use a clean full checkout of [Harness-Bench at b8d8963](https://github.com/Qihoo360/harness-bench/tree/b8d89634c6f445fcc68ceb6744a59bef6cdf4863). The prepare and grade commands require Python 3.11+ and PyYAML. Only public task descriptions, required output names and text workspace files enter the input. The model works in a separate, temporary directory. All model responses are data. The grader creates only allowlisted files in another disposable directory. It never executes model output.

```sh
git clone https://github.com/Qihoo360/harness-bench.git /path/to/bench
git -C /path/to/bench checkout --detach b8d89634c6f445fcc68ceb6744a59bef6cdf4863
python -B scripts/bench/public.py prepare /path/to/bench /path/to/private-results
```

For the old arm, check out tag [agent-v0.12.2](https://github.com/xingchenyd/foreshadow/tree/agent-v0.12.2) in a separate directory. Build both versions with `npm ci`, `npm run build` and `npm --prefix desktop ci --ignore-scripts`. Use absolute paths. Set `FORESHADOW_LEGACY` to that old checkout and `FORESHADOW_CODEX_PATH` to the official Codex executable. Both Codex and the Antigravity CLI need working logins. No user project is supplied to these clients.

## Explicit live study

These commands spend real provider quota. Run them from the private results directory. Replace PROVIDER with codex and then agy. Set REPO to an absolute path to the 2.0 checkout in the following commands. Preserve the order within each provider for the primary comparisons. The clients can run concurrently. An error does not trigger an automatic retry. Confirm that the failed session has ended before explicitly trying that task again. Keep its incident record. Complete entries are skipped on restart.

```sh
node REPO/scripts/bench/live.cjs --live PROVIDER legacy 011,016,024
node REPO/scripts/bench/live.cjs --live PROVIDER v2 015,018,028,011,016,024
node REPO/scripts/bench/live.cjs --live PROVIDER legacy 015,018,028
node REPO/scripts/bench/tools.cjs --live PROVIDER
node REPO/scripts/bench/adapt.cjs --live PROVIDER
node REPO/scripts/bench/forks.cjs --live PROVIDER
node REPO/scripts/bench/lite.cjs --live PROVIDER
```

The Lite runs are a separate post-hoc check of tasks 015 and 018. Both models repeat the same subset. They are excluded from the six-task comparison and included in total metering. The two primary arms use the same raw-section output protocol. The new arm includes task-specific guidance and optional single correction on structural failure. Fresh sessions have no ratings in the public six-task comparison. Dispatch training uses a separate throwaway profile with a pass-through test vault, isolated from desktop preferences. It uses four training conversations and two additional inputs, each run with and without the learned choice. The held-out profile is copied before each new task. The tool cases require an actual successful read and an independently checked result. The recovery study restarts from a supplied synthetic incomplete response, with two calibration cases, three held-out failures and a valid control. No repair calls are made for the valid control.

## Independent grading and export

```sh
python -B scripts/bench/public.py grade /path/to/bench /path/to/private-results
python -B scripts/bench/public.py grade /path/to/bench /path/to/private-results/lite
node scripts/bench/report.cjs --import /path/to/private-results
node scripts/bench/report.cjs --check
npm --prefix desktop run test:site
node scripts/bench/standalone.cjs /path/to/overview.html
```

Review the allowed fields and public diff before sharing. The Python wrapper runs the upstream case definitions, mutation comparison and case-owned structural contract locally. Inputs are presented inline, outputs are extracted from chat and the full official environment is not used. In this evaluation, the grading code and pinned public data live outside the client workspace. Results cannot be submitted as official scores. Per-turn time is monotonic, from workspace submission to completion, including session start and any repair, excluding client discovery, idle time and scoring. Native providers report token totals under different conventions. Compare a provider with itself.

## Offline candidate review

`node scripts/bench/candidates.cjs reviewed-rows.json` evaluates a local JSON array. Each row has an opaque project id, instance id, split (train, validation, test), arm (none, repair, learned), observed failure category, Boolean pass and positive measured ms and tokens for the complete trajectory. See `replay.cjs` for a deterministic simulation. Every task must have all three outcomes. Candidates are fixed interventions, ranked in order of increasing complexity. Project ids may occur in only one split. Include successful controls and genuine failures in each. A newly broken success, an unmeasured arm or excessive cost prevents promotion. The test partition can withdraw a recommendation. Nothing rewrites code or enables production settings. Simulation ticks and character estimates must be kept separate from measured client costs.
