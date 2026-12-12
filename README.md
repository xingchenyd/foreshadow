[English](README.md) · [简体中文](README.zh-CN.md) · [Website](https://xingchenyd.github.io/foreshadow/?lang=en) · [Desktop manual](desktop/README.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow

**Read the next file while your coding agent thinks.**

Suppose an agent opens `cart.ts`, which imports `price.ts`. Foreshadow starts reading the price file locally. When the agent asks for it, Foreshadow checks freshness and returns the requested lines. A miss takes the ordinary read path. Prediction needs no extra model call. Unrequested file contents stay local.

**[Download Agent 0.4.1 for Windows x64](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Agent-0.4.1-win32-x64.zip)** · [SHA-256](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Agent-0.4.1-win32-x64.zip.sha256) · [Standalone MCP v1.4.0](https://github.com/xingchenyd/foreshadow/releases/tag/v1.4.0)

[![Foreshadow Agent 0.4.1 welcome screen, task shortcuts and composer](site/screenshots/welcome-en.png)](site/screenshots/welcome-en.png)

Agent 0.4.1 in use. Choose Explore project, Trace calls or Review changes to fill the composer. Edit the draft before sending, or run Local demo from the top bar to try prefetching without a model.

[Desktop walkthrough](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Agent-0.4.1.mp4) · [Website walkthrough](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Web-0.4.1.mp4) · [Prefetch lab](https://xingchenyd.github.io/foreshadow/lab.html?lang=en)

## Choose how to use it

| Use case | Start here | What it can do |
| --- | --- | --- |
| Try a cache hit offline | Desktop → Local demo | Uses two temporary files, waits for prefetch and makes no model call. |
| Work in the standalone app | Desktop → Choose project → Codex | Read or opt into workspace writes. Inspect changes and keep encrypted checkpoints. |
| Use a model API | Desktop → Connection settings | Read-only tools, adjustable budgets, OpenAI-compatible, Anthropic and Gemini protocols. |
| Keep your existing agent | Local stdio MCP server | Serves only its three read-only tools. Native file operations, shell commands and network traffic stay with the host. |

## Install the desktop app and reproduce the cart example

1. Download the ZIP and checksum. Run the PowerShell commands below in the download folder. Compare the digest before extracting the unsigned preview.

```powershell
Get-FileHash -Algorithm SHA256 .\Foreshadow-Agent-0.4.1-win32-x64.zip
Get-Content .\Foreshadow-Agent-0.4.1-win32-x64.zip.sha256
Expand-Archive .\Foreshadow-Agent-0.4.1-win32-x64.zip -DestinationPath .\Foreshadow
& ".\Foreshadow\Foreshadow Agent-win32-x64\Foreshadow Agent.exe"
```

2. Use the lower-left language switch. Run the local demo from the top bar. The ZIP includes the runtime. The demo needs no login.
3. For the live task, copy [the cart fixture](examples/northwind-cart) to a separate folder and open it in the app. Sign in with your installed Codex CLI, select Smart and workspace write access, and send the following prompt. This uses your account allowance.

> Use foreshadow read_file to read src/cart.ts and then src/price.ts in separate calls. Write the total as a number alone in a new total.txt file. Explain the calculation in one sentence.

4. Review the new file containing `126`. Save a checkpoint, restart, open the checkpoint in the same project and confirm undo. The new file should disappear. A subsequent external edit blocks undo.
5. Check the turn statistics. Local read hits and cached model input are counted separately. A model may use native tools or issue the second call before prefetch finishes.

[![Foreshadow Agent showing the file tree, a live two-read Codex task and the source of cart.ts](site/screenshots/workbench.png)](site/screenshots/workbench.png)

*Live Codex capture from 0.3 · A read of cart.ts primes price.ts. The second read hits the cache. The agent then writes 42 × 3 to total.txt.*

| [File review](site/screenshots/review.png) | [Turn usage](site/screenshots/metrics.png) |
| --- | --- |
| ![Actual diff of total.txt](site/screenshots/review.png) | ![Live task usage](site/screenshots/metrics.png) |

[Local demo in 0.4.1](site/screenshots/studio-en.png) · [Local Git controls](site/screenshots/branches-en.png) · [Website capture](site/screenshots/website.png) · [Full setup, controls and troubleshooting](desktop/README.md)

## Install the standalone MCP server

Use Git and Node.js 22 or newer. Build from the tagged source.

```sh
git clone --branch v1.4.0 https://github.com/xingchenyd/foreshadow.git
cd foreshadow
npm ci
npm run build
node dist/cli.js --help
```

Add this server in the host’s MCP settings. Substitute both absolute paths. Windows JSON paths can use forward slashes, e.g. `C:/projects/cart`. The host starts one process per project. If started manually, `direct` waits on stdin.

```json
{
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": [
        "/absolute/path/to/foreshadow/dist/cli.js", "direct",
        "--workspace", "/absolute/path/to/project",
        "--prefetch", "adaptive", "--task-type", "auto"
      ]
    }
  }
}
```

Alternatively, register the same command in [Codex CLI](https://developers.openai.com/codex/mcp/). In [T3 Code](https://github.com/pingdotgg/t3code/blob/main/docs/user/tools.md), fill in the command and args under project tools. Pick one setup, open a fresh session and ask explicitly for the Foreshadow tools.

```sh
codex mcp add foreshadow -- node "/absolute/path/to/foreshadow/dist/cli.js" direct --workspace "/absolute/path/to/project" --prefetch adaptive --task-type auto
```

Use `list_dir`, `grep_search` and `read_file`. Set `startLine` and `endLine` to request a range. The CLI defaults to `balanced`. Use `--prefetch off` for a control or add `--stats` for diagnostics. No model key or endpoint change is required for the server. [Direct MCP](docs/DIRECT_MCP.md)

## Choosing a prefetch policy

New desktop tasks default to **Adaptive**. The CLI keeps **Balanced** as its default. Use the prefetch menu beside the desktop composer and start a new task.

![Adaptive policy settings](site/screenshots/policy-en.png)

| Policy | When to use it |
| --- | --- |
| `off` | Back-to-back calls, fast storage or a control measurement. |
| `balanced` | Simple relative imports and single-file search hints. |
| `smart` | Follow a call chain with more speculative coverage. |
| `adaptive` | Limit unused reads even when that means foregoing some hits. |

**Live observations.** In [eight Codex trials](docs/LIVE.md), both modes passed 4/4 checks. Adaptive took longer on all four pairs. The measurements show no end-to-end or quota advantage.

## How the next file is chosen

1. **Gather evidence.** Extract relative imports, calls, aliases, source/test pairs and search hits from results already returned to the agent. Build a small session graph without an initial repository crawl.
2. **Rank by task.** `auto` uses file paths and search clues. Use `debug` for callers, `test` for source/test pairs, `explore` for definitions and `edit` for related implementations. Optional `--git-history` looks at filenames in up to 64 recent local non-merge commits. At least two co-changes are needed to affect ranking. It is off by default.
3. **Bound the work.** Check at most four paths and prefetch one source file up to 128 KiB at a time. Cap a session at 64 files and 8 MiB. The first hit exposes candidate count, rank, evidence and a heuristic score. Scores express priority, not probability.
4. **Serve the requested range.** Check freshness on reuse. Project a full read to a narrower range when possible. Repeat cache hits on the same prediction count only once toward successful predictions.

See the [evaluation protocol](docs/PREDICTION.md) and [ranker](src/mcp/prediction.ts). Dynamic imports, shadowed names and unconventional layouts can mislead the heuristics.

**Adaptive adds an admission decision.** Multiple competing imports reduce confidence. Larger files must clear a higher bar. A prediction unused after two more reads raises the threshold for the same task type. Hits and skipped opportunities gradually relax it. Feedback stays in the MCP process.

## Desktop capabilities

- **Project tools.** Browse a lazy file tree, preview numbered lines and manage local branches in a clean working tree. Run up to two separate projects concurrently. Overlapping roots and folders in the same repository are excluded. Each terminal command requires confirmation and runs with your local permissions.
- **Recovery.** Resuming a saved task creates a read-only draft. Sending a follow-up starts a new task with limited prior dialogue. Local history is plain text. Review covers eligible text files within size and count limits. Explicitly save an encrypted checkpoint for undo across restarts. Keep important work in version control.
- **Providers and extensions.** Manage trusted local stdio MCP servers for new Codex tasks. For API mode, supply your own provider key. API settings stay in process memory. The selected provider receives questions, retained conversation and requested tool content.
- **Context control.** Choose a per-request JSON limit of 16,000, 32,000 or 64,000 UTF-16 code units in API mode. Long reads can continue from a line offset. Matching results are rechecked before retaining a single copy. Codex manages its own context.

## What we measured

### How often does read-ahead help?

Nine fixed routes contain 24 reads and 15 follow-ups. The replay waits for prefetch after each step. Tool text and result data matched the control.

| Policy | Prefetches | Follow-up hits | Foreground executions |
| --- | ---: | ---: | ---: |
| Off | 0 | 0 / 15 | 24 |
| Balanced | 17 | 5 / 15 | 19 |
| Smart, auto | 21 | 7 / 15 | 17 |
| Adaptive, auto | 15 | 7 / 15 | 17 |
| Smart, task specified | 20 | 8 / 15 | 16 |
| Adaptive, task specified | 14 | 8 / 15 | 16 |

Across [75 local import and export edges](docs/PREDICTION.md), Balanced, Smart Auto and Adaptive Auto recorded 19 hits each on 116, 140 and 115 prefetches. Each edge starts a new session, so the 25 fewer reads relative to Smart reflect candidate and cost filtering. In a separate single session that ignored 24 successive dependencies, feedback cut attempts from 24 to 7.

On [32 routes through Express, Flask, Vue and ripgrep](docs/REPOSITORIES.md), Smart hit 34/98 reads and Adaptive 27/98 when each prefetch finished. Unused bytes fell from 635,627 to 268,773 (57.72%). In separate timing runs, Off was fastest with consecutive requests and Smart had the lowest foreground time with a 10 ms gap.

### Codex turn time

[Paired live tasks](docs/LIVE.md) used the same model once per policy per task. We checked answers and file states on three read-only tasks and one configuration repair. Each group made 15 Foreshadow calls. Adaptive recorded six prediction hits.

| Four turns | Off | Adaptive |
| --- | ---: | ---: |
| Correct tasks | 4/4 | 4/4 |
| Turn time | 65.441 s | 85.767 s |
| Sum of internal tool waits | 44.258 ms | 44.746 ms |
| Input plus output tokens | 358,975 | 376,182 |
| Uncached input tokens | 61,864 | 58,721 |

The timings cover only four small pairs. Local waits were a tiny fraction of each turn. Call counts, output length and cached input can vary. Actual charges cannot be inferred from these totals.

### How does this affect tokens?

Prediction makes no model requests. Registering tools, forwarding structured metadata and delivering requested results can consume context. The [API replay](docs/CONTEXT.md) uses real local read-only tools, mock model responses, prefetch off and a 32,000 UTF-16 unit request limit. It compares cumulative outgoing JSON bytes for identical tool sequences.

| Scenario | Before (B) | After (B) | Reduction |
| --- | ---: | ---: | ---: |
| Short file | 4,274 | 4,224 | 1.17% |
| Four long files | 132,807 | 61,264 | 53.87% |
| Two repeated reads | 204,730 | 60,959 | 70.22% |

Live models may request omitted lines. The captured Codex turn reported 80,741 input tokens including 73,856 cached, 341 output tokens and 18.9 seconds elapsed. A single observation without a control gives no reliable subscription multiplier. All three API protocols were tested against local fixtures. No paid provider endpoints were exercised in those tests.

After building from source, run the offline suites and replays from the repository root.

```sh
npm test
node --test "desktop/test/*.test.cjs"
node scripts/eval-prediction.mjs --details
node scripts/eval-context.cjs
node scripts/eval-codex.mjs --dry-run
node scripts/eval-codex.mjs --report < docs/codex-pairs.jsonl
```

<details>
<summary>Legacy stream results, SDK and shadow workspaces</summary>

## Optional legacy stream integration

The following options concern applications authorized to use stream middleware. Keep the `direct` setup above for a normal agent login. The older `serve` process shares its stream events and tool cache. [Upstream usage reporting](docs/USAGE.md) applies only to the streaming path.

| Option | Behavior |
| --- | --- |
| `--prefetch balanced` | Default for `serve`. Up to four high-confidence files per stream, two concurrent jobs by default. Skips speculative whole-workspace lists and searches. |
| `--prefetch off` | No new predictions. Ordinary reuse of completed tool results remains available. |
| `--prefetch full` | Adds broad directory, search and follow-up predictions. Default for the SDK and standalone `proxy` and `mcp`. |
| `--tools read-only` | Exposes only `read_file`, `list_dir`, `grep_search` and disables command prefetch. Default `all` enables the nine-tool manifest. |
| `--output compact` | Sends minified tool text, using columns for repeated entries. Keeps full MCP structured content. Default `full` includes telemetry in the text. |
| `--verify-cmd` | In all-tools mode, only the exact configured command, mentioned in backticks, is eligible for prefetch. Omit to disable it. |

## Historical stream and serve benchmarks

In a [20-file loopback replay](docs/TOKEN_BUDGET.md), each policy forwarded ten identical requests. The ten compact tool results were byte-identical at **1,934 tokens** for off, balanced and full. The unformatted result objects cost 2,327 tokens, and the recorded full MCP text cost 3,825 including timing metadata. Three read-only tool definitions cost 305 tokens, versus 700 for all nine. These are independent `o200k_base` counts. A host can serialize, cache or repeat them differently. No online account was billed in this test.

The [426-file replay](docs/REAL_WORLD_EVAL.md) matched all 36 pairs of read results. Completed hits rose from 6/18 to 12/18 with 1,500 ms more lead time. Some local searches still took longer. The [25-file demo](src/bench/benchmark.ts) injects 18 ms per cold I/O by default. Its historical 504.62 → 56.15 ms (8.99×) measures **blocking tool wait** on scripted turns. Model generation, indexing and background cleanup are outside this ratio. Use zero delay to test your storage. Python is optional for the token report only.

```sh
npm test
node dist/cli.js bench --io-ms 0
node dist/cli.js bench --io-ms 18 --json
python -m pip install tiktoken==0.12.0
python scripts/count-context.py
```

## How reuse works

The [stream parser and index](src/speculator/) resolve filenames and exported symbols. The [containment cache](src/containment/) projects complete reads, listings and compatible literal searches to narrower requests. A truncated search cannot supply an arbitrary subset. A narrow subdirectory query may race an in-flight root scan. Workspace mutations invalidate cached work.

```typescript
import { ForeshadowRuntime, ForeshadowMcpServer, ForeshadowSseProxy } from 'foreshadow';

const runtime = new ForeshadowRuntime({ workspaceRoot: process.cwd(), prefetch: 'balanced' });
const tools = new ForeshadowMcpServer(runtime, { tools: 'read-only', output: 'compact' });
const proxy = new ForeshadowSseProxy({ runtime, upstreamBaseUrl: 'https://api.openai.com', port: 8787 });
await proxy.start();
const stdio = tools.startStdio();
try {
  await stdio.closed;
} finally {
  await proxy.stop();
  await runtime.close();
}
```

## Shadow workspaces

Use `node dist/cli.js exec "npm test" --workspace . --json` to preview a trusted command in a temporary copy. In all-tools mode, `shadow_exec`, `preview_blast_radius`, `commit_shadow` and `rollback_shadow` expose the lifecycle. Review proposed changes and check for concurrent edits before promotion. `write_file` writes directly to the workspace. `foreshadow_metrics` reports runtime counters.

The [shadow engine](src/shadow/) requests filesystem cloning where supported and may copy files or link dependencies. A working copy does not isolate network access or arbitrary host effects. Only use trusted commands. Snapshot costs vary widely with storage and project size. The [architecture notes](docs/ARCHITECTURE.md) and [initial test report](docs/TEST_REPORT.md) describe the earlier design. Use current code and CI for release behavior.

## Citation

```bibtex
@software{foreshadow2026,
  author = {xingchenyd},
  title = {Foreshadow: Local tool prefetch and shadow workspaces for coding agents},
  year = {2026},
  url = {https://github.com/xingchenyd/foreshadow}
}
```

</details>
