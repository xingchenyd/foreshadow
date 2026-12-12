> **Historical v1.0 notes.** For current behavior see the [v1.1 guide](../README.md), [paired timings](REAL_WORLD_EVAL.md) and [context measurement](TOKEN_BUDGET.md). The earlier scripted timings and isolation descriptions are not production guarantees.

# Foreshadow Comprehensive Verification & Test Plan

## 1. Verification Philosophy & Environment Constraints

`foreshadow` is systems infrastructure sitting directly in the critical path of LLM token streams, filesystem reads/writes, and shell command execution. Every guarantee—lossless `SWAN` projection equivalence, zero stale cache reads, in-flight Promise coalescing, secret scrubbing, path traversal containment, optimistic concurrency conflict detection, and zero leaked temp directories—must be proven via deterministic automated tests using Node 22's built-in `node:test` and `node:assert/strict`.

### Parallel Execution & Ephemeral Isolation Rules
- **Ephemeral Ports Only**: Every HTTP/SSE test server and `ForeshadowProxy` binds strictly to `127.0.0.1:0` (`server.listen(0)`), reading the OS-assigned port from `server.address()`. Zero hardcoded ports.
- **Isolated Temp Workspaces**: Every test creates its own isolated workspace via `fs.mkdtemp(path.join(os.tmpdir(), 'foreshadow-test-'))` and cleans up in `try { ... } finally { ... }`.
- **Zero External Network Calls**: All upstream LLM SSE endpoints (`OpenAI`, `DeepSeek`, `Anthropic`, `Responses API`) are simulated via local ephemeral HTTP servers streaming authentic chunked SSE frames.

---

## 2. Test Suite Matrix

### Suite 1: `tests/speculator.test.ts` — Streaming Speculator, Workspace Trie & Markov Predictor
1. **Format 1 (`delta.reasoning_content`)**: Parses DeepSeek / OpenAI-compatible SSE chunks and extracts file/symbol references.
2. **Format 2 (Inline `<think>...</think>`)**: Extracts reasoning strictly inside `<think>` tags while ignoring regular assistant output outside `<think>`.
3. **Format 3 (Anthropic `thinking_delta`)**: Parses `content_block_delta` SSE events with `delta.type === "thinking_delta"`.
4. **Format 4 (OpenAI Responses API)**: Parses `response.reasoning_summary_text.delta` and `response.reasoning_text.delta` SSE streams.
5. **Workspace Path & Symbol Trie Grounding**:
   - Resolves bare basename `"jwt.ts"` -> `"src/auth/jwt.ts"`.
   - Resolves suffix `"auth/jwt.ts"` -> `"src/auth/jwt.ts"`.
   - Resolves exported symbol `"verifySignature"` -> `"src/auth/jwt.ts"`.
   - Resolves single-edit typo `"jwtt.ts"` or `"sessionn.ts"` -> `"src/auth/session.ts"` via bounded fuzzy matching when unambiguous.
   - Rejects hallucinated non-existent files (`"nonexistent_xyz.ts"`) with **zero `ENOENT` filesystem attempts**.
6. **Online Markov Action-Transition Predictor**:
   - Prior distribution ranks `read_file` highest after `grep_search` and `verify_cmd` highest after `write_file`.
   - Online `observe()` updates posterior probabilities monotonically toward observed agent workflows.

### Suite 2: `tests/containment.test.ts` — SWAN Lattice, Lossless Projections & Coalescing
1. **Byte-for-Byte Equivalence of `read_file` Projections**:
   - Wide `read_file(path, 1, Infinity)` projected onto `[1, 1]`, `[1, 15]`, `[12, 34]`, `[40, 9999]` equals direct uncached `read_file` across `LF`, `CRLF`, trailing-newline, no-trailing-newline, Unicode UTF-8, and empty files.
2. **Byte-for-Byte Equivalence of `list_dir` Projections**:
   - Wide recursive root listing (`""`, `maxDepth: 10`) projected onto `("src", maxDepth: 1)` and `("src/auth", maxDepth: 2)` matches direct uncached `list_dir` identically.
3. **Byte-for-Byte Equivalence of `grep_search` Projections**:
   - Untruncated wide literal search `("verify", root, caseSensitive: false)` projected onto narrow `("verifySignature", "src/auth", caseSensitive: true, includeGlob: "*.ts", maxResults: 5)` matches direct uncached `grep_search` identically.
   - Truncated wide search (`isTruncated: true`) refuses unsound subsumption and falls back cleanly to direct execution.
4. **Generation & External Disk Freshness Invalidation**:
   - In-runtime `write_file` bumps `workspaceGeneration` and invalidates cached wide buffers.
   - Out-of-band `fs.writeFileSync` directly on disk triggers `(mtimeMs, size)` freshness eviction so stale bytes are never returned.
