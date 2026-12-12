<p align="center">
  <img src="./assets/hero-banner.svg" width="100%" alt="foreshadow · Local tool prefetch and shadow workspaces"/>
</p>

[Website](https://xingchenyd.github.io/foreshadow/) · [v1.2.0](https://github.com/xingchenyd/foreshadow/releases/tag/v1.2.0) · [English](README.md) · [简体中文](README.zh-CN.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow · read ahead for coding agents

**[Download Foreshadow Agent 0.2.0 for Windows x64](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.2.0/Foreshadow-Agent-0.2.0-win32-x64.zip)**

Extract the entire unsigned preview and run `Foreshadow Agent.exe`. Use the built-in local demo, your installed Codex CLI session, or a read-only Chat Completions API. The desktop client bundles the MCP tools. Review a write turn file by file and undo eligible text changes before the next turn. [Desktop guide and measurements](desktop/README.md) · [Release and checksum](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.2.0)

When the agent reads `orders.ts` through Foreshadow and the file imports `./prices`, a local task can start reading `prices.ts`. If the next call needs lines 10–20, reuse that slice. A wrong guess falls back to an ordinary read. No predicted content is sent to the agent until requested.

**Start with `direct` in v1.2.0.** Keep your existing agent login and model provider. Foreshadow receives only the tool calls routed to this local stdio server. It needs no model key, HTTP listener, endpoint change or prediction model. The host’s native file and shell tools do not pass through it.

## Connect a client

Use Node.js 22 or newer.

```bash
git clone https://github.com/xingchenyd/foreshadow.git
cd foreshadow
npm ci
npm run build
node dist/cli.js --help
```

Add a project-scoped local server in [T3 Code Settings → Tools](https://github.com/pingdotgg/t3code/blob/main/docs/user/tools.md) or register the same command in [Codex](https://developers.openai.com/codex/mcp/). Use absolute paths for both arguments, then start a fresh session. Each process serves one project.

```json
{
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": [
        "/absolute/path/to/foreshadow/dist/cli.js", "direct",
        "--workspace", "/absolute/path/to/project"
      ]
    }
  }
}
```

The three tools are `read_file`, `list_dir` and `grep_search`. Direct mode uses compact output and balanced read-ahead of at most one source file up to 128 KiB at a time. Append `--prefetch off` for a control. The [six-call replay](docs/DIRECT_MCP.md) predicted three files totaling 101 bytes. Two were reused and one was unused. Both runs returned identical tool text. Tool registration and requested results can still use model context. No account quota or end-to-end speed was measured.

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
