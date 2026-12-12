> **Historical v1.0 notes.** For current behavior see the [v1.1 guide](../README.md), [paired timings](REAL_WORLD_EVAL.md) and [context measurement](TOKEN_BUDGET.md). The earlier scripted timings and isolation descriptions are not production guarantees.

# Foreshadow Architecture & Formal Specification

> **Thinking-Stream Speculative Tool Execution (`SWAN` Wide-Prefetch) & Copy-on-Write Shadow Dry-Run Runtime for AI Coding Agents**

---

## 1. Executive Summary & Systems Motivation

Modern reasoning-capable coding agents (DeepSeek-R1/V3.2 via `dsh`, `mu`, Claude Code, Cline, OpenHands) spend **1.5s–12s per turn** streaming internal reasoning tokens (`<think>...</think>`, `delta.reasoning_content`, `thinking_delta`, or OpenAI Responses API reasoning summaries) *before* emitting a structured tool call. During this entire thinking window, the host CPU, filesystem cache, and test runner sit **100% idle**. Once the model finally finishes generating its tool call JSON, the agent blocks synchronously on serial filesystem searches, narrow line-window reads, or multi-second test invocations—and worse, executes arbitrary shell commands directly on the user's live working tree.

**`foreshadow`** eliminates both bottlenecks in a single zero-dependency Node.js 22 systems runtime:

1. **Temporal Hiding via Thinking-Stream Speculation (`SWAN` Wide-Prefetch)**: While reasoning tokens stream over SSE, `foreshadow` parses fragmented chunks across arbitrary byte boundaries, grounds mentioned filenames and exported symbols against an in-memory **Workspace Path & Symbol Trie** (preventing bogus `ENOENT` prefetches), predicts upcoming tool transitions via an **Online Markov Action-Transition Matrix**, and dispatches *wide* speculative operations (`W`).
2. **Lossless Narrow Answering & In-Flight Coalescing**: When the agent emits a *narrow* tool call (`N`, such as `read_file("src/auth/jwt.ts", 36, 85)` or `grep_search("verifySignature", "src/auth")`), `foreshadow` proves `W ⊇ N` in its **SWAN Containment Lattice** (`arXiv:2612.00940`) and either slices the answer in `<0.2ms` via a lossless projection operator `project(W, N)` or coalesces directly onto `W`'s in-flight Promise if `W` is still mid-execution.
3. **Spatial Isolation via Hybrid Copy-on-Write (CoW) Shadow Workspaces**: Shell verification (`npm test`, `tsc`) and risky mutations execute inside `<15ms` ephemeral CoW snapshots (`COPYFILE_FICLONE` + read-only dependency junctions with air-gap fallback for destructive commands), producing cryptographic **Merkle SHA-256 Deltas** and a **5-Dimension Blast-Radius Receipt** with conflict-checked two-phase atomic commit (`commitShadow`) and instant zero-trace rollback (`rollbackShadow`).

---

## 2. December 2026 Prior-Art Comparison Matrix

| System / Paper | Primary Scope | Thinking-Stream SSE Speculation | Workspace Trie Grounding | Formal `W ⊇ N` SWAN Lattice | In-Flight Promise Coalescing | Cross-Platform CoW Shadow + Merkle Receipt | Two-Phase OCC Conflict Check |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **AgentFS** (Turso, 2025–2026) | SQLite/FUSE virtualized agent filesystem | No | No | No | No | Virtual FS (Linux FUSE / SQLite) | Partial |
| **Shadowbox** (2026) | Linux container/namespace command sandbox | No | No | No | No | Linux-only overlayfs | No |
| **PASTE** (2026) | Post-turn predictive tool prefetching | No (post-tool only) | No | Exact-key cache only | No | No | No |
| **SPORK** (2026) | Forked speculative process execution | Partial | No | Exact-match only | Partial | POSIX `fork()` only (no Windows) | No |
| **SWAN** (`arXiv:2612.00940`, Dec 2026) | Theoretical wide-speculation / narrow-projection framework | Paper formulation | No symbol Trie | Yes (Read/Grep algebra) | Theoretical | No shadow workspace engine | No |
| **`speculative-tools`** (OSS prototype) | Toy exact-match tool cache wrapper | Single format | No (high `ENOENT` rate) | No (`startLine` mismatch = miss) | No | No | No |
| **`foreshadow` (This Project)** | **Production Dual-Mode Proxy + MCP Speculative & CoW Shadow Runtime** | **All 4 SSE formats (1-byte split-safe)** | **Path + Exported Symbol Trie** | **Full 4-Op SWAN Lattice (`read`, `list`, `grep`, `verify`)** | **Yes (mid-flight attach + gen-invalidation)** | **Win32 + POSIX CoW (`FICLONE` + safe junctions + 5D Receipt)** | **Yes (SHA-256 MVCC host conflict check)** |