5. **In-Flight Promise Coalescing Latency & Single-Execution Proof**:
   - Slow wide operation (e.g. 140ms) started at `t=0`; narrow request arriving at `t=60ms` attaches to the in-flight Promise, resolves at `~140ms` (`~80ms` wait instead of `140ms`), and triggers only 1 underlying execution.

### Suite 3: `tests/shadow.test.ts` — CoW Shadow Engine, Blast-Radius Receipt & Atomic Commit
1. **CoW Isolation**: Mutations, file creations, and file deletions inside `shadow_exec` leave host workspace 100% untouched prior to commit.
2. **Secret Environment Scrubbing**: `OPENAI_API_KEY`, `AWS_SECRET_ACCESS_KEY`, `GITHUB_TOKEN`, `DATABASE_URL`, and `CUSTOM_AUTH_PASSWORD` are stripped from child `process.env` and listed in `receipt.environmentIsolation.scrubbedEnvKeys`.
3. **Blast-Radius Receipt Accuracy**: Verifies exact SHA-256 Merkle root before/after, `created`, `modified` (with accurate unified diff and `+/-` line counts), `deleted`, and `RiskTier` classification (`VERIFY_SAFE`, `MUTATING_WRITE`, `DESTRUCTIVE_HIGH_RISK`).
4. **Atomic `commitShadow` & `rollbackShadow`**:
   - `rollbackShadow` removes shadow workspace cleanly with zero host mutations.
   - `commitShadow` promotes `created`, `modified`, and `deleted` deltas atomically to host, bumps `workspaceGeneration`, and updates `WorkspaceTrie`.

### Suite 4: `tests/integration.test.ts` — Live SSE Proxy + MCP Server End-to-End
1. Spins up a mock upstream SSE LLM server (`port: 0`), `ForeshadowProxy` (`port: 0`), and `ForeshadowMcpServer` sharing one `ForeshadowRuntime` over a real multi-file project workspace.
2. Streams chunked SSE `<think>` / `reasoning_content` tokens through the proxy to a downstream client, verifies chunks arrive unbuffered while speculative wide prefetches populate the SWAN cache in the background.
3. Invokes JSON-RPC 2.0 MCP tools (`tools/list`, `read_file`, `list_dir`, `grep_search`, `write_file`, `shadow_exec`, `preview_blast_radius`, `commit_shadow`, `rollback_shadow`, `foreshadow_metrics`) and verifies cache hits, isolated dry-run test execution, destructive command interception, and metrics accounting.

### Suite 5: `tests/regression.test.ts` — Adversarial Systems Audit & Hardened Edge Cases
Locks down at least 7 subtle systems/cross-platform hazards:
1. **Split `<think>` / `</think>` Tag Fragmentation Across 1–3 Byte Boundaries** (including interior `<` operators like `a < b` and `</thi` + `nk>`).
2. **Write-After-Prefetch & Mid-Flight Write Cache Invalidation** (`gen=1` cached or mid-flight wide read invalidated by `write_file` at `gen=2` never serves stale `gen=1` bytes).
3. **Concurrent Multi-Waiter In-Flight Coalescing** (multiple narrow requests arriving while one slow wide read is mid-flight coalesce onto `executions === 1`).
4. **Path Traversal Containment Escape (`../../`, `..\..`, absolute outside paths, null bytes)** rejected with `PathContainmentError` before touching disk or cache.
5. **Windows `CRLF` vs `LF` & Backslash/Forward-Slash Canonical Normalization** (`src\auth\jwt.ts` and `src/auth/jwt.ts` hit the identical cache entry; `CRLF` line slicing preserves `\r\n` boundaries without off-by-one drift).
6. **Optimistic Concurrency Conflict on `commitShadow()`** (concurrent human edit to `a.ts` on host after shadow snapshot is detected via SHA-256 mismatch and rejected without clobbering the human's edit).
7. **Subprocess Timeout Tree Kill & Zero Leaked Temp Directories** (`node -e "setInterval(()=>{},1000)"` killed cleanly on timeout via process-tree reaper with zero leftover `foreshadow-shadow-*` directories).
8. **Destructive `rm -rf` Air-Gap Protection with Host Dependency Junctions** (verifies host `node_modules` files survive untouched even when a destructive recursive delete executes inside a shadow workspace).

---

## 3. Quantitative Benchmark Targets (`foreshadow bench`)

- **Tool Wait Latency Reduction**: $\ge 55\%$ wall-clock tool wait time reduction vs. serial agent execution across a realistic multi-turn coding trace.
- **SWAN Narrow Projection Speed**: $< 1\text{ms}$ per cached narrow `read_file` / `list_dir` / `grep_search` projection.
- **CoW Shadow Snapshot Creation**: $< 15\text{ms}$ overhead on a 25-file project workspace with linked `node_modules`.
- **Host Workspace Integrity**: $100.0\%$ cryptographic SHA-256 Merkle root preservation across intercepted broken patches and destructive `rm -rf` executions.
