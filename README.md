**English** · [简体中文](README.zh-CN.md) · [Website](https://xingchenyd.github.io/foreshadow/?lang=en) · [Desktop guide](desktop/README.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow

**Give an agent a goal. See what it reads, what it changes and what it prepares next.**

Foreshadow is a general-purpose desktop agent harness. Choose a workspace and a model, then describe the outcome and how to check it. The model plans the work. Foreshadow manages tool permissions, queued tasks and workspace memory, records what happened, and prepares relevant passages, table statistics and likely next files on your machine.

**[Download Agent 0.11.0 for Windows x64](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.11.0/Foreshadow-Agent-0.11.0-win32-x64.zip)** · [SHA-256](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.11.0/Foreshadow-Agent-0.11.0-win32-x64.zip.sha256) · [Release notes](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.11.0) · [Watch the demo](https://xingchenyd.github.io/foreshadow/#demo) · [Recording (MP4)](site/demos/agent-0.10.0.mp4) · [Live trials](https://xingchenyd.github.io/foreshadow/?lang=en#trials)

[macOS · Apple Silicon](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.11.0/Foreshadow-Agent-0.11.0-darwin-arm64.zip) · [macOS · Intel](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.11.0/Foreshadow-Agent-0.11.0-darwin-x64.zip) · [Mac installation](docs/MACOS.md) · [Stability tests and PRs welcome](https://github.com/xingchenyd/foreshadow/issues/1)

Both Mac builds passed [native CI](https://github.com/xingchenyd/foreshadow/actions/runs/50472862015). The preview uses ad hoc signing without Apple notarization. Use ⌘ for the Mac shortcuts.

[![Foreshadow Agent workspace, model selection and task composer](site/screenshots/harness-en.png)](site/screenshots/harness-en.png)

### 0.11 · Steer or queue a follow-up

Press **Enter** during a run to queue a follow-up. Edit or reorder it, or use **Ctrl / ⌘ + Enter** to steer a live Codex turn. Successful read-only turns can continue in sequence. Confirm writes individually. Each new turn uses model capacity.

| Change the request mid-task | Inspect the follow-up in the same conversation |
|---|---|
| ![Queue](site/screenshots/follow-queue.png) | ![Follow-up](site/screenshots/follow-result.png) |

Pin text attachments for follow-ups. Predictive context preserves short documents and ranks passages in longer ones. Compatible APIs can retrieve older exchanges in the same live session by topic. The shared selector also runs as a [native DeepSeek Harness plugin](integrations/dsh/). [Download the plugin](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.10.0/dsh-foreshadow-0.1.0.tgz)

Across [20 held-out SWE-bench tasks](docs/PREDICTION_REAL.md), predictions hit 6/18 times, up from 4/18, and direct reads fell from 88 to 65. Reuse of parsed data accounts for the main timing improvement. [Paired trials](docs/PAIRED.md) cover samples from SCBench, ConvFinQA, LongMemEval, τ²-bench, GDPval and SWE-bench, including failed checks. [Architecture decisions](docs/ARCHITECTURE.md).

## From a goal to a result you can check

1. **Choose a workspace.** Press `Ctrl+O` to open a directory or create a fresh workspace. Tell the agent what to do. Type `@` to reference a file, drop in source material or select text in the separate browser window. Inspect attachments before sending.
2. **Set permissions.** Start read-only or allow workspace writes to create and edit files. When the model supplies a plan, the conversation shows each step and its progress. Changes go straight to disk and persist if you stop the task.
3. **Follow the work.** Press `Ctrl+K` to find tasks, projects or commands. Pause scheduling and requeue pending work manually after a restart. For a second opinion, approve a three-turn workflow with two independent read-only agents and one synthesis turn. All three use model allowance.
4. **Verify the result.** Inspect the read trail, tool calls and diffs. Preview a static page or approve a local npm service. Export an answer or save an encrypted checkpoint for supported edits. Review has size and file limits, so keep important work in version control.

[![Task queue in the Chinese desktop interface](site/screenshots/queue.png)](site/screenshots/queue.png)

## Predictive context

Click **Predictive context** below the composer and review what may be shared before enabling it. The switch starts off and remembers your choice locally per workspace. Try attaching meeting notes, mentioning `@records.csv` and asking the model to check totals by department, flag discrepancies and cite its sources.

1. **Prepare read-only results.** Foreshadow can extract outlines, locate passages, summarize tables and index code symbols locally. It can also prepare the next page of a long attachment for a later request.
2. **Select evidence for the task.** Passages, sources and statistics from this turn’s attachments and explicitly mentioned text files may travel directly with the prompt. Use `@notes.md#L4-L12` to limit automatic extraction. Bounded excerpts can add input tokens upfront and save later lookups.
3. **Update the forecast.** Open **Forecast** to see tool candidates, included characters, hits and unused results. The path updates as tools run. Predicting a step such as verification or export cannot trigger writes, commands or network requests.

[![Predicted path and sources for the current turn](site/screenshots/path.png)](site/screenshots/path.png)

## Models and tool permissions

| Connection | What you can do | Execution boundary |
| --- | --- | --- |
| Google Antigravity | Select available Gemini and Claude models through the official `agy` CLI. | Foreground text tasks in a read-only staging area. Commands, writes, MCP and URL tools are disabled. |
| Official Codex | Use the signed-in local client through App Server for streaming conversations, project tools, writes and review. | The installed Codex sandbox and permissions govern execution. Live requests use your account allowance. |
| Your model API | Connect an OpenAI-compatible, Anthropic or Gemini endpoint. Enable writing to create and edit text files. | Requires a model with tool support. Command requests require opt-in and individual approval. Decide separately whether to return the output. |
| Existing agent + [standalone MCP v1.5.0](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.11.0) | Expose three read-only tools over stdio. | Your host keeps its own model, commands and file operations. Read-ahead covers calls routed through Foreshadow. |
| Local demo | Observe a prediction hit on two temporary files. | No account or model call. The demo deliberately waits for prefetch, so its timing cannot measure task speed. |

Grant browser access for one turn at a time. The model may read visible text, find phrases and list same-origin links. Following a link requires separate confirmation. Manual terminal commands, approved API commands and development servers run with your local permissions. Only run trusted scripts. Your provider can receive the prompt, selected material, retained context and approved tool results. [Settings and data handling](desktop/README.md)

Foreshadow communicates with the official Codex App Server or Antigravity CLI over stdio. The official clients handle sign-in. Select a specific Codex model before changing effort in connection settings. WorkBuddy desktop sign-in does not grant third-party access. A WorkBuddy account adapter is not included.

[![Model connections and XHigh](site/screenshots/connections.png)](site/screenshots/connections.png)

## Install on Windows

The preview is unsigned. Download the ZIP and matching checksum to the same folder. Open PowerShell there to check SHA-256 before extracting into a new folder.

```powershell
$zip = '.\Foreshadow-Agent-0.11.0-win32-x64.zip'
$expected = ((Get-Content -LiteralPath "$zip.sha256" -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne $expected) { throw 'SHA-256 mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath .\Foreshadow-0.11.0
& ".\Foreshadow-0.11.0\Foreshadow Agent-win32-x64\Foreshadow Agent.exe"
```

## How Foreshadow prepares the next read

When the agent reads an import in `cart.ts`, Foreshadow decides whether to fetch `price.ts` locally. The model still requests a line range. The tool checks freshness and returns the requested lines. Prediction needs no extra model call. Unrequested content stays local. Open **Read trail** to distinguish a prediction hit from ordinary reuse or a direct read.

**Optional cross-project learning.** Enable it in **Workspace memory** to aggregate file-type transitions from recent tasks, such as a test after an implementation. Recurring patterns can influence candidate ranking in new tasks. Global notes and workspace conventions are encrypted locally. **Use once** includes them in the next prompt.


<details>
<summary>Reproduce the cart example and check read-ahead, file review and undo</summary>

1. Choose **Local demo** in the desktop toolbar to explore tool behavior.
2. For a live run, copy [the cart fixture](examples/northwind-cart) to a separate folder and open it in the app. Sign in with your installed Codex client, select Smart prefetch, allow workspace writes and send the following request.

> Use foreshadow read_file to read src/cart.ts and then src/price.ts in separate calls. Write the total as a number alone in a new total.txt file. Explain the calculation in one sentence.

3. Review the new file containing `126`. Save a checkpoint, restart, open the checkpoint in the same project and confirm undo. A subsequent external edit blocks undo.
4. Check the turn statistics. Local read hits and cached model input are counted separately. A model may use native tools or request the second file before prefetch finishes.

[![Foreshadow Agent showing the file tree, a live two-read Codex task and the source of cart.ts](site/screenshots/workbench.png)](site/screenshots/workbench.png)

*Live Codex capture from 0.3 · A read of cart.ts primes price.ts. The second read hits the cache. The agent then writes 42 × 3 to total.txt.*

| [File review](site/screenshots/review.png) | [Turn usage](site/screenshots/metrics.png) |
| --- | --- |
| ![Actual diff of total.txt](site/screenshots/review.png) | ![Live task usage](site/screenshots/metrics.png) |

[Local demo in 0.4.1](site/screenshots/studio-en.png) · [Local Git controls](site/screenshots/branches-en.png) · [Earlier website capture](site/screenshots/website.png) · [Full setup, controls and troubleshooting](desktop/README.md)

[Earlier 0.6.0 captures · Report](desktop/pictures/report-060.png) · [Booking app](desktop/pictures/booking-060.png)

</details>

## Install the standalone MCP server

Use Git and Node.js 22 or newer. Build from the tagged source.

```sh
git clone --branch agent-v0.11.0 https://github.com/xingchenyd/foreshadow.git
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


## How the next file is chosen

1. **Gather evidence.** Extract relative imports, calls, aliases, source/test pairs and search hits from results already returned to the agent. Build a small session graph without an initial repository crawl.
2. **Rank by task.** `auto` uses file paths and search clues. Use `debug` for callers, `test` for source/test pairs, `explore` for definitions and `edit` for related implementations. Optional `--git-history` looks at filenames in up to 64 recent local non-merge commits. At least two co-changes are needed to affect ranking. It is off by default.
3. **Bound the work.** Check at most four paths and prefetch one source file up to 128 KiB at a time. Cap a session at 64 files and 8 MiB. The first hit exposes candidate count, rank, evidence and a heuristic score. Scores indicate priority.
4. **Serve the requested range.** Check freshness on reuse. Project a full read to a narrower range when possible. Repeat cache hits on the same prediction count only once toward successful predictions.

See the [evaluation protocol](docs/PREDICTION.md) and [ranker](src/mcp/prediction.ts). Dynamic imports, shadowed names and unconventional layouts can mislead the heuristics.

**Adaptive adds an admission decision.** Multiple competing imports reduce confidence. Larger files must clear a higher bar. A prediction unused after two more reads raises the threshold for the same task type. Hits and skipped opportunities gradually relax it. Feedback stays in the MCP process.

## Desktop capabilities

- **Project tools.** Browse a lazy file tree, preview numbered lines and manage local branches in a clean working tree. Run up to two separate projects concurrently. Overlapping roots and folders in the same repository are excluded. Each terminal command requires confirmation and runs with your local permissions.
- **Recovery.** Resuming a saved task creates a read-only draft. Sending a follow-up starts a new task with limited prior dialogue. Local history is plain text. Review covers eligible text files within size and count limits. Explicitly save an encrypted checkpoint for undo across restarts. Keep important work in version control.
- **Providers and extensions.** Manage trusted local stdio MCP servers for new Codex tasks. For API mode, supply your own provider key. API settings stay in process memory. The selected provider receives questions, retained conversation and requested tool content.
- **Context control.** Choose a per-request JSON limit of 16,000, 32,000 or 64,000 UTF-16 code units in API mode. Long reads can continue from a line offset. Matching results are rechecked before retaining a single copy. Codex manages its own context.

<details>
<summary>Streaming interface, SDK and shadow workspaces</summary>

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

The [shadow engine](src/shadow/) requests filesystem cloning where supported and may copy files or link dependencies. A working copy does not isolate network access or arbitrary host effects. Only use trusted commands. Snapshot costs vary widely with storage and project size. [Architecture](docs/ARCHITECTURE.md)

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