---

## 3. System Architecture & Parallel Execution Timeline

### 3.1 Component Topology

```mermaid
flowchart TB
    subgraph Upstream["LLM Streaming APIs (OpenAI / DeepSeek / Anthropic / Responses)"]
        LLM["Live SSE Token Stream"]
    end

    subgraph ProxyLayer["Dual-Mode Ingestion & Tool Interface"]
        SSEProxy["Zero-Buffering HTTP/SSE Wire-Tap Proxy<br/>(src/proxy/sse-proxy.ts)"]
        MCPServer["JSON-RPC 2.0 Stdio MCP Server<br/>(src/mcp/mcp-server.ts)"]
    end

    subgraph SpeculatorEngine["Pillar 1: Thinking-Token Speculator (src/speculator/)"]
        Parser["4-Format Split-Safe Stream Parser<br/>(KMP Tag Prefix FSA)"]
        Trie["Workspace Path & Symbol Trie<br/>(Zero-ENOENT Grounding)"]
        Markov["Online Markov Transition Matrix<br/>P(tool_t+1 | tool_t)"]
        Scheduler["Debounced Bounded-Budget Scheduler"]
    end

    subgraph ContainmentEngine["Pillar 2: SWAN Containment Lattice (src/containment/)"]
        Lattice["Monotonic Gen Counter + Freshness Guard<br/>(mtimeMs, size, sha256)"]
        Coalescer["In-Flight Promise Coalescer<br/>(Zero Duplicate Spawns)"]
        Projector["Lossless Narrow Projectors<br/>project(W, N) for read/list/grep/verify"]
    end

    subgraph ShadowEngine["Pillar 3: Hybrid CoW Shadow & Blast-Radius Engine (src/shadow/)"]
        Snapshot["CoW Cloner (COPYFILE_FICLONE)<br/>+ Guarded Dependency Junctions"]
        Scrubber["Secret Env Scrubber + Risk Classifier<br/>+ Process-Tree Timeout Reaper"]
        Merkle["SHA-256 Merkle Manifest & Unified Diff<br/>+ 5-Dimension Blast-Radius Receipt"]
        Committer["Two-Phase OCC Atomic Committer<br/>commitShadow / rollbackShadow"]
    end

    LLM -->|"Raw SSE chunks (0ms added delay)"| SSEProxy
    SSEProxy -->|"Downstream Agent (dsh / mu / Claude Code)"| MCPServer
    SSEProxy -.->|"Async microtask tap"| Parser
    Parser --> Scheduler
    Trie <--> Scheduler
    Markov <--> Scheduler
    Scheduler -->|"Dispatch Wide Task W"| Coalescer
    Coalescer --> Lattice
    Scheduler -->|"Speculative verify_cmd"| Snapshot
    MCPServer -->|"Narrow Request N"| Lattice
    Lattice -->|"W ⊇ N"| Projector
    MCPServer -->|"shadow_exec / commit / rollback"| ShadowEngine
    Snapshot --> Scrubber --> Merkle --> Committer
    Committer -.->|"workspaceGeneration++"| Lattice
    Committer -.->|"Incremental re-index"| Trie
```

### 3.2 Serial Agent vs. `foreshadow` Parallel Overlapped Timeline

