# Direct MCP with the agent's existing model connection

Use `direct` when an agent can launch local MCP tools over stdio and already has a working model connection. Leave the agent's official sign-in, model choice, API settings and base URL unchanged. Foreshadow does not open an HTTP listener, inspect model traffic, request a model key or make a prediction request. It receives only the MCP messages the host sends it. The agent retains control of which tool results enter the model context.

## Start the server

Build the checkout with Node.js 22 or later.

```sh
npm ci
npm run build
node dist/cli.js direct --workspace /absolute/path/to/project
```

The process waits for JSON-RPC messages on stdin and exits on EOF. Normally the agent host launches it. In a host that accepts a stdio MCP command and argument list, use the following values. Replace both paths with absolute paths on your machine. On Windows, forward slashes work in JSON paths such as `C:/projects/app`.

```json
{
  "command": "node",
  "args": [
    "/absolute/path/to/foreshadow/dist/cli.js",
    "direct",
    "--workspace",
    "/absolute/path/to/project"
  ]
}
```

This is one server entry. Use the host's own configuration location and wrapper. When using a frontend such as T3 Code, the selected agent or provider must actually support launching and calling that server. A working model login by itself does not prove that the MCP tools are available. Check tool discovery for `read_file`, `list_dir` and `grep_search`. Ask the agent to use these tools for a code-reading task. Its own built-in reads do not enter this session.

The direct profile always uses these three read-only tools and compact text. It defaults to `--prefetch balanced`. Select `--prefetch smart` for task-aware ranking, `--prefetch adaptive` to also limit speculative I/O using recent reuse, or `--prefetch off` as a matched control. It rejects verification commands and upstream options. If you omit `--workspace`, it uses the host process's working directory. Prefer a specific project root. A model can still receive the contents of files explicitly read through the tools. Keep private material outside the selected project when appropriate.

### Read the surrounding lines

Use `grep_search` as usual for matching lines. Add `"contextLines": 3` to request nearby evidence from the same disk pass. The radius accepts 0–12. A single response adds at most four excerpts, up to 1,600 characters per excerpt and 3,200 combined, subject to the response budget. There may be fewer. Use `read_file` for an exact or longer range. Set `--no-search-context` or the direct SDK option `searchContext: false` to omit this parameter entirely. The model still chooses whether to use the tool.

When a caller issues simultaneous literal searches with compatible scopes, a bounded batch can share a directory walk. Results retain the caller's order. In Adaptive, an unchanged eligible file can also share a validated line index between an explicit search and a later read. A compact negative filter can skip rescanning the body of an unchanged file when the literal is definitely absent. The filter cannot create a match, bypass the directory walk or serve as evidence of a prediction hit. First searches can be slower. See the [mixed operation replays](../scripts/verified/MIXED.md).

## Where the next read comes from

In a standalone session without a task hint, Foreshadow learns from tool results as the host works. The default balanced profile uses the following rules.

* A returned JavaScript or TypeScript fragment may contain a relative import such as `import { rate } from "./rate.js"`. In a TypeScript source file the predictor can try the local `.ts` source if the `.js` file is absent. It also recognizes simple relative re-exports and assigned CommonJS `require` calls. In Python, `from .rates import price` can identify a sibling `rates.py`.
* A complete search with one to sixteen matches in the same source file can predict a read of that file. An ambiguous or truncated search produces no prediction. Directory listings do not trigger scans.
* The predictor reads the first 64 lines within the first 8,192 UTF-16 code units of the returned window. It skips lines longer than 512 code units. It does not parse the whole repository, evaluate imports or follow a second import from a guessed file.

### Optional smart ranking and adaptive admission

~~~sh
node dist/cli.js direct --workspace . --prefetch smart --task-type debug --stats
node dist/cli.js direct --workspace . --prefetch smart --task-type edit --git-history
node dist/cli.js direct --workspace . --prefetch adaptive --task-type auto --stats
~~~

Smart adds a bounded, session-local graph of observed relative imports and calls. It ranks test/source pairs, sibling dependencies and search matches. Directory listings can confirm candidate names without triggering another scan. Task choices are **auto** (default), **debug**, **test**, **explore** and **edit**. No task prompt or model output is required. The optional Git flag allows one local name-only history query in ordinary repository roots. Both smart and adaptive accept the same task and history options. Balanced and off ignore them. See [ranking signals, limits and replay results](PREDICTION.md).

