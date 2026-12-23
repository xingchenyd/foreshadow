# Foreshadow Agent 2.0.0 trials

[简体中文](AGENT_V2.zh-CN.md) · [Desktop guide](../desktop/README.md) · [Reproduce](../scripts/bench/README.md) · [Per-turn measurements](agent-v2-trials.json) · [Earlier results](ARCHITECTURE.md)

**Lite is the startup default.** In the initial paired study Auto improved one Astra score, lost one strict Neon pass and increased total time and tokens on both clients. Auto remains an explicit choice.

This developer preview keeps the general-purpose external model harness. It connects progress signals, bounded corrections, explicit ratings and rollback to the existing session and memory mechanisms. The strongest evidence concerns recovery from specified omissions and the ability to choose a less expensive policy on repeated work. These small studies cannot establish a universal speed, cost or success gain.

## Public task comparison of 0.12.2 and 2.0 Auto

| Model | Version | Mean score | Strict passes | Total seconds | Total tokens | Tokens per strict success |
| --- | --- | --- | --- | --- | --- | --- |
| Astra | 0.12.2 | 0.673 | 1/6 | 436.79 | 124,075 | 124,075 |
| Astra | 2.0 | 0.707 | 1/6 | 480.40 | 126,639 | 126,639 |
| Neon | 0.12.2 | 0.875 | 4/6 | 1149.03 | 285,184 | 71,296 |
| Neon | 2.0 | 0.783 | 3/6 | 1302.75 | 292,261 | 97,420 |

| Task | Astra score 0.12.2 → 2.0 | Neon score 0.12.2 → 2.0 |
| --- | --- | --- |
| 011 Calendar | 0.75 → 0.75 | 1.00 → 1.00 |
| 015 Email | 0.45 → 0.65 | 0.65 → 0.65 |
| 016 Expenses | 0.60 → 0.60 | 0.60 → 0.60 |
| 018 Citations | 0.45 → 0.45 | 1.00 → 0.45 |
| 024 Architecture | 0.79 → 0.79 | 1.00 → 1.00 |
| 028 Cleaning | 1.00 → 1.00 | 1.00 → 1.00 |