```mermaid
sequenceDiagram
    participant LLM as LLM SSE Stream
    participant Proxy as Foreshadow Wire-Tap
    participant Lattice as SWAN Lattice & CoW Shadow
    participant Agent as Coding Agent (MCP Client)

    Note over LLM,Agent: Traditional Serial Baseline: Thinking (1200ms) -> Grep (85ms) -> Read x3 (90ms) -> Edit -> Test (420ms) = 595ms blocking tool wait
    LLM->>Proxy: SSE chunk: "<th" + "ink>Let's inspect verifySignature in jwt.ts..."
    Proxy->>Agent: Forward raw chunk immediately (0ms lag)
    Proxy--)Lattice: Ground "verifySignature" & "jwt.ts" -> src/auth/jwt.ts
    Lattice--)Lattice: Wide Prefetch W1: read_file("src/auth/jwt.ts", 1..∞) & W2: grep("verify", root)
    LLM->>Proxy: "</thi" + "nk>" + tool_call: grep_search("verifySignature", "src/auth")
    Proxy->>Agent: Forward tool_call
    Agent->>Lattice: MCP grep_search("verifySignature", "src/auth")
    Lattice-->>Agent: SWAN project(W2, N1) -> 0.1ms exact answer!
    Agent->>Lattice: MCP read_file("src/auth/jwt.ts", 36, 85)
    Lattice-->>Agent: SWAN project(W1, N2) -> 0.1ms exact CRLF/LF slice!
    Agent->>Lattice: MCP write_file("src/auth/jwt.ts", patched)
    Lattice--)Lattice: workspaceGeneration++ (gen 1 -> 2), invalidate src/auth/jwt.ts
    LLM->>Proxy: SSE reasoning_content: "Now run node --test to verify..."
    Proxy--)Lattice: Launch CoW Shadow W3: verify_cmd("node --test", manifestHash_gen2)
    Agent->>Lattice: MCP shadow_exec("node --test") (arrives 110ms into 180ms run)
    Lattice-->>Agent: In-Flight Coalesce onto W3 -> resolves in remaining 70ms with Blast-Radius Receipt!
```

---

## 4. Pillar 1: Workspace-Grounded Streaming Speculator (`src/speculator/`)

### 4.1 Split-Safe 4-Format Reasoning Stream Parser (`stream-parser.ts`)

Reasoning streams arrive over TCP/SSE chunked at arbitrary byte offsets (including mid-UTF-8 sequences, mid-SSE `data:` lines, and mid-`<think>` tags such as `"<th"`, `"ink>"`, `"..."`, `"</thi"`, `"nk>"`).

`ReasoningStreamParser` maintains two layered state machines:

1. **SSE Framing Accumulator**: Buffers partial lines across chunk boundaries until `\n`, parses `data: <json>` payloads (ignoring `[DONE]` and keep-alive comments), and also supports raw streaming text mode for direct chunk testing.
2. **KMP Prefix Finite-State Automaton for Inline `<think>...</think>`**:
   - Let $T_{\text{open}} = \texttt{"<think>"}$ and $T_{\text{close}} = \texttt{"</think>"}$.
   - State $s \in \{\text{OUTSIDE}, \text{INSIDE}\}$ with held tag-prefix buffer $B$.
   - In $\text{OUTSIDE}$, for each character $c$, let $X = B \mathbin{\Vert} c$:
     - If $X = T_{\text{open}}$, transition $s \leftarrow \text{INSIDE}, B \leftarrow \varepsilon$.
     - Else set $B \leftarrow \text{longestSuffixPrefix}(X, T_{\text{open}})$ (discarding non-thinking prefix bytes).
   - In $\text{INSIDE}$, for each character $c$, let $X = B \mathbin{\Vert} c$:
     - If $X = T_{\text{close}}$, transition $s \leftarrow \text{OUTSIDE}, B \leftarrow \varepsilon$ (emitting zero tag characters).
     - Else if $T_{\text{close}}.\text{startsWith}(X)$, hold $B \leftarrow X$.
     - Else let $S = \text{longestSuffixPrefix}(X, T_{\text{close}})$; emit $X[0 .. |X| - |S|)$ to the reasoning sink and retain $B \leftarrow S$.

