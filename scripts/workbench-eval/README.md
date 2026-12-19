# GDPval and τ²-bench · 公开多轮任务

The [paired runner](../paired/) uses this local environment. It returns each next request, renders structured model answers, and checks the resulting documents or simulated database. Results cover selected public tasks with a fixed interaction protocol. Official leaderboard scores require different harnesses and evaluators.

0.11 使用公开题目和原始附件，脚本固定用户话术、返回结构和检查项目。模型承担分析、数字计算、内容写作和操作选择，适配器负责排版、执行和核验。未采用官方用户模拟与文档质量评审。不能把通过率当成官方总榜成绩。

## Tasks and checks · 任务和判据

| Case | Public source | Turns | Acceptance checks |
| --- | --- | ---: | --- |
| G1 | [GDPval](https://huggingface.co/datasets/openai/gdpval/tree/11e7900cdcac61bc4daf59e65feb238acda98fbf) train row 1 | 2 | Reopen the Excel P&L. Check concert dates, locations, withholding rates, revenue, four expense categories, source subtotals and net income. |
| G8 | GDPval train row 8 | 2 | Reopen Excel and PDF. Compare dates and section numbers in 51 entries. Check seasonal notes, memo headers, volunteer duties, caller guidance and disruption recovery using text rules. |
| T0 | [τ²-bench retail](https://github.com/sierra-research/tau2-bench/tree/d92229001ad574251e4696545abcae1e74c3edaf/data/tau2/domains/retail) task 0 | 3 | Authenticate, propose a two-item exchange, submit confirmed operations. Compare the entire final database with a reference execution. |
| T11 | τ²-bench retail task 11 | 3 | Authenticate, handle a cross-refund request and return both orders to the original payment methods. Check proposal consistency and compare final database states. |

**GDPval** uses complete source tabs or PDF text. G1 checks USD with one cent of tolerance and rates within 0.0000001. The follow-up specifies how to classify ambiguous travel costs. G8 preserves the historical schedule, fixes the memo date to 2026-12-19, and uses English text checks. A phrase match can miss a valid paraphrase or accept poor advice. A generated file can fail these checks.

**τ²-bench** uses scripted customers. After identity verification, the driver supplies relevant read results. A proposal requires a nonempty customer message and the expected order identifiers. The simulated customer confirms on a fixed script. Only unchanged operation lists can execute. The driver applies writes sequentially in memory. An invalid action, mismatched proposal or wrong final state fails the case. This does not rate the explanation, independently judge consent language, or score the agent's choice of read calls.

The SHA-256-pinned [retail tools](https://github.com/sierra-research/tau2-bench/blob/d92229001ad574251e4696545abcae1e74c3edaf/src/tau2/domains/retail/tools.py), [data model](https://github.com/sierra-research/tau2-bench/blob/d92229001ad574251e4696545abcae1e74c3edaf/src/tau2/domains/retail/data_model.py) and [name matching](https://github.com/sierra-research/tau2-bench/blob/d92229001ad574251e4696545abcae1e74c3edaf/src/tau2/utils/text_match.py) come from official upstream files under the [Sierra Research MIT license](https://github.com/sierra-research/tau2-bench/blob/d92229001ad574251e4696545abcae1e74c3edaf/LICENSE). The adapter retains selected method bodies, omits framework decorators and unrelated tools, and uses Pydantic BaseModel as the database base class. The reference action list stays inside the evaluator. Model responses are parsed as JSON and spreadsheet text is inert.

G1 将工作簿三个页签转成文本，模型给出各场收入和两类来源的费用数据，程序生成包含损益表和场次明细的工作簿。金额允许 0.01 美元的舍入差。G8 从三页 PDF 提取排班并生成 XLSX 和 PDF，核对 51 个日期区间与辖区，文案使用字段和关键词检查，可能误判。零售任务使用固定用户脚本，选择官方工具方法执行模拟写操作，校验整个数据库。身份确认、方案提交、确认后的实际写操作由回答驱动，读取记录与发送确认由脚本完成。身份或提案错误会提前终止。

## Reproduce · 复现

Use a dedicated scratch directory outside the repository. Tested on Python 3.13.9 with [these package versions](requirements.txt). The prepare command downloads public inputs and verifies hashes. Tests and replay run offline and need no model accounts.

从仓库根目录开始。下例使用当前 Python 环境，建议先激活独立虚拟环境。准备阶段需要联网。后续校验和本地重建不调用模型。

```powershell
$adapter = (Resolve-Path ./scripts/workbench-eval).Path
$work = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path "$work/tasks19" -Force
python -m pip install -r "$adapter/requirements.txt"
Push-Location "$work/tasks19"
python -X utf8 "$adapter/live.py" prepare
python -X utf8 "$adapter/test_live.py" -v
Pop-Location
```

### Local interaction protocol · 本地交互协议

Run each command in `tasks19`. The sibling `bench19` directory holds paired logs. See [the paired runner](../paired/) for live sessions, which consume provider quota. Keep input fixtures and logs outside both Git and the model's working directory.

1. `python -X utf8 /path/to/live.py start G1` returns JSON with `done=false`, `text`, and `materials`. Each material has a name and text.
2. `python -X utf8 /path/to/live.py step G1` accepts a UTF-8 JSON array of all answer strings on stdin in conversation order. Send each new question and materials to the same model session.
3. The final response contains `done=true`, `pass`, and named boolean `checks`. Supply `--out G1-run` on the last step to retain generated files in a new or empty child directory.
4. After collecting logs, run `python -X utf8 /path/to/rebuild.py` in `tasks19`. It reads `../bench19/{codex,agy}/{G1,G8,T0,T11}-{off,on}-{1,2}.json`, validates metadata and replays each verdict. `--partial` tolerates missing runs. Results go under `../bench19/products/` with a local `audit.json` receipt for each run. A changed verdict or altered output file raises a replay error. Use `--products other-name` to retain a new set without overwriting prior outputs.

在同一临时目录中调用 `live.py`，每次将任务的历次回答以字符串数组传入。重建时，`rebuild.py` 逐项核对已记录的判据、文件校验和与运行元数据。可使用 `--partial` 先核对已完成的任务。请将原始数据、包含虚拟客户资料的日志与文件保留在本地。每轮的模型耗时和独立 Python 环境的材料准备时间应分开报告。

## Earlier component checks · 0.10 离线组件验证

These are offline component checks. No model, user simulation, mutation, score for task completion or inference about billing. The downloader retrieves public fixtures, verifies SHA-256 digests and removes the temporary directory when finished. No reference document, prompt or retail record is distributed here.

从仓库根目录执行 `python -X utf8 scripts/workbench-eval/run.py`。需要 Python 3.10+、Node 22、已安装的 desktop 依赖与公网读取权限。脚本只用官方题面做本地关键词索引，数据中的指令不会执行。版本、题号、引用附件、校验和见 [sources.json](sources.json)，汇总见 [results.json](results.json)。

## [OpenAI GDPval](https://huggingface.co/datasets/openai/gdpval)

从 train 前 15 项选择 5 份小型材料，覆盖两份 XLSX、两份 PDF 和一份 DOCX。桌面 parseFile 均返回非空文本且未标记截断。将原题和解析文本传给共享 selectEvidence，用 1,500 与 6,000 UTF-16 码元预算校验每个片段的原文位置、顺序和上限。

按文件统计题目和全文共有的不同英文词（长度至少 5）或数字串（至少 3 位），再数选段保留多少。6,000 预算下为 56/57，直接取相同预算的开头也是 56/57。1,500 预算下，第 1 行材料因要求完整覆盖而返回 coverage，第 8 行 PDF 只保留 2/4，直接取开头保留 4/4。行号从零开始。这项词汇代理指标无法证明事实充分性或表格完整性。

## [τ²-bench retail](https://github.com/sierra-research/tau2-bench/tree/d92229001ad574251e4696545abcae1e74c3edaf/data/tau2/domains/retail)

按官方参考动作顺序将 get_order_details、get_product_details、get_user_details 参数映射到初始数据库，不执行工具。114 题中 65 题有可映射记录，共 272 次读取，另有 7 个参数未匹配。每题在单轮 TurnContext 中逐次加入模拟调用与原始记录并以 OpenAI 格式序列化，检查调用标识、最新记录标识和完整内容。

| JSON 字符预算 | 成功序列化 | 最终完整保留 | 重复合并 | 其余裁剪 | 各题最后一项保留标识 |
|---|---:|---:|---:|---:|---:|
| 12,000 | 272 | 249 | 16 | 7 | 65/65 |
| 32,000 | 272 | 256 | 16 | 0 | 65/65 |

这里固定短提示词、空工具定义，不模拟写操作、状态变化、用户或完整官方工具返回格式。预算以序列化字符计，和模型 Token 的价格没有直接对应关系。
