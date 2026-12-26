# Foreshadow Agent 2.0.3

In an isolated task, attach a preview of short input files and samples from larger ones to the first request. Review the task field before sending and undo the preview if needed. This setting starts off. Keep sensitive data out of the job.

Open **Plan → Isolated tasks** with Docker running. Choose a signed-in Astra or Neon client, fill the example, and confirm a metered run. Export `summary.json` to a new file. The expected subtotals are 200 for books and 35 for food, totaling 235. Only supplied text files are staged. The container has no network or host mounts. The model sees the goal and terminal observations. Checkpoints include plaintext excerpts locally. Avoid secrets and remove the job after reviewing the output.

Ordinary turns also support optional 3, 6 or 9 minute deadlines. Setup, generation and repairs share the same clock. Codex can receive one reminder during the active turn. Expiry requests cancellation. Check prior changes before a restart.

**English** · [简体中文](README.zh-CN.md) · [Install and connect](#install-and-connect) · [Predictive context](#predictive-context) · [Permissions and commands](#permissions-and-commands) · [Build](#build) · [Standalone MCP](../docs/DIRECT_MCP.md)

Foreshadow is a general-purpose desktop agent harness. You supply the goal and context. Your chosen model interprets the request, plans, calls tools and produces the answer. Foreshadow manages workspaces, permissions, context and task progress. It can prepare relevant passages, table statistics and referenced files, updating its forecast as tools run. Vision, tool use and reasoning quality depend on the model and service you connect.

## Execution checks

The composer starts in **Plan · Lite**, preserving the original question. Auto starts with Lite. With learning on, two distinct successes permit a short JSON trial. Two failures permit a Balanced trial. Heavy remains manual. Classic keeps the older path. The queue retains its existing permission flow.

1. In a read-only conversation, specify `report.md, summary.json(total), items.csv(id,due)` to require named sections, JSON keys and ordered table headers. Up to 12 names are supported. The reply stays in chat.
2. Optionally allow one additional, metered correction if a check fails. This only applies to the current read-only turn. Shared browser sessions, workspace writes and direct document export are excluded.
3. Enable strategy learning in **Workspace memory** and grade completed work in **Usage**. Reusing a verified hint is a separate experimental setting in Auto. It starts off. Pause learning or clear performance records at any time.

4. Under **Checks, source packing and repeat sampling**, use `unique items.csv.id` and `sum items.csv.due summary.json.total` on separate lines with the matching file list. Checks stay local. Failed corrections retain the first draft on screen. The provider may remember the revision. Missing usage blocks paid correction.
5. To opt into reversible source packing use separate lines for `<<<SOURCE orders.jsonl>>>` and `<<<END SOURCE>>>`. Canonical JSONL and Node TAP pass blocks must round-trip exactly and save at least 20% of characters. Exact quotes disable packing. Mute repeat alerts for intentional sampling. The app never forwards a request to Jev.

[2.0 trials and limitations](../docs/AGENT_V2.md) · [Settings screenshot](../docs/agent-v2/settings.png)

[Four-turn recording and captions](../site/demos/README.md) · [Two-model trials](../docs/EXPANDED.md) · [Read replays](../docs/PREDICTION_REAL.md)

## Add instructions while a task runs

- Press Enter during a run to queue a text follow-up. Shift+Enter inserts a newline. Edit, reorder, pause or remove up to eight follow-ups in the conversation.
- Once Codex confirms the active turn, Ctrl+Enter (⌘+Enter on Mac) steers it immediately. An unconfirmed message stays in the composer.
- Successful read-only turns can continue automatically. Confirm writes individually. Review paused queues after switching, cancellation, failure or restart. Saved queues require OS encryption.
- In read-only mode, a follow-up can use text already sent and still pinned. Check the attachment indicator. Foreshadow verifies the same text again before sending. If the pin is missing after unpinning, switching tasks or restarting, copy the question and reattach the source, or edit the follow-up to continue with text only. Each follow-up starts another model turn. Steering may also use more allowance.

![Workspace, model and material](../site/screenshots/workspace-en-012.png)

## Install and connect

The blue double-stroke mark identifies the app, sidebar and assistant responses. The glass interface supports light and dark themes, keyboard navigation and two languages. When the system requests reduced transparency, opaque gradients replace blurred surfaces. Switch the theme and language at the lower left.

The table lists the published **0.12.2** archives. Build 2.0 from this branch using the build instructions below.

| Platform | Preview | Installation |
| --- | --- | --- |
| Windows x64 | [Download ZIP](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-win32-x64.zip) | Unsigned preview. Extract the entire folder and run `Foreshadow Agent.exe` alongside its DLLs, `resources` and `locales`. |
| macOS · Apple silicon | [Download arm64 ZIP](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-darwin-arm64.zip) | Check **About This Mac**. Extract the archive and move the complete `Foreshadow Agent.app` bundle to Applications. |
| macOS · Intel | [Download x64 ZIP](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-darwin-x64.zip) | Follow the same installation steps with the Intel archive. |

Download the matching `.zip.sha256` from the [release page](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.12.2). In the download folder on Windows, run `Get-FileHash -Algorithm SHA256 -LiteralPath .\Foreshadow-Agent-0.12.2-win32-x64.zip` in PowerShell and compare the digest. On macOS run `shasum -a 256 -c Foreshadow-Agent-0.12.2-darwin-arm64.zip.sha256`, replacing `arm64` with `x64` on Intel.

**Mac stability testing.** Both Mac previews use ad hoc signatures. They lack an Apple Developer ID signature and Apple notarization. macOS may block launch. Keep system protections enabled. The [macOS guide](../docs/MACOS.md#english) covers installation, builds and feedback. We welcome reproducible issues with private details removed and pull requests with fixes.

### Codex and extra-high reasoning

1. Install the official Codex client and sign in there. Open **Connections and tools → Models** at the lower left and click **Check again**. If discovery fails, set `FORESHADOW_CODEX_PATH` to the absolute path of `codex.exe` on Windows or `codex` on macOS, then restart.
2. In a new task, select a specific model below the composer, such as `gpt-6.3-astra` if offered. Reopen **Models** and set **Reasoning effort** to **Extra high · xhigh**. Close the window and check the model and effort below the composer. The default model and models without advertised effort levels hide that setting.
3. After an answer, click the model button to branch with a different model or effort. You can also start a blank task. Foreshadow checks the selected effort on startup. XHigh controls reasoning. The app requests the default Codex service tier and does not turn on Fast.

Foreshadow starts the official local [Codex App Server](https://developers.openai.com/codex/app-server/) and exchanges JSON-RPC messages over standard input and output. The official program handles authentication and service requests. This integration runs without a reverse proxy and never extracts browser cookies or account tokens or exposes the account as a third-party API. Follow your provider terms and organization policy. [Inspect the adapter](codex.cjs).

![Model connections, Codex effort and Google Antigravity detection](../site/screenshots/connections.png)

### Google Antigravity, Neon and Claude

1. Install the official [Antigravity CLI](https://antigravity.google/docs/cli/headless/) and sign in with Google. Run `agy models` in a terminal to see the model list.
2. Select **Models → Google Antigravity → Check agy**. Return to the model picker below the composer. To use XHigh, choose `AGY · Gemini 4 Neon (XHigh)`, identified by `gemini-4-neon-xhigh`. If Google offers Claude, select its `AGY` entry. This route uses Antigravity permissions and quota. Model discovery alone cannot confirm a successful turn. Availability also depends on account, region and quota.
3. Try a short, non-sensitive text task. **agy supports read-only text chat, queue jobs and two-agent runs.** Attach text or use supported `@` references. Run OCR on images first. This route excludes interactive browsing, project writes, terminal access and custom MCP tools.

**Materials.** The Google adapter uses the standard preview for a group of long articles and lets the model read more from snapshots. Pooled excerpts reduced the initial text length but increased wall time and reported tokens. Known-file repairs also keep the standard preview. [See the measured results](../docs/EXPANDED.md).

**Long turns.** The progress line shows the elapsed time for the current turn. Foreshadow waits up to 15 minutes for a single `agy` answer. You can stop earlier. A timeout closes the connection without resubmitting your question. Provider charges may still apply to work already done.

**Data scope.** Foreshadow launches `agy` in a separate temporary directory. It stages supported references and text needed for further reading as snapshots. Explicit references can create snapshots even with prediction off. A completed turn removes the snapshots, and closing the session attempts to remove the directory. Follow-ups can retain conversation context. Review permissions and personal settings in the official CLI. A temporary folder and read-only tool rules alone cannot guarantee OS isolation. Foreshadow history, CLI sessions and provider records may retain input or output after snapshots are removed. [Inspect the adapter](agy.cjs).

### Other providers and the local demo

- **Claude API** Use your own [Anthropic Messages API](https://platform.claude.com/docs/en/api/typescript/messages/create) key. In **Other model APIs**, select Anthropic, enter `https://api.anthropic.com/v1/messages` and a model ID allowed for your key. This uses Anthropic API quota. Foreshadow leaves your Claude desktop sign-in untouched.
- **WorkBuddy** Version 0.12.2 has no direct WorkBuddy account integration. The [official Open API](https://open.workbuddy.cn/en/docs/openapi) requires developer registration, a third-party application, registered callbacks, scopes and user authorization through OAuth 2.1. Signing into WorkBuddy or installing CodeBuddy Code alone does not grant these permissions.
- **Other model APIs** Start a new task and open **Models → Other model APIs**. Choose a protocol, enter the full endpoint, a model ID with tool support and a key, then click **Use this API**. Supported paths include OpenAI-compatible `/chat/completions`, Anthropic `/v1/messages` and Gemini `/models/MODEL_ID:generateContent`. The Gemini path must match the model ID. Remote endpoints require HTTPS and a key. Only `localhost` and `127.0.0.1` may use HTTP or omit the key.
- **Stream a preview** Select streaming for OpenAI-compatible or Anthropic endpoints with SSE and separate reasoning and answer channels. For Gemini use `/models/MODEL_ID:streamGenerateContent?alt=sse`. Text appears provisionally. Tool calls are handled only after the full response passes validation. Check the record before resending an interrupted turn.
- **Local demo** No account is required. Use the top-right demo to try read-ahead on temporary files. Open **Read trail** to inspect prediction hits, direct reads and other cache reuse. The demo waits for prefetch to complete, so its timings cannot establish a speedup for real tasks.

## Start a task

1. Press **Ctrl+O** to open a folder or choose **New workspace**. Check the path and choose your model, permissions and prefetch strategy. Keep **Read only** for questions, analysis and exports.
2. Describe the goal, constraints and how to verify the result. Use `@` to mention a project file or select lines in a preview and click **Mention**. By default the model receives a path and line range. With **Predictive context** on, the request may also include excerpts from those lines. To provide material directly, drop or paste files or use the paperclip. Click an attachment name to review the extracted content.
3. Keep **Chat** to ask a question or let the model work in the project within its permissions. Select an export format for a separate file. Press **Enter** to send or **Shift+Enter** for a new line. Try “Cross-check the claims in the attachment against the project records. Cite evidence for each claim and flag any gaps.”
4. Follow the tool activity and results. When Codex supplies a plan, the conversation displays its pending, active and completed steps. Other turns show the actual tools and replies. Click a name under **Files this turn** to inspect text or use **Review** to check changes. Open a file or show it in its folder from the export card. You can also click **Export** on an existing reply.

## Long documents and recall

1. Enable Predictive context, then attach a document. Short sources stay intact when possible. Longer ones use local passage ranking. Whole-document requests keep paging available, subject to extraction and tool limits. Split very long sources and verify coverage.
2. Click **Pin** to share the text snapshot on later turns until you unpin, remove it or leave the chat. Images cannot be pinned. In eligible live threads Foreshadow can reuse earlier evidence and introduce relevant new sections. The source remains available to read. A turn can add zero source characters and still incur provider costs for earlier input.
3. Open prefetch settings to adjust the cache price relative to fresh input. Astra defaults to 5%. Other models get no assumed discount. Overrides last for this window per model. A character-based one- or three-turn estimate steers passage selection. The app does not reset provider threads. Open Forecast for coverage and Usage for reported counters and Astra Standard credit estimates.
4. Compatible API sessions keep plain questions and visible answers, which may quote sources. Temporary material envelopes and raw tool transcripts are excluded from replay. The active window retains up to 6 pairs and 24,000 characters. Recall uses a bounded memory store in that live session, up to 1,500 pairs or 2,000,000 characters including the window. It consumes the same tool budget. This is separate from local chat records and from provider-managed conversations.

## Predictive context

Click **Predictive context** below the composer in a foreground chat, check what may be shared and click **Enable**. The switch starts off. Your choice is saved locally per workspace. Without a folder it applies only to the current draft. Click again to disable it for subsequent turns. The separate **Adaptive prefetch** control governs file read-ahead. New jobs take the predictive setting from the composer when the queue opens.

**Try a task across sources.** Attach a CSV of bookings with column headers and a set of meeting notes. Check both previews. Open a workspace containing the policy document, mention a passage and send a request like this one.

> Compare the booking records and meeting notes against @guides/rules.md#L8-L17 for this month. Calculate attendance by venue and identify missing data. Explain discrepancies in two paragraphs, citing the sources and counting rules.

![Select a source, model and reasoning effort](../site/screenshots/brief-en-012.png)

### Choose your sources

- **Attachments** Foreshadow can extract outlines, passages, table statistics and source symbols locally. Where headers and types are clear, it can calculate totals, averages, missing counts and grouped summaries. Check units, filters and original rows. Truncated sources and explicit line selections skip whole-table aggregates.
- **Local table queries** Attach a complete rectangular CSV, TSV or single-sheet XLSX with a header. Codex and configured APIs with tool support can use `query_table` to filter, sort, group by one column and compute statistics such as the median. The limit is 320,000 UTF-16 units and 20,000 rows. Use the original reader for OCR, truncated or irregular tables. The tool is scoped to current-turn attachments.
- **Workspace mentions** Up to four eligible references in the current prompt can be selected. Use relative paths and forward slashes. Examples include `@notes.md`, `@notes.md#L12`, `@notes.md#L12-L26` and `@"meeting notes.md"#L2-L9`. Both ends are inclusive and lines start at 1. You can also press Ctrl+P, preview the file, select lines and click **Mention**. Only the first 256 KiB of the UTF-8 preview is available for each file. Out-of-range or unsupported references and unavailable previews may be skipped. Attach Office files and PDFs directly.
- **Sharing** Only current attachments and supported text files you explicitly mention in the current prompt can enter the predictive excerpts. Mentions inside materials, replies and memory notes cannot expand the selection. Check that the model may receive the content. A selected line range limits automatic extraction only. The model may still request other reads within existing permissions. Standard attachment excerpts and approved tool calls remain available when prediction is off.

### Read the forecast and actual activity

![Forecast, sources and reuse](../site/screenshots/forecast4-en-012.png)

When a question asks about a maximum or minimum in a supported table, the panel can show the locally calculated value and whether the answer mentions it. The other matches identify numbers in the shared passages, local calculations or your prompt. A matching string alone cannot verify the column, unit or reasoning. No extra model call is made and the original answer stays visible.

After sending, open **Forecast** at the top of the conversation for the latest turn. The app updates candidates using the goal, source types, export format and observed tool activity. Stages and scores rank likely next steps. A candidate such as verification or export cannot initiate writes, commands or network requests. Any execution plan from the model appears separately.

| Display | Meaning |
| --- | --- |
| Included chars | Text, indexes and statistics packaged with this turn. They can reduce later lookups or increase input tokens. Some steps refer to the same passage, so avoid adding the per-step sizes. |
| Prepared, Hit, Unused | The app may prepare up to 3,000 UTF-16 code units ahead of an attachment read. A hit requires an actual request covered by the prepared page. Unused results are discarded at the end of the turn. See **Read trail** separately for workspace file reuse. |
| API requests | In compatible API mode this counts model requests attempted in the turn. A response may contain several tool calls, and their results may lead to another request. The Codex App Server and agy both leave underlying inference request counts unavailable. A dash means unavailable. Tool calls and user messages are separate counts. |

**Preparation and budgets.** While you type, predictive context can index or analyze complete attachments of at least 32,000 UTF-16 units locally. One batch holds up to three sources and 800,000 units for about three minutes. Ready means prepared locally. The initial evidence budget is up to 20,200 units for ordinary sources, 5,900 for configured APIs or 39,700 for a single code repair attachment on official clients. Instructions, question length and provider affect the final size. Requests for full coverage, limited space or repeated read-backs can restore the usual preview. Check truncation flags and supply missing pages or cells separately.

[Public tasks, methods and limitations](../docs/EXPANDED.md)

## Task queue and two agents

Use Codex, Antigravity or a configured API for jobs and two-agent runs. Antigravity stays read-only. Separate jobs can use different models.

- **Queue a task** Choose a workspace and model, then open **Task queue** with **Ctrl+J**. Check the folder and model, enter a self-contained request and optionally select an export format. Click **Add to queue**, then **Start queue**. While scheduling is on, **Queue and run** starts new work as slots become available.
- **Concurrency and permissions** Up to 12 unfinished items can be queued. Two slots are shared with foreground tasks. Independent projects can run in parallel. Jobs in the same Git repository or nested folders run in sequence. If a job waits, check for terminal commands in the same project and resolve pending reviews or save a checkpoint. Each ordinary job starts a fresh session with up to 11,000 characters of input. By default it inherits no conversation, attachments, browsing grants, custom MCP servers or command approvals. Confirm writes per job. Writable API jobs prompt again at launch.
- **Queue with sources** Attach text in the composer, choose read-only, press Ctrl+J and check **Include**. Verify the names and model. Each single-agent job accepts up to six sources. In-memory queue copies share a 4.8 million UTF-16 unit limit. Remove the job to cancel its copy. On restart or retry, select the same workspace and model, then reattach the same sources in order. Names and contents are checked. The queue file omits the attachment bodies.
- **Two agents** Select this option and approve the extra usage. The prompt limit is 3,600 characters. Two independent read-only sessions use the same project and model, occupying both slots. One analyzes the task while the other reviews it. If both succeed, a third model turn synthesizes the results. Click **Analysis**, **Review** or **Summary** to inspect each stage. A complete run uses three model turns. Tool calls may lead to more requests. Check provider records for actual usage.
- **Compare answers** Open **Compare** after a pair finishes. A local check highlights numeric strings in both independent answers that are absent from the summary. It makes no extra model request. A change of units or notation can trigger a warning. Check the original evidence.
- **Pause and recover** **Pause queue** holds new starts. **Stop** interrupts an individual task and leaves prior changes in place. Pending jobs are encrypted locally in `queue.bin` when system encryption is available, otherwise they stay in memory. Nothing restarts automatically. For API jobs, reconnect the same protocol, endpoint and model. Inspect the files, click **Requeue read-only** and start the queue. Recovery starts a fresh read-only session with up to 2,200 characters from earlier results. The old process and write access are gone. Start a new task to authorize further edits. **Remove** deletes only the queue entry.

## Attachments and exports

| Feature | Scope |
| --- | --- |
| Documents | Up to six files per turn, each up to 16 MiB. Supported formats include DOCX, XLSX, PPTX, PDFs, UTF-8 text, Markdown, CSV, TSV, JSON and common source code. |
| Extraction | The app extracts text, cell values and slide text. Excel uses cached values without evaluating formulas. Encrypted files, embedded images and original layouts may be unavailable. |
| Images | PNG, JPEG or WebP, up to three per turn and 5 MiB each. Images count toward the six-file limit. Sending images directly requires a vision-capable Codex model. Click **OCR** on an image to replace it with locally recognized text for a text model. |
| PDF and OCR | Extraction first checks the text layer of up to 200 pages. If no text is found and the PDF has at most 200 pages, automatic OCR covers up to the first eight pages. Split longer scans. Scanned pages in mixed PDFs may be skipped. Local OCR supports Simplified Chinese and English. Verify page coverage, names and numbers before sending. |
| Long files | Extraction stops at 400,000 UTF-16 code units per file. With standard attachment handling, the model receives opening excerpts and, when available, passages matching the query. Codex and API models can use `read_material` during that turn to read up to 3,000 units per call, subject to tool limits. If the preview reports truncation, split the original or attach key sections separately. Use Pin to reattach a text snapshot for follow-ups until you leave the conversation. |
| Export | Word supports headings, lists and tables. For PowerPoint, use `#` for the cover title and `##` for sections. For Excel, supply Markdown tables or CSV / TSV with headers. Formulas are saved as text. Markdown preserves the original reply. |

Foreshadow creates a separate file locally under `Foreshadow\Exports` in your system Documents folder. This works with read-only project access. **Open** uses your system’s associated app. If export fails, save as Markdown first, then adjust the table or shorten individual sections.

## Web pages, previews and local servers

Click the globe at the top to open **Web and local servers**. In **Web page**, enter a public HTTPS URL or a local address such as `http://127.0.0.1:5173`. A separate temporary window opens without sharing your existing browser profile.

- **Share an excerpt** Choose **Attach text** or **Attach selection** and review the attachment before sending. Extraction is capped at 80,000 characters. The turn’s input budget still applies.
- **Allow interactive reading** For Codex or API models, select a workspace, click **Allow for this turn** and verify the URL. The model can read visible text, find a phrase and list links. Each visit to a listed same-origin link requires approval. Access lasts one turn, up to 15 minutes and 16 calls, subject to the model’s tool budget. Click × on the grant to revoke access. This tool has no sign-in, form-filling or download actions.
- **Static preview** Click **Preview app** when HTML appears in **Files this turn**. Preview snapshots static web files identified across turns in the current task. Local page storage survives refresh and resets when the preview closes. Supported assets include HTML, CSS, JS, MJS, JSON and SVG. Each file can be up to 256 KiB with a combined read budget of about 4 MiB. The window blocks external network access, downloads, pop-ups and page navigation. Existing dependencies, external images and backend services may be unavailable.
- **Development servers** Inspect the trusted project’s `package.json`, dependencies and scripts. Ensure Node.js and npm are available. **Local servers** looks for supported npm scripts in the root and common frontend and backend subfolders. Pick a script and port (1024–65535), review the command, click **Start** and confirm. Up to two servers can run. Inspect logs, preview the page when ready and click **Stop** when done. Install dependencies separately. Scripts run with your OS permissions and may ignore the requested host or port.

## Permissions and commands

**New tasks default to read-only access.** Choose the model, project permissions and prefetch strategy before the first message. Start a new task to change these settings. With **Allow edits**, files change immediately. Stopping a task leaves existing changes in place.

- **Codex** can edit files and run commands within its sandbox. Requests for additional privileges are declined.
- **Custom MCP servers** Under **Connections and tools → MCP tools**, add a trusted stdio server by name, absolute executable path (`.exe` on Windows) and arguments, one per line. Check the program and arguments before enabling it. Keep secrets out of arguments. Servers can run with your OS permissions. Changes apply to new foreground Codex sessions.
- **API writes** require a session confirmation. Check the service and folder before approving. The model can create supported UTF-8 text files and subfolders, or read existing text before replacing an exact match. The limit is 256 KiB per file. Hidden paths, sensitive files, links and some generated directories are excluded.
- **API limits** allow up to six tool calls per read-only turn and 16 per writable turn. Attachment reads count toward this total. The prompt, attachment excerpts and added instructions share a 12,000 UTF-16 code unit limit. Each serialized JSON request has a separate configurable budget. For larger tasks, split the work or adjust the budget in a new task.

### Running local commands

When starting a writable API task, you can enable **Allow command requests. Approve each command separately.** Commands run with **your OS permissions, outside the model sandbox**. Review the command and the scripts it invokes.

1. **Approve execution.** Check the service, folder and complete command. Approve a single run or decline. Declining disables further command requests for the turn.
2. **Choose what to share.** If the command produces output, inspect the displayed tail of up to 2,400 characters. Sharing sends this excerpt. If you decline sharing or there is no output, the model still receives the exit code. Withholding output leaves the command’s effects in place.

API command requests accept a single visible line up to 800 characters. The manual **Terminal** has its own confirmation and accepts up to 4,096 characters with the same OS permissions. Both share one terminal. Each run starts a fresh non-interactive process with a ten-minute limit. Windows uses PowerShell and macOS uses `/bin/sh`. Directory changes and variables do not carry over. Manual commands do not trigger automatic change review.

## Workspaces, history and privacy

Scroll up in a long answer and switch tasks. When you return, the app restores the paragraph and the expanded reads where possible. Click **Jump to latest** to follow new replies again. Reading positions last only for this window and are discarded if older messages have rotated out of history.

- **Folders** **New task** keeps the current directory. **New workspace** creates `Foreshadow\Workspaces\Task-…` under your system Documents folder. Sending without a selected directory creates one automatically. The OS determines the location of Documents.
- **Switch and find** Open an independent project with Ctrl+O and start a second task. When both slots are busy you can still draft a new task, open history or queue a job. Press Ctrl+K and enter two or more characters to search retained questions and answers locally. For a single character, select **Tasks**. Open a match and use Ctrl+F to continue in that conversation. Search makes no model call. Rename or pin a task in the sidebar.
- **Continue from an earlier turn** Branch at a completed answer or edit a past question. Choose a model and effort, find context by topic and review up to 5,000 characters. An edited question starts with the context preceding it. You choose when to send. The new branch defaults to read-only. Authorize edits separately. It shares the current directory, leaves files as they are and inherits no old attachments or temporary permissions.
- **Recover after a restart** Review the last saved messages and current files. Select **Restore task**, check or edit the excerpt and send to continue in a fresh read-only session. For an API task, reconnect the original endpoint and model. Processes, unsaved input and write access do not resume automatically. Save important drafts before quitting.

![Review a branch and choose a model, shown in Chinese](../site/screenshots/fork-012.png)

- **Review** **Files this turn** and **Review** cover eligible small text changes and may include concurrent edits. **Keep** ends that file’s undo option. Click **Undo** and confirm to attempt to restore the earlier contents. Keep backups or use Git. Choose **Save checkpoint** to preserve eligible undo actions across turns. Temporary snapshots may expire at the next turn or on exit.
- **Git** Open the repository root and click the branch button at the top to inspect changes. Before switching or creating a local branch, finish project tasks and terminal commands, resolve reviews and ensure the working tree and index are clean. Start a fresh model session after switching.
- **Sharing** Attachments are parsed locally. Once you send, the selected service can receive prompts, relevant context, file names, excerpts, requested ranges, attached images and tool results. Check what you may share first. The API key is held for the running session.
- **Local records** On Windows the history file is `%APPDATA%\Foreshadow Agent\history.json`. On macOS it is usually `~/Library/Application Support/Foreshadow Agent/history.json`. It stores paths, messages, attachment metadata, tool summaries, forecast traces, source labels and file names in plain text. It omits the original attachments, though replies may quote them. `servers.json` stores plugin settings in plain text. Checkpoints are encrypted separately. Deleting a task removes its local record. Manage workspaces, exports, saved checkpoints and provider records separately.

## Workspace memory and prefetch

Open **Workspace memory** in the sidebar. Notes, file habits and execution strategies work independently.

### Learn execution strategies by model and task

Enable this option and click **Save**. It defaults off. Metrics and grouping identifiers stay in encrypted local preferences. The harness keeps your model, reasoning effort and permissions and never sends an extra request to run a trial. It separates projects, providers, API connections, models, effort, task types and input sizes. If reading habits are also enabled, tool predictions use history from the same model and effort.

- Start an exploration, debug, edit or test task with adaptive prefetch. Multiple reads with no cache hits can prompt a balanced prefetch trial on a fresh session. Fixed prefetch modes, Git hints and existing habit settings take precedence.
- With predictive context enabled, the harness can omit duplicate metadata on fully included `@` files or try ordinary previews for unpinned long attachments. Explicit line ranges, full coverage requests, images and browser grants are excluded.
- Attach JSON records with a consistent shape to a fresh task. The harness may try sharing the field names if it can reconstruct the entire input in order and the expected saving is large enough. Requests for line numbers, formatting or exact quotes keep the original representation.
- Inspect preparation time, client time and decision reasons under **Usage**. The compatible API path also measures tool declarations and request size. In read-only mode it can read up to four distinct files concurrently, returning results in order. After two identical fully failed read-only batches, a third identical request stops before execution. Correct the path and continue.
- Rate the latest result in **Usage**. Two approved controls and two approved trials in distinct sessions are needed. Both time and tokens must fall by at least 5%, with pairwise checks and no increase in available credit estimates. Failures or sharp increases trigger fallback.
- Uncheck and save to pause. Start a new session to restore session-level prefetch. Confirm **Clear performance records for all projects** to remove the metrics without clearing notes or chats.

[0.12.2 scheduling pilot](../docs/SCHEDULING.md) · [0.12.1 repair and dispatch](../docs/LEARNING.md) · [0.12.0 baseline](../docs/EXPANDED.md)

### Other memory settings

- **Notes** Enter up to 900 characters each under **Across projects** and **This workspace**. **Save** stores encrypted notes locally. Click **Use once** to include them in your next prompt. Click × to cancel before sending. Switching tasks or folders clears this selection. Keep secrets out of notes. Sent content may appear in plain-text history.
- **Reading habits** Learning is off by default. Enable it and save to count file-type transitions in completed non-demo tasks among the 40 most recent tasks. The six categories are source, tests, types, entry, UI and data. Each pair counts once per task. For example, source → tests can promote existing test candidates only when observed in at least three tasks and accounting for at least 60% of transitions from source. The predictor receives 36 category counts without file names or contents from other projects.
- **Task paths** The same learning switch allows the forecast to use similar completed tasks among the latest 40. Each contributes at most one vote. A tool transition can promote an existing candidate when it receives at least three votes and at least 60% of relevant votes. The counts stay local. Enabling learning does not automatically send prior task contents to the model.
- **Reset** Confirm **Reset all** to erase the notes, turn learning off and ignore earlier signals. Manage conversation history separately. To stop predictive extraction for the workspace, turn off **Predictive context** below the composer.

Before sending, use **Prefetch and task options** to choose Adaptive, Smart, Balanced or Off. You can also enable local Git history for ranking. Adaptive prefetch uses imports, search results and recent hits to decide whether to read ahead. The trail covers reads through Foreshadow tools only. Prediction itself makes no model requests. Check your provider’s records for actual usage. [Read-ahead details](../docs/PREDICTION.md) · [API context budget](../docs/CONTEXT.md)

Open **Usage** to distinguish local tool reuse from model-reported tokens. A file hit can also come from a previous explicit read. Codex input tokens include cached input. For agy, use its reported total. Cache-read and thinking counters are reported separately and can overlap other counters. A response step does not establish a billable model request. Request bytes cannot be converted directly to tokens.

The Astra meter compares the share of input tokens served from cache with the share of estimated credits spent on cache reads. It shows the latest turn by default. Expand **Task total** to switch to cumulative values. In the recorded four-turn example, 74,452 cached tokens made up 90.8% of the input. They accounted for 0.74452 of 3.79792 estimated credits, or 19.6%. Incomplete or inconsistently priced totals have no chart.

![Inspect usage this turn and for the conversation](../site/screenshots/meter-en-012.png)

[Read-ahead, ordinary caching and timings](../docs/PREDICTION_REAL.md)

## Shortcuts

On macOS use `⌘` in place of `Ctrl` for the letter shortcuts below. Use `⌘W` to hide the window, the Dock icon or `⌘0` in the app to restore it, and `⌘Q` to quit.

| Action | Shortcut |
| --- | --- |
| Start a task or open a directory | `Ctrl+N` or `Ctrl+O` |
| Search actions, projects, task names and saved chat text | `Ctrl+K` |
| Open the task queue | `Ctrl+J` |
| Find a file and preview or mention it | `Ctrl+P` then `Enter` to preview or `Shift+Enter` to mention |
| Search this conversation | `Ctrl+F` |
| Pick a template or mention a project path | `/` or `@` |
| Add a line or recall the last prompt in an empty composer | `Shift+Enter` or `↑` |

## Build

Use Node.js 22.13 or later and npm from the repository root. The UI test uses a temporary profile and a local mock service.

```powershell
npm ci
npm run build
npm --prefix desktop ci
node desktop/node_modules/electron/install.js
npm --prefix desktop test
npm --prefix desktop run test:ui
npm --prefix desktop start
```

After closing the app, run `npm --prefix desktop run package:win`. The output folder is `desktop/dist/Foreshadow Agent-win32-x64`. `npm --prefix desktop run test:bundle` verifies the packaged sources, worker, OCR resources and native bindings using the bundled Electron runtime. `python desktop/scripts/archive-win.py desktop/dist` creates a new ZIP and SHA-256 file and checks every archived file against the unpacked build. Use Python 3.10+ and a fresh output directory if the same version already exists.

On a Mac, run `npm --prefix desktop run package:mac` to build for the current architecture. See [macOS build and verification](../docs/MACOS.md#english).