**Invariant 1 (Split-Invariance Theorem)**: For any reasoning payload string $R$ without literal `"</think>"`, and *any* partition $P = (c_1, c_2, \dots, c_k)$ of $\texttt{"<think>"} \mathbin{\Vert} R \mathbin{\Vert} \texttt{"</think>"}$ down to 1-character chunks, the concatenation of emitted reasoning deltas equals $R$ identically, with zero tag leakage and zero dropped characters (even when $R$ contains literal `'<'` characters such as `if (a < b)`).

Simultaneously, structured JSON SSE chunks extract:
- **Format 1 (DeepSeek / OpenAI Chat)**: `choices[*].delta.reasoning_content` (and `delta.reasoning`)
- **Format 2 (Open-Weights Inline Tags)**: `choices[*].delta.content` routed through the `<think>` KMP FSA
- **Format 3 (Anthropic Messages)**: `type === "content_block_delta"` where `delta.type === "thinking_delta"` (`delta.thinking`)
- **Format 4 (OpenAI Responses API)**: `type === "response.reasoning_summary_text.delta"` or `"response.reasoning_text.delta"` (`delta`)

### 4.2 Workspace Path & Symbol Trie (`workspace-trie.ts`)

Unconstrained LLM filename extraction suffers from high hallucination and partial-name rates (e.g., `"jwt.ts"` instead of `"src/auth/jwt.ts"`, or mentioning symbol `"verifySignature"` without a filename). `WorkspaceTrie` eliminates bogus `ENOENT` prefetches by grounding every candidate token against an indexed workspace model:

- **Canonical Path Trie & Reverse Segment Suffix Map**: Maps `src/auth/jwt.ts`, `auth/jwt.ts`, `jwt.ts`, and stem `jwt` to canonical workspace-relative POSIX paths.
- **Lexical Exported Symbol Index**: Scans source files (`.ts`, `.tsx`, `.js`, `.mjs`, `.cjs`, `.py`, `.go`, `.rs`) for exported declarations (`export [async] function|class|const|let|interface|type|enum <Sym>`, Python top-level `def|class <Sym>`, Rust `pub fn|struct|enum <Sym>`) and maps `<Sym> -> Set<CanonicalPath>`.
- **Bounded Fuzzy Basename Fallback**: For tokens of length $\ge 5$ with an explicit file extension (`.ts`, `.js`, `.py`, `.json`, `.md`) that miss exact lookup, computes bounded Damerau-Levenshtein distance $\le 1$ against indexed basenames and resolves *only* when a unique unambiguous workspace file matches and passes `pathGuard.resolveInsideWorkspace()` + `fs.existsSync`.

### 4.3 Online Markov Action-Transition Predictor (`markov-predictor.ts`)

Tool calls in agentic coding loops exhibit strong first-order Markov locality:

$$P(a_{t+1} = j \mid a_t = i) = \frac{C_{i,j} + \alpha \cdot \pi_{i,j}}{\sum_{k} (C_{i,k} + \alpha \cdot \pi_{i,k})}$$

where $C_{i,j}$ is the observed online session transition count from tool class $i$ to $j$, $\pi_{i,j}$ is the calibrated coding-agent prior (e.g., `grep_search -> read_file(topMatch)` $= 0.65$, `write_file -> verify_cmd` $= 0.60$), and $\alpha = 2.0$ is the Dirichlet smoothing concentration. Whenever `grep_search` completes, the runtime immediately uses the posterior $P(\text{read\_file} \mid \text{grep\_search})$ to speculatively prefetch the top-ranked matched files in full (`1..∞`).

---

## 5. Pillar 2: Formal `SWAN` Containment Lattice & In-Flight Coalescer (`src/containment/`)

### 5.1 Partial Order $W \supseteq N$ and Soundness Proofs

Let $\mathcal{O}$ be the space of pure/isolated workspace observation operations parameterized at workspace state $\Sigma_g$ (generation $g$). A wide operation $W$ **subsumes** a narrow operation $N$ ($W \supseteq N$) iff there exists a deterministic projection function $\Pi(R_W, N)$ such that for every valid workspace state $\Sigma_g$:

$$\Pi(\text{Exec}(W, \Sigma_g), N) \equiv \text{Exec}(N, \Sigma_g) \quad \text{(Byte-for-Byte Observational Equivalence)}$$

