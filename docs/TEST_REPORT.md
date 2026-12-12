> **Historical v1.0 notes.** For current behavior see the [v1.1 guide](../README.md), [paired timings](REAL_WORLD_EVAL.md) and [context measurement](TOKEN_BUDGET.md). The earlier scripted timings and isolation descriptions are not production guarantees.

# Foreshadow Verification, Systems Audit & Regression Report

## 1. Automated Test Execution Summary

- **Runtime Environment**: Node.js `v22.17.0` (`win32-x64`), TypeScript `5.7+` (`strict: true`, zero runtime dependencies)
- **Test Runner**: `node:test` (`npm test` & `npm run test:regression`)
- **Overall Pass Rate**: **22 / 22 passing (`100.0%`, 0 failures, 0 skipped)** across **5 suites** in `1.25s`

| Suite File | Architectural Scope | Subtests | Passed | Failed | Duration |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `tests/speculator.test.ts` | 4-Format SSE Parser, Workspace Path & Symbol Trie, Online Markov Predictor, Token-Boundary Debouncer | 4 | **4** | 0 | `73.5 ms` |
| `tests/containment.test.ts` | SWAN `read_file` / `list_dir` / `grep_search` Byte-for-Byte Equivalence, Out-of-Band Freshness, In-Flight Coalescer | 5 | **5** | 0 | `229.9 ms` |
| `tests/shadow.test.ts` | CoW Snapshot Isolation, Secret Scrubbing, 5D Blast-Radius Receipt, Two-Phase `commitShadow` & `rollbackShadow` | 3 | **3** | 0 | `431.0 ms` |
| `tests/integration.test.ts` | Live Ephemeral-Port SSE Wire-Tap Proxy + Stdio NDJSON JSON-RPC 2.0 MCP Server End-to-End | 1 | **1** | 0 | `478.1 ms` |
| `tests/regression.test.ts` | Adversarial Systems Audit & Cross-Platform Edge-Case Regression Suite | 9 | **9** | 0 | `1090.7 ms` |
| **Total** | **Full Production Runtime, Proxy, MCP Server & Shadow Sandbox** | **22** | **22** | **0** | **`1253.5 ms`** |

---

## 2. Adversarial Systems Audit: 9 Hardened Edge Cases & Bugs Fixed

During Stages 3 and 4, we conducted a line-by-line systems audit and locked down 9 subtle concurrency, security, and Windows/POSIX edge cases in `tests/regression.test.ts`:

1. **Split `<think>` / `</think>` Tag Fragmentation & Mid-UTF-8 Byte Boundaries (`regression #1`)**:
   - Verified KMP prefix finite-state automaton against 1–3 byte SSE splits (`["<th", "ink>", "check app.ts", "</thi", "nk>"]`), interior `<` and `</` comparison operators (`if (a < b && c </ 2)`), and 2-byte `Buffer` slices splitting 3-byte UTF-8 CJK characters (`反重力`) via `StringDecoder('utf8')`.
2. **Write-After-Prefetch & Mid-Flight Write Cache Invalidation (`regression #2`)**:
   - Hardened `SwanContainmentLattice.resolveReadFile` so that not only are completed `gen=1` entries evicted when `writeFile()` advances `workspaceGeneration` to `gen=2`, but if a `writeFile()` arrives *mid-flight* while a narrow request is coalesced onto a running wide read, the waiter detects `task.invalidated === true` upon Promise settlement and automatically re-resolves fresh post-write bytes.
3. **Multi-Waiter In-Flight Promise Coalescing (`regression #3`)**:
   - Verified that concurrent narrow slices (`[1, 10]` and `[21, 30]`) arriving while a slow wide read (`[1..∞]`) is mid-flight attach to the single in-flight Promise (`executions === 1`).
4. **Path Traversal Containment Escape (`regression #4`)**:
   - Verified `PathGuard` rejects `../../etc/passwd`, `..\..\Windows\win.ini`, `src/../../../outside.txt`, cross-drive paths, and embedded `\0` null bytes with `PathContainmentError` across all 5 filesystem/shell entrypoints before touching disk or cache keys.
