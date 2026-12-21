# 复算和重新采集 / Recount and new runs

## 已发表数据 / Existing data

[实测分析](../../docs/EXPANDED.md) · [配对方案](PROTOCOL.md) · [数据字段和校验](report.cjs) · [只读工具回放](../verified/READS.md)

在仓库根目录或解压后的 results 目录执行。只需 Node.js 22.13 或更新版本，无须桌面客户端、账号、API 密钥及额外软件包。复算使用逐轮计数，不会向服务商发送内容。

Run these commands from the repository root or extracted results bundle. Only Node.js 22.13 or later is needed. The checks recalculate totals and intervals from exported measurements, compare the Markdown tables and site data, and verify the local replay counters. They cannot regenerate answers or regrade private output.

```sh
node scripts/expanded/recount.cjs
node --test scripts/expanded/report.test.cjs
```

For per-study details add `--verbose` to the first command. Use `--local` for only the offline trace and retrieval experiments. Result files exclude model responses, source bodies, provider logins, local workspace paths and tool text. Hashes are integrity checks on the inputs and serialized requests. The raw upstream responses remain private.

## 只复跑一项 / Rerun one study

真正重新调用模型需要相应的官方账号权限和可用额度。完整数据、客户端日志和答复放在仓库外的私有空目录。下例先准备 QuALITY 的输入并打印运行顺序。带有实际模型名称和实验编号的命令会产生用量。每次只运行选中的模型与实验，等待返回后再提交下一组。收集完成后，可以只统计这一组，无需复现其他全部实验。

Use a separate checkout of the candidate revision to run a historical comparison and a current checkout for the scorer. The exact runner revisions are recorded in the `revisions` field of [expanded-turns.json](../../docs/expanded-turns.json). Later code may disable a tested path based on the result. A run on later code tests that build. It cannot be labeled as a replication of a rejected candidate.

1. Build each required checkout with `npm ci`, `npm run build` and `npm --prefix desktop ci --ignore-scripts`. Use the same Node environment throughout. Prepare Python 3.11+ and, for the main tasks, [the original environment dependencies](../workbench-eval/requirements.txt). Use a separate environment for additional graders as documented in the linked protocols.
2. Sign in through the [official clients](../../desktop/README.md). Check the selected provider lists the required model and reasoning effort. Use `FORESHADOW_CODEX_PATH` when the Codex executable is outside the search path. Do not substitute another model. Review the public material and permissions before sending.
3. For a QuALITY restart run, obtain the original [v1.0.1 ZIP](https://github.com/nyu-mll/quality/tree/main/data/v1.0.1). The example uses PowerShell. Replace the four paths. The private parent directory already exists and the study subdirectory must be new.

```powershell
$runner = 'C:/src/foreshadow-cd1a2ea/scripts/expanded'
$scorer = 'C:/src/foreshadow/scripts/expanded'
$archive = 'C:/data/QuALITY.v1.0.1.zip'
Set-Location -LiteralPath 'C:/data/private-study'
python -B -X utf8 "$scorer/quality.py" $archive reading
Set-Location -LiteralPath ./reading
node "$runner/threads.cjs" --plan
```

4. Plan lines list the condition IDs by article. Run the complete first repetition for all articles, then the complete second repetition. Preserve the emitted order in each repetition. A model request with one ID can start a multi-turn conversation. Example for the first repetition of the first article, with IDs taken from the plan.

```powershell
$plan = @(node "$runner/threads.cjs" --plan)
if ($LASTEXITCODE -ne 0 -or $plan.Count -ne 6) { throw 'Check the six-article plan' }
$first = @($plan[0].Split(' ') | Where-Object { $_.EndsWith('-1') })
node "$runner/threads.cjs" codex @first
```

5. Repeat for the other article and repetition IDs. No retry for a low score. If the client fails mid-conversation, keep transport details and partial records privately. Restart that conversation from its first turn, using the same study, model, ID and order. Already completed records are skipped. Never concatenate answers from separate attempts.
6. From the completed private study directory, run the comparison. The last command reads local records only. An incomplete set, inconsistent controls or missing usage fields stops the comparison.

```powershell
node "$scorer/compare.cjs" --help
node "$scorer/compare.cjs" reading codex
```

### 实验目录与命令 / Study folders and commands

Each path below is relative to the private study root. Run the launcher inside that folder. Most launchers use `--plan` alone, then a provider (`codex` or `agy`) followed by a space-separated list of displayed IDs. The two table runners instead take the provider **before** `--plan`. Some studies use additional control builds or external grading. The last column is the study argument to `compare.cjs`, followed by the provider.

| 数据 / Input | 目录 / Folder | 运行脚本与评分 / Run and grade | 统计 / Compare |
| --- | --- | --- | --- |
| [Main and history](PROTOCOL.md) | `bench` | From an empty private root run `prepare.py` once. It also prepares `tasks` and `grading`. Run `live.cjs` from `bench`. Score repairs as below. | `primary`, `history` |
| [QuALITY](PROTOCOL.md) | `reading` | `quality.py ZIP reading`, then `threads.cjs` | `reading` |
| Pinned QuALITY | `retained` | `quality.py ZIP retained`, then `retained.cjs` | `retained` |
| Shorter QuALITY | `shorter` | `quality.py ZIP shorter --additional`, then `retained.cjs --additional` | `shorter` |
| [MultiHop-RAG](NEWS.md) | `briefs` | `briefs.py`, then `briefs.cjs` | `briefs` |
| [DataBench](TABLES.md) | `databench` | `tables.py`, `tables.cjs`, then `tables.py --grade PROVIDER`. Follow the additional-set flags and control checkout instructions. | `tables`, `tableCheck` |
| [LongBench Chinese](CHINESE.md) | `chinese` | `chinese.py`, `chinese.cjs`, then `chinese.py --grade PROVIDER` | `chinese` |
| [QMSum](MEETINGS.md) | `meetings` | `speech.py`, `speech.cjs` with the specified control, then `speech.py --grade codex` | `meetings` |
| [Known-file repairs](PROTOCOL.md) | `anchors` | From the prepared private root run `prepare.py --source --cached`. Run `repair-study.cjs` and grade each issue. | `anchors` |
| [Project tools](PROTOCOL.md) | `navigation`, `adjacent` | Prepare the public snapshots described in the protocol, then use `navigation.cjs` or `adjacent.cjs`. Grade each issue. | `navigation`, `adjacent` |

For each SWE-bench issue use the pinned upstream image and tests from [selection.json](selection.json) or [repairs.json](repairs.json). Pull the exact image before scoring. Run `python -B -X utf8 /path/to/grade.py CASE_ID --control-only` and then `python -B -X utf8 /path/to/grade.py CASE_ID` inside the applicable folder. Docker is required. Inspect the selected runner and use a disposable environment. The command executes candidate edits only in the test container with networking disabled.

The release builder `report.cjs --export` is for the original full experiment directory, including both providers, grading controls and separately excluded pilots. Use `compare.cjs` for independent runs. A fresh set has different client versions, cache conditions, hardware and provider load. Matching the historical numbers exactly is not an acceptance condition.