#### Proof 1: `read_file` Line-Window Projection
- **Representation**: Let raw file bytes decoded as UTF-8 be partitioned by regex `/[^\n]*\n|[^\n]+/g` into line segments $L = [\ell_1, \ell_2, \dots, \ell_m]$ (with $L = []$ for the 0-byte empty file).
- **Algebraic Partition Identity**: Every character index $k \in [0, |S|)$ belongs to either the maximal span up to the next `'\n'` (`[^\n]*\n`) or the remaining tail without `'\n'` (`[^\n]+`). Hence $\ell_1 \mathbin{\Vert} \ell_2 \mathbin{\Vert} \dots \mathbin{\Vert} \ell_m \equiv S$, preserving every `\r\n` (`CRLF`) and `\n` (`LF`) sequence without normalization loss.
- **Containment Condition**: $W = \text{Read}(p_W, s_W, e_W) \supseteq N = \text{Read}(p_N, s_N, e_N)$ iff $\text{canon}(p_W) = \text{canon}(p_N) \land s_W \le s_N \land e_W \ge e_N$.
- **Projection**: Given $W$'s segment slice $L[s_W - 1 .. \min(e_W, m))$, slicing offset $[s_N - s_W .. \min(e_N, m) - s_W + 1)$ and concatenating yields $L[s_N - 1 .. \min(e_N, m)).\text{join}(\texttt{""})$, which is identical byte-for-byte (including `totalLines = m`, `byteLength`, and detected `lineEnding`) to executing `Read(p_N, s_N, e_N)` directly against disk. $\blacksquare$

#### Proof 2: `list_dir` Subtree & Depth Projection
- **Containment Condition**: $W = \text{List}(d_W, k_W) \supseteq N = \text{List}(d_N, k_N)$ iff $d_N$ is equal to or a descendant path of $d_W$, $\neg R_W.\text{isTruncated}$, and $k_W \ge \text{relDepth}(d_W, d_N) + k_N$.
- **Projection**: Filter entries $e \in R_W.\text{entries}$ whose canonical workspace path resides strictly inside $d_N$ with depth relative to $d_N$ in $[1, k_N]$, rebase `e.relativePath` to $d_N$, and sort canonically `(type: dir < file, relativePath ASC)`. Because $R_W$ visited the complete directory DAG under $d_W$ to depth $k_W$, no descendant of $d_N$ up to depth $k_N$ was omitted. $\blacksquare$

#### Proof 3: `grep_search` Untruncated Line-Match Subsumption
- **Containment Condition**: $W = \text{Grep}(d_W, q_W, \text{re}_W, \text{cs}_W, g_W, M_W) \supseteq N = \text{Grep}(d_N, q_N, \text{re}_N, \text{cs}_N, g_N, M_N)$ iff:
  1. $R_W.\text{isTruncated} = \text{false}$ (every matching line in $d_W$ was collected without hitting $M_W$),
  2. $d_N$ is equal to or a descendant directory of $d_W$,
  3. $g_W \in \{\text{undefined}, \texttt{"*"}, \texttt{"**"}\} \lor g_W = g_N$,
  4. Either:
     - **Literal Substring Subsumption**: $\neg \text{re}_W \land \neg \text{re}_N \land (\neg \text{cs}_W \lor \text{cs}_N)$ and $( \text{cs}_W ? q_N.\text{includes}(q_W) : q_N.\text{toLowerCase}().\text{includes}(q_W.\text{toLowerCase}()) )$, OR
     - **Identical Regex / Case-Relaxed Regex**: $\text{re}_W \land \text{re}_N \land q_W = q_N \land (\neg \text{cs}_W \lor \text{cs}_N)$.
- **Projection**: Since every line $\ell$ matching $N$'s predicate $P_N(\ell)$ necessarily satisfies $P_W(\ell)$ ($P_N \implies P_W$) and $R_W$ is untruncated over $d_W \supseteq d_N$, $R_W.\text{matches}$ is a sound superset of $N$'s matches. Re-filtering $R_W.\text{matches}$ by directory prefix $d_N$, glob $g_N$, exact matcher $P_N$ (recomputing exact 1-based `column`), sorting by `(file ASC, lineNumber ASC)`, and slicing to $M_N$ yields the exact result of $\text{Exec}(N, \Sigma_g)$. $\blacksquare$