5. **Windows `CRLF` vs `LF` & Backslash/Forward-Slash Normalization (`regression #5`)**:
   - Verified `src\auth\jwt.ts` and `src/auth/jwt.ts` resolve to the identical canonical SWAN cache key (`src/auth/jwt.ts`), and `partitionPreservingLineEndings` slices `CRLF` line ranges without off-by-one drift or `\r\n` stripping.
6. **Optimistic Concurrency Control (MVCC) Conflict on `commitShadow()` (`regression #6`)**:
   - Verified that when a human concurrently edits `a.ts` on the live host after a shadow snapshot modified `a.ts`, Phase 1 SHA-256 verification detects `HOST_MODIFIED_SINCE_SNAPSHOT`, aborts with zero host writes, and preserves the human's hotfix 100% intact.
7. **Subprocess Process-Tree Timeout Reaper & Zero Leaked Temp Directories (`regression #7`)**:
   - Verified hung subprocesses (`node -e "setInterval(()=>{},1000)"`) are terminated cleanly via `taskkill /PID <pid> /T /F` (Windows) / `-PGID SIGKILL` (POSIX), and timed-out shadow workspaces immediately unlink junctions and delete their `os.tmpdir()/foreshadow-shadow-*` directories.
8. **Racy-Git Same-Millisecond Equal-Byte-Length Disk Overwrite Guard (`regression #8`)**:
   - Discovered and fixed a classic filesystem `mtimeMs` granularity hazard: if an external editor overwrites a file within `<50ms` of caching with an identical byte size (`"export const X = 1;"` -> `"export const X = 2;"`), trusting `(mtimeMs, size)` alone could miss the edit. Added a 50ms Racy-Git SHA-256 verification window to both `SwanContainmentLattice` and `computeWorkspaceManifest` plus explicit `invalidateHostManifestCache()` hooks.
9. **Programmatic `require('fs').rmSync` Air-Gap Detection & Windows Shell Verbatim Quoting (`regression #9`)**:
   - Fixed Windows `cmd.exe` quote-mangling in `ShadowEngine` by enabling `shell: true` (`windowsVerbatimArguments`), and expanded `DESTRUCTIVE_RULES` + `shouldAirGapDependencyJunctions` to catch `require('fs').rmSync(...)` / destructured `rmSync(...)` calls (not just `fs.rmSync`), ensuring host `node_modules` directory junctions are completely air-gapped during destructive runs.

---

## 3. Deterministic Multi-Turn Benchmark Results (`foreshadow bench`)

Command: `node dist/cli.js bench` on a 25-file ESM project workspace (`Node v22.17.0`, `win32-x64`):

| Metric | Baseline Serial Agent | `foreshadow` Runtime | Improvement / Outcome |
| :--- | :---: | :---: | :---: |
| **Total Blocking Tool Wait Time** | `504.62 ms` | **`56.15 ms`** | **`-448.47 ms` (`-88.87%` wait, `8.99x` faster)** |
| **Turn 1: Layout + Narrow Grep + 3 Narrow Reads** | `148.28 ms` | **`3.47 ms`** | **`5/5` SWAN narrow projections (`-97.7%`)** |
| **Turn 2: Patch + CoW Shadow `node --test`** | `171.36 ms` | **`50.58 ms`** | **In-Flight Promise Coalesced (`-70.5%`)** |
| **Turn 3: Cross-Module Slice + Re-Verify** | `184.98 ms` | **`2.10 ms`** | **Manifest-Pinned `verify_cmd` Hit (`-98.9%`)** |
| **SWAN Containment Hit Rate** | `0.0%` | **`100.0%`** | `7` completed hits + `1` mid-flight coalesced |
| **CoW Shadow Snapshot Creation Overhead** | N/A (Unsafe live host) | **`12.55 ms`** | `< 15 ms` target achieved on Windows NTFS |
| **Bogus `ENOENT` Prefetches** | N/A | **`0`** | `3` hallucinated paths filtered by Workspace Trie |
| **Host Integrity After Destructive `rm -rf`** | **Corrupted (`src/auth` wiped)** | **`100.0%` Preserved** | Merkle SHA-256 `fd1a4f447677f061...` unchanged |