Adaptive uses the same ranked candidates and may decline to prefetch a file. It checks evidence, ambiguity and size from the first decision. A prediction that is stale or still unused after two subsequent reads tightens the threshold for its task type. Successful reuse and periodic retries relax the threshold. This trades some hits for fewer unnecessary reads. Feedback is session-local.

A smart or adaptive prediction's first successful reuse adds a path-free *prediction* field to the structured envelope. It includes a heuristic priority score, task, reasons, rank and candidate count. Compact text and the result object stay the same. An MCP host that sends structured metadata to the model may use extra context.

### Shared limits

A prediction checks at most four candidate paths and admits at most one regular source file, normally up to 128 KiB. A desktop or SDK caller can provide up to four normalized source paths for Adaptive. A first explicit path can use up to 512 KiB, including the entire unused-byte allowance. This exception does not widen the budget for guessed modules. The session has one active prediction, no queue and a lifetime limit of 64 admitted files, at most 8 MiB of admitted data. It skips hidden paths and common build and dependency directories. These limits apply to background reads. User-requested reads, listings and searches still follow the normal tool semantics. They can be more expensive.

A later request can reuse a fresh cached file or join a read already in flight. A wrong guess has no effect on which content is returned. If a joined prefetch fails, the foreground request retries directly. Subsequent directory and search requests enumerate the current workspace again. Cached source indexes require validation before use.

## Check the result locally

```sh
npm run build:test
node --test dist-test/tests/direct-mcp.test.js dist-test/tests/prediction.test.js
```

The [stdio regression](../tests/direct-mcp.test.ts) launches two Node processes with empty environment settings. It replays the same six tool calls through each. The fixture includes a relative TypeScript import, a Python dependency the agent ignores and a search with one target. The test waits for background completion to verify reuse. It does not measure interactive speed.

| Six foreground calls | Off | Balanced |
| --- | ---: | ---: |
| Files admitted for prediction | 0 | 3 |
| Admitted bytes | 0 | 101 |
| Completed cache hits | 0 | 2 |
| Foreground direct executions | 6 | 4 |
| Predicted bytes unused by this trace | 0 | 27 |

All six compact text results and their decoded tool data match the control. The structured MCP envelope still exposes timing and resolution source. A client that also forwards that envelope may consume additional context. Actual results depend on tool selection and task order. These figures establish neither a model speedup nor a subscription savings rate.

For diagnostics, add `--stats` to the server arguments. The default is silent. Opting in writes a JSON line to **stderr** after each attempt and a summary on graceful exit. It does not add an MCP tool or inject diagnostic text into the response. `admittedBytes` totals file sizes at admission, not physical disk traffic. Cache hits include repeated explicit reads as well as successful predictions. In smart and adaptive modes, `predictionHits` separately counts the first actual foreground reuse of a speculative read. A lookup that used an existing cache entry or joined a foreground read earns no prediction credit. An attempted ranked prefetch includes its path-free ranking metadata in diagnostics. Adaptive summaries also report reasons for abstaining and the bytes still unused. Use fresh processes and identical calls to compare against `--prefetch off`. Provider usage and charges remain with your official client and provider.


## Official Codex App Server check

On Windows with Node 22 and the official Codex CLI 0.177.1, the [isolated check](../scripts/check-codex.py) discovered exactly three tools over stdio. The first read of `main.ts` was a direct execution. After its relative import was warmed, the first explicit request for `price.ts` reported `swan_completed_hit`. With prefetch off, both reads were direct executions. The tool texts were identical between runs.

Run `npm run build`, then `python scripts/check-codex.py` with the official CLI on PATH. This creates a temporary project and an empty temporary Codex home. It starts no model turn. The local tool RPC is version-dependent. It checks tool registration and reuse, leaving model choice, account access, host tool selection and billing untested.

With `tiktoken==0.12.0`, add `--count-text` to the Python command for independent `o200k_base` counts. On Windows with CRLF files, the two compact text results cost 59 and 44 tokens in each run (103 total). This excludes schemas, the structured envelope, model messages, and any host serialization. The optional tokenizer may fetch its public encoding table on first use.

* [Codex MCP](https://developers.openai.com/codex/mcp/) and [App Server](https://developers.openai.com/codex/app-server/) provide the native host interfaces.
* [T3 Code](https://github.com/pingdotgg/t3code/blob/main/docs/user/tools.md) supports project-specific tools. Use the command above with the Codex provider, then start a new session.
* [μ configuration](https://github.com/qybaihe/mu/blob/main/docs/configuration.md) describes its own MCP server configuration. Use the same command and arguments under the host's server entry. No subscription credentials need to be given to Foreshadow.
