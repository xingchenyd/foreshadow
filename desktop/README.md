# Foreshadow Agent 0.4.1

**English** · [简体中文](README.zh-CN.md) · [Windows x64 ZIP](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Agent-0.4.1-win32-x64.zip) · [Release and checksum](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.4.1) · [Standalone MCP](../README.md)

New Codex and API tasks use **Adaptive prefetch** by default. Existing tasks keep their saved strategy. You can still select Smart prefetch. The review and usage sections show a live Codex task recorded on 0.3.

[Eight live Codex turns](../docs/LIVE.md) · [Four-repository replay](../docs/REPOSITORIES.md) · [0.4.1 Adaptive settings](../site/screenshots/policy-en.png)

Open a local project, ask a coding agent to trace a call, and inspect the files and tools it used. With Codex you can also allow edits, review the resulting changes and save an encrypted checkpoint. The included Foreshadow tools anticipate one small file at a time. You can try them without signing in.

![Foreshadow Agent 0.4.1 welcome screen, task shortcuts and composer](../site/screenshots/welcome-en.png)

Agent 0.4.1 in use. Choose Explore project, Trace calls or Review changes to fill the composer. Edit the draft before sending, or run Local demo from the top bar to try prefetching without a model.

Use the sun or moon at the bottom left to switch themes. Your choice persists across launches. Move focus with Tab and activate buttons with Enter. System reduced-motion settings limit the welcome animation and button transitions.