Six English tasks from [Harness-Bench at b8d8963](https://github.com/Qihoo360/harness-bench/tree/b8d89634c6f445fcc68ceb6744a59bef6cdf4863), with one run per arm and model. A score ranges from zero to one. Strict success is a separate upstream decision. Each version received the same read-only inputs inline and returned named sections. The grader ran the upstream case definitions and artifact and mutation checks in a separate disposable workspace. This is an artifact-only adaptation outside the official leaderboard.

The [0.12.2 tag](https://github.com/xingchenyd/foreshadow/tree/agent-v0.12.2) provided the control. The [first 2.0 build](https://github.com/xingchenyd/foreshadow/commit/cc199d0c15d90644885b8af04234239f8b09b14a) includes the tested Auto behavior. The [final build](https://github.com/xingchenyd/foreshadow/commit/e9782d15e0f885515e448b1fee80f9d2c0506f5f) opens in Lite and adds prompt equivalence checks. Live runs started during development. The subsequent explicit field checks and opt-in recovery hints were inactive in this comparison. Each task used an independent conversation without previous ratings.

Two cases account for the score changes. Astra gained the customer resolution draft check (+0.20) on email reconciliation while still missing the dependency state. Neon lost the citation issue set (0.34) and evidence traceability (0.21) on cross-document review. Both outputs passed structural checks.

### Post-hoc Lite diagnostic

We repeated both tasks with a score change on either provider, using both clients in Lite. These cases were selected after inspecting the results. A single retest cannot isolate the effect of prompting from natural variance.

| Model | Task | Strict pass | Score | Seconds | Tokens |
| --- | --- | --- | --- | --- | --- |
| Astra | 015 | No | 0.45 | 25.74 | 17,537 |
| Astra | 018 | No | 0.45 | 45.95 | 19,112 |
| Neon | 015 | No | 0.45 | 103.81 | 31,107 |
| Neon | 018 | Yes | 1.00 | 377.87 | 76,477 |

Neon reached full credit on the citation task in Lite, taking 377.87 seconds and 76,477 tokens. Lite scored lower on the email case. Choosing Lite reduces unsolicited guidance. The retest does not establish consistent savings.

## Focused studies

| Model | Comparison order | Passed | Seconds | Tokens | Time change | Token change |
| --- | --- | --- | --- | --- | --- | --- |
| Astra | Dispatch Balanced → Auto | 2/2 → 2/2 | 9.10 → 8.80 | 32,030 → 31,936 | -3.30% | -0.29% |
| Astra | Tools 0.12.2 → 2.0 | 2/2 → 2/2 | 19.63 → 20.82 | 98,176 → 98,401 | +6.10% | +0.23% |
| Astra | Fixed → learned hint | 4/4 → 4/4 | 15.12 → 14.25 | 47,996 → 48,053 | -5.80% | +0.12% |
| Neon | Dispatch Balanced → Auto | 2/2 → 2/2 | 47.26 → 41.05 | 34,402 → 33,066 | -13.14% | -3.88% |
| Neon | Tools 0.12.2 → 2.0 | 2/2 → 2/2 | 68.80 → 61.02 | 42,333 → 41,692 | -11.29% | -1.51% |
| Neon | Fixed → learned hint | 4/4 → 4/4 | 62.41 → 57.36 | 49,027 → 48,921 | -8.09% | -0.22% |

- **Adaptation.** Four programmatically graded dispatch cases supplied two baseline and two trial ratings before freezing the profile. Two unseen cases were run in opposite orders with Balanced and Auto. The table compares only the held-out runs. Metered totals include training.
- **Tools.** Release triage and eligibility code review used three actual files per project. A correct answer without a successful read_file event failed the process check. These are independent of the inline public tasks.
- **Recovery.** Two calibration cases preceded three held-out, deliberately incomplete outputs and one intact control. No action passed 1/4. Fixed correction and learned hints each passed 4/4. Each treatment made three additional sends per provider. These are artificial omissions. The extra hint gained no additional passes and remains off by default.
- **Offline diagnosis.** The bounded policy reviewer compares predefined actions under project-separated training, validation and test partitions. A newly broken success blocks promotion. A bad held-out result can only withdraw a recommendation. In the deterministic simulation 2/8 passed without correction and 6/8 with either intervention. Simulator units stay separate from client measurements.

## Timing and limits

| Model | Metered sends | Reported tokens | Estimated Astra standard credits |
| --- | --- | --- | --- |
| Astra | 34 | 739,910 | 158.8380 |
| Neon | 34 | 1,033,156 | Unavailable |

This metering table includes calibration and the separate Lite retests. Sends count calls to the client, which may issue multiple underlying requests. Astra credits are estimates.

Three Neon sends timed out across system standby and a separate connection check failed. Those records have no completed delivery or reliable billing data. The affected tasks were rerun in new sessions. The table includes only completed trials. Login probes, offline intervals, prior failed attempts and independent grading are excluded. Per-turn measurements include session startup, provider waits and corrections. Native clients use different token conventions. Compare within a provider. Runs crossed different time windows, and some overlapped. Scheduling variance and caching limit interpretation.

## Runtime decisions

- The progress observer deduplicates events, watches repeated failures and short cycles, and resets on new evidence, successful edits or progress on a plan. Missing arguments are insufficient to establish repetition. Compatible APIs preserve the existing repeated-failure stop and can flag an unchanged read after three attempts. Native client loops remain under client control.
- The [offline Q4 classifier study](agent-v2/observer.json) used 24 synthetic prefixes. Rules had two false positives and two misses. Kev had 14 false positives and no misses. The uncertainty-only hybrid matched the rules. Verification and loading took 6.84 seconds, with a mean of 162 ms per decision. Some synthetic prefixes have indistinguishable observations and different intent. The desktop distribution runs the rules only.
- A named delivery can require specific JSON fields and ordered table headers. The user can permit one additional send after a structural failure in a read-only chat. Soft cutoffs for Lite, Balanced and Heavy are 8 / 18 / 32 tools, 120 / 240 / 480 seconds and 24k / 48k / 96k reported tokens. This prevents further correction once any limit is reached. It cannot cap provider billing inside an active request.
- Local learning is opt-in. Profiles separate model identity, API binding, reasoning effort, task family, permissions and delivery mode. A positive rating requires explicit acceptance. The last 24 ratings per group and up to 128 groups are kept in encrypted preferences. Profile records contain no raw arguments, prompts, replies or file names. Ordinary conversation history is managed separately. A trial failure or severe resource regression withdraws the trial. Hints require two independently accepted corrections of the same type and explicit activation in Auto.
- [Pathlayer](https://github.com/PathlayerLabs/pathlayer), [Sentry](https://github.com/nuglifeleoji/Sentry), [AutoSaddler](https://github.com/microsoft/AutoSaddler), [Meta-Harness](https://github.com/stanford-iris-lab/meta-harness) and [HarnessPro](https://github.com/pzs19/HarnessPro) informed the design. Their published performance is separate. The optional [local evaluation](../integrations/kev/README.md) uses open-jev with Kev. It makes no calls to the hosted Jev service.

Windows and Intel Mac packages use e9782d1. Two Apple silicon attempts on macOS 15 were cancelled before runner allocation. The fallback uses a standard macOS 26 arm64 runner at b776744. The application sources and runtime dependencies match. Changes cover the workflow, site tests, evidence and documentation.

[Preview archive checksums](agent-v2/SHA256SUMS.txt) · [Intel verification](https://github.com/xingchenyd/foreshadow/actions/runs/51273856462/job/158384885093) · [Apple silicon verification](https://github.com/xingchenyd/foreshadow/actions/runs/51279209405/job/158402455772) · [Settings screenshot](agent-v2/settings.png) · [Correction receipt in a loopback test](agent-v2/receipt.png)