#### Proof 4: `verify_cmd` Manifest-Pinned Shadow Equivalence
- **Containment Condition**: $W = \text{Verify}(c_W, d_W, H_W) \supseteq N = \text{Verify}(c_N, d_N, H_N)$ iff $\text{normCmd}(c_W) = \text{normCmd}(c_N) \land \text{canon}(d_W) = \text{canon}(d_N) \land H_W = H_N$, where $H$ is the cryptographic SHA-256 Merkle root of tracked workspace files.

### 5.2 Monotonic Generation Counter, Freshness Guard & In-Flight Coalescing State Machine

```mermaid
stateDiagram-v2
    [*] --> LookupCompleted: Narrow Request N arrives (at gen g)
    LookupCompleted --> ProjectHit: Found W ⊇ N with W.gen == g AND statFresh(W)
    LookupCompleted --> LookupInFlight: No fresh completed W
    LookupInFlight --> AttachPromise: Found in-flight W ⊇ N (W.invalidated == false)
    LookupInFlight --> DirectExec: No matching in-flight W
    AttachPromise --> ProjectCoalesced: W resolves AND W.invalidated == false
    AttachPromise --> DirectExec: W invalidated mid-flight by write_file (gen++)
    DirectExec --> CommitEntry: Register in-flight -> execute -> store if !invalidated
    ProjectHit --> [*]
    ProjectCoalesced --> [*]
    CommitEntry --> [*]
```

**Dual Anti-Staleness Guarantee**:
1. **In-Runtime Mutations**: Any `write_file` or `commitShadow` atomically increments `workspaceGeneration++`, deletes completed cache entries overlapping the mutated path (plus `grep_search`, `list_dir`, and `verify_cmd` entries), and sets `entry.invalidated = true` on any overlapping in-flight tasks so mid-flight reads cannot commit or serve stale pre-write bytes.
2. **External Out-of-Band Mutations**: Before serving any `read_file` hit from `completedEntries`, `LatticeCache` runs `fs.stat(absPath)` and checks `(stat.mtimeMs === entry.mtimeMs && stat.size === entry.size)` (falling back to SHA-256 comparison if `mtimeMs` shifted without content change). If content changed externally on disk, the entry is evicted immediately and re-read cleanly.

---

## 6. Pillar 3: Hybrid Copy-on-Write Shadow Workspace & Blast-Radius Engine (`src/shadow/`)

### 6.1 Fast CoW Snapshot & Guarded Dependency Junctions

Creating a full deep copy of `node_modules` (often 200MB–1GB) takes 5–30 seconds, making per-command sandboxing unusable. Conversely, running directly on the host exposes source code to corruption. `ShadowEngine` achieves **`<15ms` snapshot creation** via a hybrid strategy:

1. **Tracked Workspace CoW Clone**: All non-ignored workspace files are hashed into `baseManifest` and cloned into an isolated ephemeral directory `os.tmpdir()/foreshadow-shadow-<uuid>` using `fs.copyFile(src, dst, fs.constants.COPYFILE_FICLONE)` (leveraging zero-copy kernel reflinks on ReFS/APFS/Btrfs/XFS with automatic fast kernel copy fallback on NTFS/ext4).
2. **Guarded Heavy Dependency Junctions**: Ignored dependency trees (`node_modules`, `.venv`, `venv`) are linked via directory `junction` on Windows (`symlink` `'dir'` on POSIX) **only when** the static Risk Classifier confirms the command is **not** `DESTRUCTIVE_HIGH_RISK` and does not invoke recursive deletion/package-mutation commands. For `DESTRUCTIVE_HIGH_RISK` commands (e.g., `rm -rf`, `rmdir /s`, `git clean -fd`), junctions are **omitted completely** (total air-gap), and during shadow disposal all junctions are explicitly unlinked *before* recursive directory removal so cleanup never traverses into host dependencies.

