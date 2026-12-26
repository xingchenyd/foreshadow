**English** · [简体中文](README.zh-CN.md) · [Website](https://xingchenyd.github.io/foreshadow/?lang=en) · [Desktop guide](desktop/README.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow

**[2.0.1 paired trials (Chinese)](docs/AGENT_V2_R2.zh-CN.md)** · [Reproduction (English)](scripts/bench/R2.md) · [Jev / Kev comparison](docs/KEV_R2.zh-CN.md) · [Redacted receipts](docs/agent-v2/r2-trials.json)

2.0.1 remains a development preview. It adds measured intervention thresholds, cross-file checks and optional reversible JSONL and Node TAP packing. The six public tasks scored identically for both previews. Both models used fewer tokens with packed sources, with longer aggregate latency.

**[Agent 2.0 developer preview and measurements](docs/AGENT_V2.md)** · [Execution settings](desktop/README.md) · [Earlier 0.12 evidence](docs/ARCHITECTURE.md)

This branch contains 2.0 source. Public downloads below still target 0.12.2. The standalone MCP package has its own version.

**While your model thinks, Foreshadow prepares the evidence it may need next.**

Foreshadow is a general-purpose desktop agent harness. Choose a workspace and a model, then describe the outcome and how to check it. The model plans the work. Foreshadow manages tool permissions, queued tasks and workspace memory, records what happened, and prepares relevant passages, table statistics and likely next files on your machine.

**[Download Agent 0.12.2 for Windows x64](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-win32-x64.zip)** · [SHA-256](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-win32-x64.zip.sha256) · [Release notes](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.12.2) · [Watch the demo](https://xingchenyd.github.io/foreshadow/#demo) · [Recording (MP4)](site/demos/agent-0.12.0.mp4) · [Live trials](https://xingchenyd.github.io/foreshadow/?lang=en#trials)

[macOS · Apple Silicon](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-darwin-arm64.zip) · [macOS · Intel](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-darwin-x64.zip) · [Mac installation](docs/MACOS.md) · [Stability tests and PRs welcome](https://github.com/xingchenyd/foreshadow/issues/1)

The Windows preview is unsigned. Mac builds use ad hoc signing without Apple notarization. [Native packaging and smoke tests](https://github.com/xingchenyd/foreshadow/actions/workflows/macos.yml) · Use ⌘ for the Mac shortcuts.

### [Two architectures and their results](https://xingchenyd.github.io/foreshadow/?lang=en#architectures)

[Predictive context · 0.12.0](https://xingchenyd.github.io/foreshadow/?lang=en#trials) prefetches locally and reuses sources. [Adaptive execution · 0.12.2](https://xingchenyd.github.io/foreshadow/?lang=en#adaptive) keeps those capabilities and learns which settings work for a model and task. Compare each study against its own controls. The workloads differ.

**[0.12.0 baseline and downloads](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.12.0)** preserves the original prediction policy and studies from its development. These four follow-ups used Astra at xhigh. Each percentage is a reduction in the total relative to its own control.

| Astra follow-up | Passed, control → candidate | Fewer tokens | Less time | Lower estimated Standard credits |
| --- | ---: | ---: | ---: | ---: |
| SWE-bench, known source | 16 → 16 / 16 | **56.69%** | 14.24% | 38.64% |
| DataBench, new questions | 60 → 60 / 60 | **51.53%** | 17.21% | 53.27% |
| QuALITY, pinned text | 113 → 117 / 120 | **40.55%** | 17.51% | 57.42% |
| MultiHop-RAG, answer and sources | 65 → 67 / 72 | **41.78%** | 35.34% | 47.18% |

The repair sample used eight issues twice. Its time interval crosses zero. Across five primary workloads, Astra stayed at 162/174 with 16.99% fewer tokens and 3.86% more time. The ungraded Neon DataBench group stopped at 11/12 pairs and is excluded. [All results, revisions and intervals](docs/EXPANDED.md)

**[0.12.2 adaptive execution and turn data](docs/SCHEDULING.md)** compared repeated records with shared field names on two simulated build queues. Both real models passed every check across eight paired responses.

| Model | Total time | Total tokens | Automatic choice on a third case |
| --- | ---: | ---: | --- |
| Astra | 18.219 → 17.254 s (−5.30%) | 34,958 → 32,911 (−5.86%) | Kept defaults after a 16.74% slowdown on case two. Passed. |
| Neon | 49.505 → 38.443 s (−22.35%) | 36,994 → 33,248 (−10.13%) | Reused shared fields. Passed. |

Case three checked only the selected strategy. Replaying five archived workloads reduced time slightly but increased token use for both models. Sustained gains on both measures remain open. Separate offline tests cover concurrent independent reads and failed tool loops on the compatible API path.

**[0.12.1 strategy and pilot](docs/LEARNING.md)** adds optional learning by model and task in Workspace memory. Both models passed both new repair cases with default and compact context. Astra used 0.65% less time and 0.60% fewer tokens. Neon used 9.23% less time and 1.11% fewer tokens. Neither cleared the 5% threshold on both measures, so each used defaults on the next case. Sustained savings remain unproven. Different workloads preclude ranking the releases by these percentages.

[![Foreshadow Agent workspace, model selection and task composer](site/screenshots/workspace-en-012.png)](site/screenshots/workspace-en-012.png)

### From a news article to a Word memo

[Watch the 51-second walkthrough](https://xingchenyd.github.io/foreshadow/?lang=en#demo) · [Source, steps and bilingual captions](site/demos/README.md)

Attach the article, pin it and turn on **Predictive context**. Ask why one company chose a shared office, compare two pricing plans, consider a team of eight that expects to grow, then export a Word memo with evidence and open questions. Open the forecast to check exactly which passages went out. Compare the current turn with the conversation total in **Usage**. The recording uses an actual Windows session with Astra at extra high effort. Waiting time has been shortened.

| Keep a source for follow-ups | Check usage and cache reads |
| --- | --- |
| [![Pin the article](site/screenshots/brief-en-012.png)](site/screenshots/brief-en-012.png) | [![Per-turn and cumulative usage](site/screenshots/meter-en-012.png)](site/screenshots/meter-en-012.png) |

### Where prediction helps

- **While you type**, Foreshadow can index long texts in small batches and prepare tables in a local worker. At send time the selector considers the question, sources, evidence already shared and recent requests for more text. A late index or a small expected saving leaves the normal send path available.
- **During a task**, the harness can read a likely source file ahead of time. Searches and line-range reads can share a validated index. No extra model call is needed to guess the next step.
- **When you change direction**, branch from an answer and ask a different model to review it. Reattach any original files it needs. Or edit an earlier question and review the excerpt to carry forward. The original chat remains intact. Both use the same workspace files.

**Should I turn it on?** With task hints and the new reader, the share of speculative reads used in 3,399 replayed views across 335 held-out SWE-bench Verified issues rose from 43/185 (23.2%) to 107/220 (48.6%). With a 5 ms gap the new path was about 1% slower than cache alone. On the MultiHop-RAG sample, Astra at extra high effort got both the answer and sources right on 67/72 questions, up from 65/72, in 35% less total time. The same model took about 4% longer across the mixed benchmark suite. Results depend on the material, model and task.

[Two-model trials and turn data](docs/EXPANDED.md) · [Read replays](docs/PREDICTION_REAL.md) · [Architecture](docs/ARCHITECTURE.md) · [Native DeepSeek Harness plugin](integrations/dsh/) · [Download the DSH 0.2.0 plugin](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.0/dsh-foreshadow-0.2.0.tgz)

## From a goal to a result you can check

1. **Choose a workspace.** Press `Ctrl+O` to open a directory or create a fresh workspace. Tell the agent what to do. Type `@` to reference a file, drop in source material or select text in the separate browser window. Inspect attachments before sending.
2. **Set permissions.** Start read-only or allow workspace writes to create and edit files. When the model supplies a plan, the conversation shows each step and its progress. Changes go straight to disk and persist if you stop the task.
3. **Follow the work.** Press `Ctrl+K` to find tasks, projects or commands. Pause scheduling and requeue pending work manually after a restart. For a second opinion, approve a three-turn workflow with two independent read-only agents and one synthesis turn. All three use model allowance.
4. **Verify the result.** Inspect the read trail, tool calls and diffs. Preview a static page or approve a local npm service. Export an answer or save an encrypted checkpoint for supported edits. Review has size and file limits, so keep important work in version control.

[![Review an excerpt and branch from a past turn (Chinese interface)](site/screenshots/fork-012.png)](site/screenshots/fork-012.png)

## Predictive context

Click **Predictive context** below the composer and review what may be shared before enabling it. The switch starts off and remembers your choice locally per workspace. Try attaching meeting notes, mentioning `@records.csv` and asking the model to check totals by department, flag discrepancies and cite its sources.

1. **Prepare read-only results.** Foreshadow can extract outlines, locate passages, summarize tables and index code symbols locally. It can also prepare the next page of a long attachment for a later request.
2. **Select evidence for the task.** Passages, sources and statistics from this turn’s attachments and explicitly mentioned text files may travel directly with the prompt. Use `@notes.md#L4-L12` to limit automatic extraction. Bounded excerpts can add input tokens upfront and save later lookups.
3. **Update the forecast.** Open **Forecast** to see tool candidates, included characters, hits and unused results. The path updates as tools run. Predicting a step such as verification or export cannot trigger writes, commands or network requests.

[![Inspect what was reused on turn four](site/screenshots/forecast4-en-012.png)](site/screenshots/forecast4-en-012.png)

## Models and tool permissions

| Connection | What you can do | Execution boundary |
| --- | --- | --- |
| Google Antigravity | Choose an available Gemini or Claude model via the official `agy` CLI for chats, jobs or two-agent runs. | Read-only text in a temporary directory. Commands, project writes, MCP and URL tools are disabled. |
| Official Codex | Use the signed-in local client through App Server for streaming conversations, project tools, writes and review. | The installed Codex sandbox and permissions govern execution. Live requests use your account allowance. |
| Your model API | Connect an OpenAI-compatible, Anthropic or Gemini endpoint with optional streaming. Enable writing to create and edit text files. | Requires a model with tool support. Command requests require opt-in and individual approval. Decide separately whether to return the output. |
| Existing agent + [standalone MCP v1.6.0](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.0/foreshadow-1.6.0.tgz) | Expose three read-only tools over stdio. | Your host keeps its own model, commands and file operations. Read-ahead covers calls routed through Foreshadow. |
| Local demo | Observe a prediction hit on two temporary files. | No account or model call. The demo deliberately waits for prefetch, so its timing cannot measure task speed. |

Grant browser access for one turn at a time. The model may read visible text, find phrases and list same-origin links. Following a link requires separate confirmation. Manual terminal commands, approved API commands and development servers run with your local permissions. Only run trusted scripts. Your provider can receive the prompt, selected material, retained context and approved tool results. [Settings and data handling](desktop/README.md)

Foreshadow communicates with the official Codex App Server or Antigravity CLI over stdio. The official clients handle sign-in. Select a specific Codex model before changing effort in connection settings. WorkBuddy desktop sign-in does not grant third-party access. A WorkBuddy account adapter is not included.

## Install on Windows

The preview is unsigned. Download the ZIP and matching checksum to the same folder. Open PowerShell there to check SHA-256 before extracting into a new folder.

```powershell
$zip = '.\Foreshadow-Agent-0.12.2-win32-x64.zip'
$expected = ((Get-Content -LiteralPath "$zip.sha256" -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne $expected) { throw 'SHA-256 mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath .\Foreshadow-0.12.2
& ".\Foreshadow-0.12.2\Foreshadow Agent-win32-x64\Foreshadow Agent.exe"
```

## Install the standalone MCP server

Use Git and Node.js 22 or newer. Build from the tagged source.

```sh
git clone --branch agent-v0.12.2 https://github.com/xingchenyd/foreshadow.git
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

Ask `grep_search` for `contextLines` (0–12) to see surrounding code. By default you get the matching lines. Added context is capped at four windows and 3,200 characters combined. Use `--no-search-context` to remove this option.

## Choosing a prefetch policy

New desktop tasks default to **Adaptive**. The CLI keeps **Balanced** as its default. Use the prefetch menu beside the desktop composer and start a new task.

| Policy | When to use it |
| --- | --- |
| `off` | Back-to-back calls, fast storage or a control measurement. |
| `balanced` | Simple relative imports and single-file search hints. |
| `smart` | Follow a call chain with more speculative coverage. |
| `adaptive` | Limit unused reads even when that means foregoing some hits. |

## How the next file is chosen

1. **Gather evidence.** Extract relative imports, calls, aliases, source/test pairs and search hits from results already returned to the agent. Build a small session graph without an initial repository crawl.
2. **Rank by task.** `auto` uses file paths and search clues. Use `debug` for callers, `test` for source/test pairs, `explore` for definitions and `edit` for related implementations. Optional `--git-history` looks at filenames in up to 64 recent local non-merge commits. At least two co-changes are needed to affect ranking. It is off by default.
3. **Bound the work.** Probe at most four paths and prefetch one source file. Candidates normally have a 128 KiB limit. With desktop Adaptive, the first source explicitly named by a task can use up to 512 KiB within the same 512 KiB unused-byte cap. A session has a budget of 64 files and 8 MiB. Scores indicate priority.
4. **Serve the requested range.** Check freshness on reuse. Project a full read to a narrower range when possible. Repeat cache hits on the same prediction count only once toward successful predictions.

See the [evaluation protocol](docs/PREDICTION.md) and [ranker](src/mcp/prediction.ts). Dynamic imports, shadowed names and unconventional layouts can mislead the heuristics.

**Adaptive adds an admission decision.** Multiple competing imports reduce confidence. Larger files must clear a higher bar. A prediction unused after two more reads raises the threshold for the same task type. Hits and skipped opportunities gradually relax it. Feedback stays in the MCP process.

## Desktop capabilities

- **Project tools.** Browse a lazy file tree, preview numbered lines and manage local branches in a clean working tree. Run up to two separate projects concurrently. Overlapping roots and folders in the same repository are excluded. Each terminal command requires confirmation and runs with your local permissions.
- **Recovery.** Inspect the editable excerpt when resuming a saved task. The draft defaults to read-only. Sending a follow-up starts a new task with limited prior dialogue. Local history is plain text. Review covers eligible text files within size and count limits. Explicitly save an encrypted checkpoint for undo across restarts. Keep important work in version control.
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
