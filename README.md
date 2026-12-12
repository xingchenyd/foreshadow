<p align="center">
  <img src="./assets/hero-banner.svg" width="100%" alt="foreshadow · Local tool prefetch and shadow workspaces"/>
</p>

[Website](https://xingchenyd.github.io/foreshadow/) · [v1.1.0](https://github.com/xingchenyd/foreshadow/releases/tag/v1.1.0) · [English](README.md) · [简体中文](README.zh-CN.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow · local prefetch for coding agents

If a supported model stream mentions `orders.ts`, Foreshadow can read the file before the agent asks for lines 10–20. The tool returns that slice, reuses pending work or falls back to a normal read. No prediction model, model key or npm runtime dependency is needed for the local predictor. The client still pays for its own model calls.

**In v1.1, use `serve` for a shared cache.** It runs an HTTP streaming proxy and a stdio MCP server on a single runtime. Two independent `proxy` and `mcp` processes have separate caches. The [CLI integration test](tests/serve.test.ts) checks that a first read hits after a prediction and reads directly when prediction is off.

## Connect a client

Use Node.js 22 or newer.

```bash
git clone https://github.com/xingchenyd/foreshadow.git
cd foreshadow
npm ci
npm run build
node dist/cli.js --help
```

Have your MCP host launch this process. Use absolute paths, your normal provider origin and a free local port. Keep stdin open. In the same client, route its streaming model endpoint to `http://127.0.0.1:8787/v1` for a provider using `/v1`, and enable Foreshadow's tools. Avoid duplicating the base path. The JSON illustrates one common host format.

```json
{
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": [
        "/absolute/path/to/foreshadow/dist/cli.js", "serve",
        "--workspace", "/absolute/path/to/project",
        "--upstream", "https://api.openai.com", "--port", "8787",
        "--prefetch", "balanced", "--tools", "read-only", "--output", "compact"
      ]
    }
  }
}
```

The client must support both a configurable endpoint and stdio MCP for this route. Only signals actually exposed in SSE can drive stream-based prediction. Registering MCP alone gives access to tools without connecting the provider stream. See [real upstream usage counters](docs/USAGE.md).

| Option | Behavior |
| --- | --- |
| `--prefetch balanced` | Default for `serve`. Up to four high-confidence files per stream, two concurrent jobs by default. Skips speculative whole-workspace lists and searches. |
| `--prefetch off` | No new predictions. Ordinary reuse of completed tool results remains available. |
| `--prefetch full` | Adds broad directory, search and follow-up predictions. Default for the SDK and standalone `proxy` and `mcp`. |
| `--tools read-only` | Exposes only `read_file`, `list_dir`, `grep_search` and disables command prefetch. Default `all` enables the nine-tool manifest. |
| `--output compact` | Sends minified tool text, using columns for repeated entries. Keeps full MCP structured content. Default `full` includes telemetry in the text. |
| `--verify-cmd` | In all-tools mode, only the exact configured command, mentioned in backticks, is eligible for prefetch. Omit to disable it. |

## Token budget and performance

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
