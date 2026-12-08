<p align="center">
  <img src="./assets/hero-banner.svg" width="100%" alt="foreshadow — Thinking-Stream Speculative Tool Execution & Copy-on-Write Shadow Dry-Run Runtime"/>
</p>

<div align="center">

🌐 **Official Website & Interactive Research Lab**: **[https://xingchenyd.github.io/foreshadow/](https://xingchenyd.github.io/foreshadow/)**

[![Official Website](https://img.shields.io/badge/Official_Website-Interactive_Lab-4D6BFE?style=flat-square)](https://xingchenyd.github.io/foreshadow/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.0.0-10B981?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Runtime Dependencies](https://img.shields.io/badge/Runtime_Dependencies-0-4D6BFE?style=flat-square)](#3-how-to-use-complete-guide)
[![Test Suite](https://img.shields.io/badge/Tests-22%2F22_Passing-10B981?style=flat-square)](./docs/TEST_REPORT.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-475569?style=flat-square)](./LICENSE)

**English** | **[简体中文](./README.zh-CN.md)** · **[Formal Architecture & Proofs](./docs/ARCHITECTURE.md)** · **[Systems Audit & Regression Report](./docs/TEST_REPORT.md)**

</div>

---

## 1. What is `foreshadow` & Why It Exists

Reasoning-first coding agents (**DeepSeek-R1 / V3.2** via `dsh`, **`mu`**, **Claude Code**, **Cline**, **Cursor**, **OpenHands**) stream internal reasoning tokens (`<think>...</think>`, `delta.reasoning_content`, `thinking_delta`, or OpenAI Responses API reasoning summaries) for **1.5–12 seconds per turn** *before* emitting a structured tool call.

In conventional agent harnesses, this creates two fundamental systems bottlenecks:

1. **The Serial Thinking-to-Tool Latency Bubble**: While the model reasons *"Let's inspect `verifySignature` inside `jwt.ts` around line 42 and run `npm test`"*, local CPU cores, filesystem caches, and test runners sit **100% idle**. Naive exact-key prefetchers fail in practice because LLMs reference shorthand filenames (`"jwt.ts"` instead of `"src/auth/jwt.ts"`, triggering bogus `ENOENT` disk storms) and subsequently request narrow line windows (`startLine: 36, endLine: 68`) that miss exact-match caches.
2. **The Unsafe Live-Shell Blast Radius**: Agents execute `npm test`, migration scripts, and hallucinated cleanup commands (`rm -rf`, `git reset --hard`, destructive codegen) directly against the developer's live working tree—exposing `process.env` secrets and risking irreversible workspace corruption or silent clobbering of concurrent human edits.

<p align="center">
  <img src="./assets/dualpipe-timeline.svg" width="100%" alt="Figure 2: DualPipe-Inspired Thinking-Stream Speculative Overlap Timeline"/>
</p>
<p align="center">
  <sub><strong>Figure 2 — DualPipe-Inspired Reasoning &amp; I/O Overlap:</strong> Rather than idling during SSE token generation, <code>foreshadow</code> wire-taps reasoning chunks with 0ms buffering delay, grounds workspace symbols via an in-memory Trie, and overlaps wide <code>SWAN</code> prefetches and isolated CoW shadow test runs underneath the thinking stream.</sub>
</p>

**`foreshadow`** eliminates both bottlenecks in a **zero-runtime-dependency Node.js 22 systems runtime**:

- **Speculate Wide While Thinking, Answer Narrow in `<0.2ms` (`SWAN`)**: Taps live SSE reasoning chunks across all 4 major 2026 streaming formats, grounds filenames & exported symbols against a **Workspace Path & Symbol Trie** (`0` bogus `ENOENT`s), dispatches *wide* superset operations (`W`), and resolves *narrow* tool calls (`N`) losslessly via mathematical projection `Π(W, N)` or **In-Flight Promise Coalescing**.
- **Dry-Run Every Command in `12.55ms` Copy-on-Write Shadow Workspaces**: Clones tracked source files via `COPYFILE_FICLONE` + guarded read-only dependency junctions (`air-gapped` automatically on destructive commands), scrubs secret env vars, computes **SHA-256 Merkle Deltas** and a **5-Dimension Blast-Radius Receipt**, and promotes verified mutations via **Two-Phase Optimistic Concurrency Control (`commitShadow`)**.

### Comparison vs. December 2026 Prior Art

| System / Paper | Primary Scope | 4-Format Split-Safe SSE Thinking Tap | Workspace Path + Symbol Trie | Formal `W ⊇ N` SWAN Lattice | In-Flight Promise Coalescing | Cross-Platform CoW Shadow + 5D Receipt | Two-Phase OCC Host Conflict Check |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`foreshadow` (This Project)** | **Dual-Mode SSE Proxy + MCP Speculative & CoW Shadow Runtime** | **All 4 formats (1-byte split-safe)** | **Yes (Path + Exported Symbols)** | **4 Ops (`read`, `list`, `grep`, `verify`)** | **Yes (+ Mid-Flight Gen Invalidation)** | **Win32 + POSIX (`FICLONE` + Air-Gap)** | **Yes (SHA-256 MVCC)** |
| **SWAN** (`arXiv:2612.00940`, Dec 2026) | Theoretical wide-prefetch / narrow-projection paper | Paper formulation | No symbol Trie | Read / Grep algebra | Theoretical | None | None |
| **AgentFS** (Turso) | SQLite / FUSE virtualized agent filesystem | No | No | No | No | Virtual FS (Linux FUSE / SQLite) | Partial |
| **Shadowbox** | Linux container/namespace command sandbox | No | No | No | No | Linux-only `overlayfs` | No |
| **PASTE** | Post-turn predictive tool prefetching | No (post-tool only) | No | Exact-key cache only | No | No | No |
| **SPORK** | Forked speculative process execution | Partial | No | Exact-match only | POSIX `fork()` only | POSIX-only (no Windows) | No |
| **`speculative-tools`** | Prototype exact-match tool cache wrapper | Single format | No (high `ENOENT` rate) | No (`startLine` mismatch = miss) | No | No | No |

---

## 2. How It Works (Core Architecture, `SWAN` Lattice & Two-Phase MVCC)

<p align="center">
  <img src="./assets/swan-and-occ-blueprint.svg" width="100%" alt="Figure 3: Formal SWAN Containment Lattice and Two-Phase MVCC Shadow Commit Blueprint"/>
</p>
<p align="center">
  <sub><strong>Figure 3 — Architectural Blueprint:</strong> Formal <code>SWAN</code> containment projection operators (left) ensure byte-for-byte observational equivalence <code>Π(Exec(W, Σ_g), N) ≡ Exec(N, Σ_g)</code>, while the Hybrid CoW Shadow Engine (right) isolates shell side effects behind a cryptographic 5D Blast-Radius Receipt and Two-Phase SHA-256 MVCC commit gate.</sub>
</p>

```mermaid
flowchart LR
    subgraph Wire["Live LLM SSE Stream"]
        SSE["OpenAI / DeepSeek / Anthropic / Responses"]
    end

    subgraph Spec["1. Thinking-Token Speculator"]
        FSA["Split-Safe 4-Format Parser<br/>(KMP <think> Prefix FSA)"]
        Trie["Workspace Path & Symbol Trie<br/>(Zero-ENOENT Grounding)"]
        Markov["Online Markov Matrix<br/>P(tool_t+1 | tool_t)"]
    end

    subgraph SWAN["2. SWAN Containment Lattice"]
        Cache["Monotonic Gen + 50ms Racy-Git<br/>SHA-256 Freshness Guard"]
        Coalesce["In-Flight Promise Coalescer"]
        Proj["Lossless Narrow Projectors<br/>Π(W, N) -> <0.2ms"]
    end

    subgraph Shadow["3. Hybrid CoW Shadow Engine"]
        Snap["COPYFILE_FICLONE Snapshot<br/>+ Air-Gapped Junctions (12.5ms)"]
        Receipt["Secret Scrubber + Merkle Diff<br/>+ 5D Blast-Radius Receipt"]
        OCC["Two-Phase OCC commitShadow<br/>& 0-Trace rollbackShadow"]
    end

    SSE -->|"0ms pass-through"| Agent["Coding Agent (dsh / mu / Claude Code)"]
    SSE -.->|"Async microtask tap"| FSA --> Trie --> Markov
    Markov -->|"Wide W"| Coalesce --> Cache
    Agent -->|"Narrow MCP Call N"| Cache -->|"W ⊇ N"| Proj --> Agent
    Agent -->|"shadow_exec"| Snap --> Receipt --> OCC
    OCC -.->|"workspaceGeneration++"| Cache
```

### Four Deep Systems Pillars

1. **Split-Safe 4-Format Reasoning Speculator & Workspace Trie (`src/speculator/`)**:
   - Parses DeepSeek/OpenAI `delta.reasoning_content`, inline `<think>...</think>` tags (via a KMP prefix finite-state automaton immune to arbitrary 1–3 byte TCP splits such as `"<th"`, `"ink>"`, `"</thi"`, `"nk>"`, interior `<` comparison operators, and split multi-byte UTF-8 buffers), Anthropic `thinking_delta`, and OpenAI Responses reasoning deltas.
   - Grounds bare filenames (`"jwt.ts"` -> `"src/auth/jwt.ts"`), exported symbols (`"verifySignature"` -> `"src/auth/jwt.ts"`), and single-edit typos (`"invoic.ts"` -> `"src/billing/invoice.ts"`) against the live workspace index while filtering out hallucinated paths with **zero bogus `ENOENT` calls**.
   - Updates an **Online Dirichlet-Smoothed Markov Action-Transition Predictor** (`grep_search -> read_file(topMatches) -> write_file -> verify_cmd`).
2. **Formal `SWAN` Containment Lattice & In-Flight Promise Coalescer (`src/containment/`)**:
   - **`read_file`**: Wide `Read(p, 1..∞)` partitions bytes via `/[^\n]*\n|[^\n]+/g` and slices `[startLine, endLine]` preserving exact `CRLF`/`LF` terminators, UTF-8 byte counts, and `totalLines`. Normalizes Windows `\` and POSIX `/` to canonical cache keys.
   - **`list_dir`**: Wide recursive `ListDir(d_W, k_W)` projects any shallow or nested subtree `(d_N, k_N)` via prefix rebasing and depth clamping.
   - **`grep_search`**: Any untruncated wide literal grep (`W.isTruncated === false`, e.g. `"verify"`) projects exact narrow searches (`"verifySignature"`, `path: "src/auth"`, `includeGlob: "*.ts"`, `caseSensitive: true`). Truncated wide greps automatically refuse unsound subsumption.
   - **In-Flight Coalescing & Dual Anti-Staleness**: Narrow requests arriving while `W` is 110ms into a 180ms run attach directly to `W.promise` (`executions === 1`). Any `write_file` or `commitShadow` increments `workspaceGeneration++` (evicting completed entries and flagging mid-flight tasks `invalidated = true`), while a **50ms Racy-Git SHA-256 disk check** catches external out-of-band editor saves—even same-millisecond equal-byte-length overwrites.
3. **Hybrid Copy-on-Write (CoW) Shadow Workspace & 5D Blast-Radius Engine (`src/shadow/`)**:
   - Clones tracked workspace files in **`12.55ms` average** using `fs.constants.COPYFILE_FICLONE` while mounting heavy dependencies (`node_modules`, `.venv`) via read-only OS junctions—automatically switching to **100% air-gapped dependency isolation** whenever `DESTRUCTIVE_HIGH_RISK` patterns (`rm -rf`, `rmSync`, `rmdir /s`, `git reset --hard`, `DROP TABLE`) are detected.
   - Strips sensitive environment variables (`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `AWS_*`, `OPENAI_*`, `ANTHROPIC_*`, `DATABASE_URL`) and reaps hung process trees (`taskkill /T /F` on Windows, `-PGID SIGKILL` on POSIX) with zero leaked temp directories.
   - Emits a **5-Dimension Blast-Radius Receipt** (Filesystem Merkle Delta & Myers Unified Diffs, Command Risk Tier, Environment Isolation, Execution Telemetry, Commit Safety) and enforces **Two-Phase OCC `commitShadow`** (verifying host SHA-256 hashes haven't diverged due to concurrent human edits before journaled atomic rename promotion).
4. **Dual-Mode Wire-Tap SSE Proxy + JSON-RPC 2.0 MCP Server (`src/proxy/`, `src/mcp/`)**:
   - Transparent HTTP/HTTPS SSE proxy + 9-tool stdio MCP server (`read_file`, `list_dir`, `grep_search`, `write_file`, `shadow_exec`, `preview_blast_radius`, `commit_shadow`, `rollback_shadow`, `foreshadow_metrics`) supporting both NDJSON and `Content-Length` framing.

---

## 3. How to Use (Complete Guide)

### 3.1 Installation & 5-Second Local Benchmark

Requires **Node.js ≥ 22.0.0** (zero runtime npm dependencies):

```bash
git clone https://github.com/xingchenyd/foreshadow.git
cd foreshadow
npm install
npm run build

# Run the deterministic multi-turn coding agent benchmark:
node dist/cli.js bench

# Run all 22 unit, integration, and adversarial regression tests:
npm test
```

### 3.2 CLI Commands

```bash
# 1. Start the Zero-Buffering Streaming LLM Proxy (OpenAI / DeepSeek / Anthropic)
foreshadow proxy --port 8787 --upstream https://api.deepseek.com --workspace . --verify-cmd "npm test"

# 2. Start the JSON-RPC 2.0 Stdio MCP Tool Server
foreshadow mcp --workspace . --verify-cmd "npm test"

# 3. Execute a command inside an isolated CoW Shadow Workspace and inspect its Blast-Radius Receipt
foreshadow exec "npm test" --workspace . --json

# 4. Execute and atomically promote changes ONLY if exitCode === 0, non-destructive, and 0 host conflicts
foreshadow exec "node scripts/codemod.mjs" --workspace . --commit

# 5. Run the multi-turn Serial vs. Foreshadow benchmark (add --json for machine-readable telemetry)
foreshadow bench
```

### 3.3 Drop-In Agent Configuration Snippets

#### Claude Code (`.mcp.json` or CLI)
```bash
claude mcp add foreshadow -- node /absolute/path/to/foreshadow/dist/cli.js mcp --workspace . --verify-cmd "npm test"
```

#### DeepSeek Harness (`dsh`) — Dual Proxy + MCP Mode (`~/.dsh/config.json`)
```json
{
  "apiBaseUrl": "http://127.0.0.1:8787/v1",
  "model": "deepseek-reasoner",
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": ["/absolute/path/to/foreshadow/dist/cli.js", "mcp", "--workspace", ".", "--verify-cmd", "npm test"]
    }
  }
}
```

#### `mu` Coding Agent (`.mu/settings.json`)
```json
{
  "provider": {
    "baseURL": "http://127.0.0.1:8787/v1",
    "streaming": true
  },
  "mcp": {
    "foreshadow": {
      "command": "node",
      "args": ["/absolute/path/to/foreshadow/dist/cli.js", "mcp", "--workspace", "."]
    }
  }
}
```

#### Cline / Cursor (`.cursor/mcp.json` / `cline_mcp_settings.json`)
```json
{
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": [
        "/absolute/path/to/foreshadow/dist/cli.js",
        "mcp",
        "--workspace",
        "${workspaceFolder}",
        "--verify-cmd",
        "npm test"
      ]
    }
  }
}
```

### 3.4 Programmatic TypeScript SDK API

```typescript
import { ForeshadowRuntime } from 'foreshadow';

const runtime = new ForeshadowRuntime({
  workspaceRoot: process.cwd(),
  maxConcurrentSpeculations: 4,
  defaultVerifyCommand: 'npm test',
});

// 1. Feed live fragmented SSE or inline <think> chunks while the model reasons
runtime.ingestReasoningChunk('turn-1', '<th');
runtime.ingestReasoningChunk('turn-1', 'ink>Inspect `verifySignature` in `jwt.ts` around line 40</thi');
runtime.ingestReasoningChunk('turn-1', 'nk>');
runtime.flushReasoningStream('turn-1');

// 2. Narrow read resolves in <0.2ms from the SWAN wide buffer (or coalesces mid-flight)
const slice = await runtime.readFile('src/auth/jwt.ts', 35, 60);
console.log(slice.source, slice.waitMs, slice.result.lineEnding);

// 3. Dry-run a shell command in an isolated CoW Shadow Workspace
const { result: receipt } = await runtime.shadowExec({
  command: 'node scripts/migrate.mjs && npm test',
  keepAlive: true,
});

if (receipt.commitSafety.canAutoCommit) {
  const commit = await runtime.commitShadow(receipt.shadowId);
  console.log('Committed cleanly?', commit.committed, 'Conflicts:', commit.conflicts);
} else {
  await runtime.rollbackShadow(receipt.shadowId);
}

await runtime.close();
```

### 3.5 Configuration Reference

| Flag / Option | CLI / SDK | Default | Description |
| :--- | :---: | :---: | :--- |
| `--workspace` / `workspaceRoot` | Both | `process.cwd()` | Root workspace directory enforced by `PathGuard` containment |
| `--port` / `port` | Proxy | `8787` (`0` ephemeral supported) | Local bind port for the zero-buffering HTTP/SSE proxy |
| `--host` / `host` | Proxy | `127.0.0.1` | Local bind address for the SSE proxy |
| `--upstream` / `upstreamBaseUrl` | Proxy | `FORESHADOW_UPSTREAM_URL` or `https://api.openai.com` | Target OpenAI / DeepSeek / Anthropic / Responses API origin |
| `--verify-cmd` / `defaultVerifyCommand` | Both | `undefined` | Default test command speculatively pre-run in CoW shadow on verification intent |
| `maxConcurrentSpeculations` | SDK | `4` | Maximum concurrent background SWAN prefetch / shadow workers |
| `timeoutMs` | `shadow_exec` | `30000` | Subprocess timeout before process-tree termination & temp cleanup |

---

## 4. Real Benchmark & Regression Test Results

<p align="center">
  <img src="./assets/benchmark-latency.svg" width="100%" alt="Figure 1: Multi-Turn Tool Wait Latency, SWAN Resolution Breakdown, and Sandbox Setup Overhead"/>
</p>
<p align="center">
  <sub><strong>Figure 1 — Empirical Performance &amp; Isolation Overhead:</strong> Measured via <code>node dist/cli.js bench</code> on Node.js v22.17.0 (<code>win32-x64</code>, 25-file ESM repository). <code>foreshadow</code> cuts cumulative synchronous tool wait from <code>504.62 ms</code> to <code>56.15 ms</code> (<code>8.99×</code> speedup) with a <code>12.55 ms</code> CoW shadow snapshot overhead.</sub>
</p>

| Benchmark Turn / Metric | Baseline Serial Agent | `foreshadow` Runtime | Measured Improvement |
| :--- | :---: | :---: | :---: |
| **Total Blocking Tool Wait Time** | `504.62 ms` | **`56.15 ms`** | **`-448.47 ms` (`-88.87%` wait · `8.99×` faster)** |
| **Turn 1: Dir Layout + Narrow Grep + 3 Line Slices** | `148.28 ms` | **`3.47 ms`** | **`5/5` SWAN Completed Hits (`-97.7%`)** |
| **Turn 2: Apply Bugfix + CoW Shadow `node --test`** | `171.36 ms` | **`50.58 ms`** | **In-Flight Promise Coalesced (`-70.5%`)** |
| **Turn 3: Router Audit Slice + Re-Verification** | `184.98 ms` | **`2.10 ms`** | **Merkle-Pinned `verify_cmd` Hit (`-98.9%`)** |
| **Turn 4: Hallucinated Destructive `rm -rf src/auth`** | **Host Corrupted (`src/auth` wiped)** | **`100.0%` Host Preserved** | **Merkle `fd1a4f44... == fd1a4f44...`** |
| **SWAN Containment Hit Rate** | `0.0%` | **`100.0%`** | `7` completed hits + `1` mid-flight coalesced |
| **CoW Shadow Snapshot Creation Overhead** | N/A | **`12.55 ms`** | `< 15 ms` target · `0` bogus `ENOENT`s |

### Adversarial Systems Audit (`22 / 22` Automated Tests Passing)

All 5 automated suites (`speculator`, `containment`, `shadow`, `integration`, and 9-case `regression`) pass in `1.25s` via `npm test`:
- **Split `<think>` / `</think>` Tag Fragmentation**: 1–3 byte tag splits + interior `<` / `</` operators + mid-UTF-8 buffer boundaries
- **Write-After-Prefetch & Mid-Flight Invalidation**: `gen=1 -> gen=2` cache eviction + mid-flight `task.invalidated` re-resolution
- **Multi-Waiter In-Flight Coalescing**: Concurrent narrow slices coalesce onto `executions === 1`
- **Path Traversal Containment**: Rejects `../../`, `..\..`, cross-drive paths, and `\0` null bytes via `PathContainmentError`
- **Windows `CRLF` & Slash Unification**: `src\auth\jwt.ts` and `src/auth/jwt.ts` hit identical cache entries with exact `\r\n` preservation
- **Two-Phase MVCC Conflict Detection**: Detects concurrent human edits (`HOST_MODIFIED_SINCE_SNAPSHOT`) on `commitShadow()`
- **Process-Tree Timeout Reaper**: Force-reaps hung trees (`taskkill /T /F` / `-PGID`) with zero leaked temp directories
- **50ms Racy-Git SHA-256 Freshness Guard**: Detects same-millisecond equal-byte-length external disk overwrites
- **Air-Gapped Dependency Junctions**: Protects host `node_modules` even under destructive `require('fs').rmSync('.', { recursive: true })`

---

## 5. Citation

```bibtex
@software{foreshadow2026,
  author       = {xingchenyd},
  title        = {foreshadow: Thinking-Stream Speculative Tool Execution (SWAN) and Copy-on-Write Shadow Dry-Run Runtime for AI Coding Agents},
  year         = {2026},
  url          = {https://github.com/xingchenyd/foreshadow},
  note         = {Live Research Lab: https://xingchenyd.github.io/foreshadow/}
}
```

## License

Released under the [MIT License](./LICENSE).