### 6.2 Cryptographic Merkle Manifest & Two-Phase OCC `commitShadow`

Let $M(\Sigma) : \text{RelPath} \rightharpoonup \{\text{sha256}, \text{size}, \text{mode}\}$ be the workspace file manifest and $\text{Root}(M) = \text{SHA256}(\bigoplus_{p \in \text{sorted}(M)} p \mathbin{\Vert} \texttt{":"} \mathbin{\Vert} M[p].\text{sha256})$.

After shadow execution finishes, `ShadowEngine` computes $M_{\text{after}}$ and derives:
- $\Delta_{\text{created}} = \{p \in M_{\text{after}} \setminus M_{\text{base}}\}$
- $\Delta_{\text{modified}} = \{p \in M_{\text{after}} \cap M_{\text{base}} \mid M_{\text{after}}[p].\text{sha256} \neq M_{\text{base}}[p].\text{sha256}\}$ (with Myers/LCS unified diffs & `+/-` line counts)
- $\Delta_{\text{deleted}} = \{p \in M_{\text{base}} \setminus M_{\text{after}}\}$

**Two-Phase Optimistic Concurrency Control (`commitShadow(shadowId)`)**:
- **Phase 1 (Conflict Detection against Live Host $M_{\text{live}}$)**:
  - For each $p \in \Delta_{\text{modified}} \cup \Delta_{\text{deleted}}$: verify $p \in M_{\text{live}}$ and $M_{\text{live}}[p].\text{sha256} = M_{\text{base}}[p].\text{sha256}$.
  - For each $p \in \Delta_{\text{created}}$: verify $p \notin M_{\text{live}}$ (or $M_{\text{live}}[p].\text{sha256} = M_{\text{after}}[p].\text{sha256}$).
  - Optional strict workspace mode (`checkAllTracked: true`): additionally checks untouched files in $M_{\text{base}}$.
  - If *any* check fails, **abort cleanly with zero host writes** and return structured `CommitConflict[]`.
- **Phase 2 (Journaled Atomic Promotion)**:
  - Backup existing host bytes for $\Delta_{\text{modified}} \cup \Delta_{\text{deleted}}$ in memory journal.
  - Write $\Delta_{\text{created}} \cup \Delta_{\text{modified}}$ via temp-file + atomic `fs.rename` and unlink $\Delta_{\text{deleted}}$. If any OS error occurs mid-promotion, restore from journal cleanly.
  - Increment `workspaceGeneration++`, invalidate affected SWAN cache keys, update `WorkspaceTrie`, and dispose the shadow directory.

---

## 7. Security Boundaries & Cross-Platform Hardening

1. **Canonical Path Traversal Containment (`path-guard.ts`)**: Every tool path (`read_file`, `list_dir`, `grep_search`, `write_file`, `shadow_exec` `cwd`) is resolved via `path.resolve(workspaceRoot, inputPath)` (plus `fs.realpathSync` parent verification where existing) and checked with ` path.relative(realWorkspaceRoot, target)` to reject `..`, drive-letter switches (`D:\...`), and null bytes before touching disk or cache keys.
2. **Windows/POSIX Canonical Key Normalization**: Both `src\auth\jwt.ts` and `src/auth/jwt.ts` normalize to canonical workspace-relative POSIX key `src/auth/jwt.ts`, guaranteeing 100% cross-slash cache sharing on Windows while preserving native OS paths for filesystem syscalls.
3. **Environment Secret Scrubbing**: Child processes spawned inside `ShadowEngine` strip all environment variables matching `/KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|AUTH/i` and cloud/DB prefixes (`AWS_*`, `OPENAI_*`, `ANTHROPIC_*`, `DEEPSEEK_*`, `GITHUB_TOKEN`, `GH_TOKEN`, `DATABASE_URL`, `REDIS_URL`) and report scrubbed variable names in Dimension 3 of the Blast-Radius Receipt.
4. **Process-Tree Timeout Reaper**: Hung child processes are terminated deterministically on timeout via `taskkill /PID <pid> /T /F` on Windows and negative-PGID `process.kill(-pid, 'SIGKILL')` on POSIX, followed by guaranteed `finally` shadow directory cleanup.