[Desktop walkthrough](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Agent-0.4.1.mp4) · [Website walkthrough](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Web-0.4.1.mp4) · [Prefetch lab](https://xingchenyd.github.io/foreshadow/lab.html?lang=en) · [Light theme](../site/screenshots/light.png)

![Two reads and the source preview in Local demo](../site/screenshots/studio-en.png)

[Install](#install) · [First task](#first-task) · [Workspace](#workspace) · [Review and checkpoints](#review-and-checkpoints) · [Prefetch](#prefetch) · [Model APIs](#model-apis) · [MCP servers](#mcp-servers) · [Usage](#usage) · [Troubleshooting](#troubleshooting) · [Build](#build)

## Install

1. Download the Windows x64 ZIP. This preview is unsigned. In PowerShell, run the following command from your downloads directory and compare the full hash with the release checksum. If they differ, discard the archive and download it again.
2. Extract the **whole** archive to a new folder. Keep the DLLs, `resources` and `locales` beside `Foreshadow Agent.exe`. Launch the EXE from the extracted folder. No separate Node installation is needed for the packaged app.
3. The interface starts in Simplified Chinese. Select **EN** next to **检查点** in the lower left. Select **中文** to switch back. The app remembers the setting locally. Some backend messages may stay in Chinese. Your prompts, project files and model responses keep their original language.
4. Try **Local demo** in the upper right. In a narrow layout, look for the circular play icon.

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\Foreshadow-Agent-0.4.1-win32-x64.zip
```

The demo creates a temporary `cart.ts` that imports `price.ts`. It reads the cart, waits for local prefetch to finish, then requests the price. Expand each tool row to see the source and wait time. The fixture cleans up its two files and makes no model inference request. Waiting deliberately demonstrates reuse and cannot measure interactive speed.

| Route | What you need | What it can do |
| --- | --- | --- |
| Official Codex | Local official Codex installation and a working sign-in | Stream replies, follow up, inspect files, optionally edit the project |
| Model API | A compatible model, complete endpoint and provider credentials when required | Read files with three built-in tools, then return a non-streamed response |
| Local demo | Only the extracted application | Check prefetch on a controlled pair of temporary files |

If another client already handles your model sessions, [register the direct stdio MCP server](../docs/DIRECT_MCP.md) there. The desktop app is a separate client. Neither setup requires a model reverse proxy.

## First task

1. Sign in with your official Codex installation. The bottom-left connection button shows the detected account type and version. Use **Models → Check again** after signing in. The package includes the local tool runtime but does not bundle Codex.
2. Press **Ctrl+O** and select the project root. Use a small, trusted project first. Select **Codex default** or an available model, keep **Read only** and leave **Adaptive prefetch** on.
3. Try this prompt. The quick suggestions fill the input for editing. They do not submit a request.

> Use Foreshadow's list_dir to find the entry point. Read just its first 60 lines with read_file. Follow one relative import and explain the data flow with paths and line numbers. Leave the files untouched.

4. Expand a tool row for details. Open **Files** and select a path to inspect the source yourself. Where a prediction is available, the row includes its score, rank and supporting clues. The usage button appears when the app has measurements.
5. Ask a follow-up in the same conversation. Start a **New task** to change the model, permissions or prefetch strategy.

The app communicates with the local Codex App Server over stdio. Official Codex handles authentication and model traffic. Foreshadow requests the default service tier, uses per-thread settings and does not rewrite your global Codex configuration. Your existing Codex settings and tools can still matter. New tasks default to read-only access.

### Keyboard controls

| Key | Action |
| --- | --- |
| Ctrl+O / Ctrl+N | Choose a project / start a new task |
| Ctrl+B | Show or hide the sidebar |
| Ctrl + backtick | Open or close the terminal panel |
| Enter / Shift+Enter | Submit the task / insert a line break. In the terminal, Enter opens the command confirmation. |
| Esc | Dismiss the open dialog or side panel first. With neither open, stop the current model task. |
| Stop button | Interrupt the selected task. The terminal has a separate Stop button. |

## Workspace

**Parallel tasks.** Start a task in project A. While it runs, choose a different project with Ctrl+O, verify the folder name and send a task in B. The sidebar displays the number of active tasks. Switch between them in **Tasks** to inspect progress or stop one. Switching views leaves the other task running. Up to two model tasks can run at once. A project, a nested directory and another folder under the same repository cannot occupy independent running slots. A terminal command also blocks model work in that project. Exit stops outstanding work.

**History.** A live conversation supports follow-ups. For an archived model conversation, choose **Restore task** to create a separate read-only draft. It retains the original provider and model and copies up to 12 recent user/assistant messages. Restore itself sends nothing. The first follow-up includes an excerpt of up to about 5,000 characters, with role labels, plus your new question. For API history, reconnect the original model and service origin first. The combined API prompt must fit 12,000 characters. If the old model is unavailable, start a fresh task and choose a supported one.

**Files.** Expand folders on demand. The tree shows up to 1,000 eligible entries per directory. Preview displays numbered UTF-8 text up to 256 KiB, with an indication when shortened. Copy the relative path or refresh after edits. The preview skips links, binary data, non-UTF-8 files and selected dependency and sensitive paths. These filters apply to the explorer. Opening a preview does not attach its contents to your next message.

**Git.** Open the branch control in the header to refresh status, view up to 500 changed paths, switch to a local branch or create and switch to a new one. Choose the repository root, finish active work and resolve pending reviews. The working tree and index must be clean. Commit or stash outstanding changes yourself. Check the branch and target before confirming. Switching invalidates the existing model conversation for that project.

![The Git panel showing the current branch and a clean workspace](../site/screenshots/branches-en.png)

**Terminal.** Select a project, open **Terminal**, type a command such as `Get-Location`, and check the directory and command in the confirmation dialog. Only confirming starts it. On Windows, each command starts a new non-interactive Windows PowerShell process with no profile. **This runs under your OS permissions outside the agent sandbox**, including when the model is read-only. Each invocation starts in the selected directory. Variables and directory changes do not carry over. One command can run across the app at a time. Input is limited to 4,096 characters, output to the most recent 65,536 characters and execution to ten minutes. Use **Stop** in the originating project's Terminal to interrupt it. A stopped command can leave modifications behind. Terminal edits are outside the agent's automatic review workflow.

## Review and checkpoints

Choose **New task → Allow edits** for a Codex task only after confirming the project. This grants sandboxed project writes and command execution. **Edits reach disk immediately.** Stopping the task does not reverse them. On Windows, the app probes the official MXC sandbox in a temporary directory and otherwise uses the official default. It checks readiness before a write session. Additional permission requests are declined.

1. After completion, interruption or failure, select **Review**. Expand each file to inspect old and new line numbers, removals and additions. The comparison covers the working directory during this turn, including edits by other programs.
2. **Keep** leaves the file in place and ends its undo option. **Undo** asks for confirmation, then attempts to restore the pre-turn content. An eligible new file is removed, a changed file reverts to its earlier contents and a deleted file can be restored. Pre-existing uncommitted contents form the baseline. The Git index is left alone.
3. If you need more time, use **Save checkpoint** while at least one item is pending. The app saves an encrypted local snapshot, including encrypted metadata. It requires the operating system's encryption service. There is a limit of **20 checkpoints across all projects**.
4. Return to the same project, open **Checkpoints** and select the record. Loading a checkpoint displays its diff without touching project files. Resolve each item there. Decisions update the saved checkpoint. Delete old checkpoints separately when no longer needed.

![Reviewing a newly created total.txt with the value 126](../site/screenshots/review.png)

An unsaved snapshot is temporary. Running the next turn or demo in that slot, replacing the review with a checkpoint, deleting the originating record or exiting can discard it. Opening another history item by itself leaves the review available. Save any pending review before moving on.

Review covers eligible tracked and non-ignored new files in a Git project, or eligible UTF-8 text in a local folder. Each scan is bounded by 256 KiB per file, 1,500 candidate files, 16,000 directory entries and 12 MiB of content. Up to 128 changes are listed. Previews may be shortened or represented as larger replacements. Dependencies, suspected credentials, links, binary files and files with an uncertain baseline may be skipped. Review the actual Git diff as well, especially for renames, permissions and omitted files.

Later file edits, replacement, a changed directory identity or unsupported filesystem operations can block undo. Keep the newer file, compare it manually and recover from your own version history as needed. A checkpoint is scoped to its project and device. Keep independent backups of important work.

## Prefetch

Open the arrow next to the prefetch switch **before sending the first message**. Select a strategy and click **Apply**. Switching prefetch off and back on restores your last enabled strategy. Start a new task to compare strategies. The local demo always uses Balanced to demonstrate one cache hit. The three built-in operations are `read_file`, `list_dir` and `grep_search`. Only calls through Foreshadow supply clues. Codex's own tools, terminal commands and unrelated MCP servers bypass this cache.

| Setting | When to choose it |
| --- | --- |
| Adaptive prefetch (`adaptive`) | Desktop default. Rank files as in Smart, then weigh evidence, ambiguity, file size and actual reuse before reading. |
| Smart prefetch (`smart`) | Rank dependencies, callers, definitions and source/test pairs. Useful as a comparison for Adaptive. |
| Balanced (`balanced`) | Prefer simple relative imports and searches pointing to one source file. |
| Off (`off`) | Disable speculation while retaining ordinary on-demand caching. Useful as a control. |

For example, when an entry point imports several modules, Adaptive can skip a large or weakly supported candidate. If the next two actual reads do not reuse a prefetched file, the same task type needs stronger evidence for the next prediction. A later hit can relax the threshold, and skipped attempts gradually allow retries. This feedback stays in the current tool process. Restarting that process in API mode starts fresh. Reducing speculative disk work can also mean missing a useful prefetch.

Adaptive and Smart use **Automatic** by default. It infers the task from returned paths and search clues. Choose **Explore project** to follow dependencies, **Debug** to favor call sites, **Write tests** for source/test pairs, or **Edit code** for related implementation files. Choosing a prediction task never grants write permission.

Optional **local Git history** is off by default. When enabled for a root with a regular `.git` directory, one bounded local query examines filenames in up to 64 recent non-merge commits. Files must appear together at least twice. No author, commit message or diff is requested. If Git is unavailable or the repository uses a `.git` file, other clues still work. Only Adaptive and Smart support the task and Git options. Restoring a historical conversation retains its strategy and task type with Git history disabled.

A score of 88/100 indicates relative rank, not an 88% probability. Up to four candidate paths can be checked. Only one background read can be active, with no queue or recursive predictions. Each tool session admits at most 64 source files, each up to 128 KiB and at most 8 MiB altogether. The predictor adds local CPU and disk work but issues **zero model requests for prediction**. A wrong guess can still waste work.

In the [controlled replay](../docs/PREDICTION.md), Smart and Adaptive each hit 8 of 15 follow-up reads with explicit task types. Smart prefetched 20 files and Adaptive 14. Across 75 local import and export edges with automatic task selection, each recorded 19 hits from 140 and 115 prefetches respectively. The replay waits for prefetch completion. See [eight live Codex turns](../docs/LIVE.md) for end-to-end timing.

## Model APIs

Choose **New task**, open the connection button at bottom left, then **Models → Other model APIs**. Select the protocol, request limit and a tool-capable model. Enter the entire endpoint and the provider's own key, then select **Use this API**. API tasks are read-only. The app sends non-streaming requests directly to that endpoint. It neither appends a path nor follows redirects.

| Protocol | Complete example endpoint |
| --- | --- |
| OpenAI-compatible | `https://api.openai.com/v1/chat/completions` |
| Anthropic | `https://api.anthropic.com/v1/messages` |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/models/MODEL_ID:generateContent` |

Replace `MODEL_ID` with the exact Gemini model name you enter. HTTPS and a key are required except on `localhost` and `127.0.0.1`, where HTTP and an empty key are allowed. Never put a key in the URL. API credentials stay in application memory. Your prompt, retained history and requested tool results can reach the selected provider. Use a project you are allowed to share.

### Request budget

- Choose **16,000**, **32,000** (default) or **64,000** UTF-16 code units per serialized JSON request, including tool schemas, escaping and protocol fields. This limit applies to API mode. It is independent of the Codex context window and of subscription quotas.
- A question can contain up to 12,000 units. A turn can involve multiple model requests and at most six read-only tool calls. A result is capped at 12,000 units and file excerpts at 160 lines. Ask for a specific path and inclusive, one-based line range if a result is truncated.
- Identical calls in one batch share an execution. Later repetitions can restart the tool process to verify fresh contents, losing its warm cache. Duplicate or superseded bodies are replaced with short notices while retaining call/response pairing.
- Follow-ups keep up to six completed exchanges within 24,000 serialized units. When the request is too large, the oldest complete exchanges are removed before older tool results are shortened. If the required fields and prompt still do not fit, the request fails locally.

In a [fixed API replay](../docs/CONTEXT.md) with prediction disabled, six reads including two repeats produced 60,959 cumulative request bytes at the default budget versus 204,730 under the previous rules. That 70.22% reduction is specific to serialized bodies for a fixed tool plan. A real model may ask for additional ranges. It does not establish token, fee or time savings.

## MCP servers

The built-in Foreshadow server is configured for the three local read-only operations. To add a separate stdio server, open **Connections and tools → MCP tools**. Supply its name, absolute Windows executable path and one argument per line. Save disabled if you only want to prepare a configuration. Enable explicitly and confirm the executable and arguments before starting a **new Codex session**. Existing sessions and API mode do not acquire new plugins.

Up to 12 custom servers can be stored. Names start with an ASCII letter and allow letters, digits, `_` and `-`, up to 48 characters. The names `foreshadow`, `constructor` and `prototype` are reserved. Use a local drive path ending in `.exe` and at most 32 arguments of up to 2,048 characters each. Click a saved row to edit or its trash icon to remove it. These programs can run local code under your account. Only enable trusted programs. **Never store credentials in arguments.**

## Usage

Select the usage or cache button in the header. Tool counters cover calls with a reported source in the visible record. **Completed cache hits** include repeated explicit reads and prefetched files. **In-flight reads reused** joined work already running. **Direct execution** ran on demand. The model's cached input is a separate measurement.

![One measured turn with one completed hit across two tool calls](../site/screenshots/metrics.png)

The screenshot shows a single 18.9-second turn with 80,741 input tokens, including 73,856 cached tokens, and 341 output tokens. The reported input plus output is **81,082**. Do not add cached input again. One tool hit out of two does not imply 50% lower model cost. Missing counters appear as unavailable. API statistics also report request attempts, cumulative UTF-8 bytes, peak request length, discarded exchanges, trimmed characters and duplicate results. These use different units.

**Historical observation from the earlier desktop preview.** A Windows x64 test with Codex CLI 0.177.1 used the same model and question in two fresh sessions. Both read `cart.ts` and `price.ts` in sequence and answered 126. There was one observation per setting.

| Prefetch | Second read | Input | Cached subset | Output | Input + output |
| --- | --- | ---: | ---: | ---: | ---: |
| On | Hit | 62,713 | 46,720 | 143 | 62,856 |
| Off | Direct | 62,893 | 46,848 | 210 | 63,103 |

Those counts include host context, tools and the turn's multiple model requests. Response lengths and cache states differed. This historical pair is separate from the 0.3.0 screenshot. Neither establishes a stable speed, cost or quota multiplier. Consult your provider's actual usage for billing.

## Troubleshooting

The Windows short-path matching fix shipped in 0.3.1. If an older task used an alias such as `DOCUME~1`, reselect the project and start a new task.

| Symptom | What to check |
| --- | --- |
| Codex disconnected | Install and sign in with official Codex. The app checks `FORESHADOW_CODEX_PATH` first, then PATH and the Windows Store installation. Correct an invalid override and relaunch. |
| Write session refused | Check official Codex sandbox readiness, workplace policy and folder permissions. Use read-only until available. |
| No prefetch hits | Expand tool rows. Built-in shell reads do not trigger Foreshadow. Try Local demo or explicitly request `foreshadow.read_file` for two related files. |
| Branch switch blocked | Select the Git root, check for staged, modified or untracked files, and finish pending reviews, tasks and terminal commands. Saving a checkpoint does not resolve a pending review. |
| API error or rejected history | Check the full path, model ID, key, service origin and tool support. Shorten the prompt or change the request budget in a new task. |
| Checkpoint missing | Select the original project directory under the same local account. Check that OS encryption is available and the 20-record limit has not been reached. |

For a process-local Codex override, close the running app, substitute the actual CLI location and run from the extracted folder.

```powershell
$env:FORESHADOW_CODEX_PATH = 'C:\path\to\codex.exe'
& '.\Foreshadow Agent.exe'
```

### Local data

Under `%APPDATA%\Foreshadow Agent\` on Windows, `history.json` stores project paths, messages, tool summaries and usage **in plaintext**. It retains up to 40 tasks and the latest 240 messages per task. `servers.json` contains plaintext plugin configuration. `checkpoints\*.point` holds separate encrypted snapshots. Deleting a task removes the local record and can invalidate its unsaved review. It does not delete project files, saved checkpoints or provider-side records. Keep secrets out of prompts and arguments.

## Build

From the repository root, use Node.js **22.12 or later** and npm. The first desktop installation needs the Electron runtime download. The source build uses the versions pinned in the lockfiles.

```powershell
npm ci
npm run build
npm --prefix desktop ci
node desktop/node_modules/electron/install.js
npm --prefix desktop test
npm --prefix desktop start
```

After closing the application, run the optional evaluations and Windows packaging command from the same root.

```powershell
node scripts/eval-prediction.mjs
node scripts/eval-context.cjs
npm --prefix desktop run package:win
```

The packaging command creates `desktop/dist/Foreshadow Agent-win32-x64`. The release ZIP is distributed separately. The desktop version and the [standalone CLI version](../package.json) are independent.
