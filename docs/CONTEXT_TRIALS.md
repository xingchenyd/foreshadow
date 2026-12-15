# 0.10 · Workspace trials / 真实上下文实验

[Measured rows and totals](context-workspace.json) · [Replay and history](CONTEXT.md) · [File predictions](PREDICTION_REAL.md) · [LongMemEval](../scripts/longmem/) · [GDPval and τ² components](../scripts/workbench-eval/)

## What changed / 实验范围

2026-12-15, Windows x64, Node 22.17, Codex CLI 0.177.1, logged in through the official ChatGPT client. GPT-6.3 Astra, xhigh, Standard. Both arms use the desktop Workspace and its regular material interface in an ephemeral read-only session. Both receive the same source and task, in the original turn order. Only predictive context changes. No tools were called in these recorded tasks. A provider usage event is not a model request count.

本轮基线是桌面常规附件预览，每轮最多从附件摘取 12,000 个字符，原本就可选择关键词命中段。对照开启预测上下文。此前直接发送整篇长文的结果不适用于这组对照。两组均走桌面 Workspace、官方 Codex app-server、临时只读会话。第一批 8 道长文题先试了 16,000 字符的预算，再将选段上限收紧至常规预算的 52%，留出来源标签、定位和补读空间。新设定冻结后才测另外两篇。短财报走原有完整附件路径，两组逐轮输入正文 SHA-256 完全相同。

### Live measurements / 在线结果

| Sample | Mode | Correct | Total tokens | Seconds | Credits* | Cold first turns* |
|---|---|---:|---:|---:|---:|---:|
| SCBench · all four | regular | 16/16 | 372,151 | 59.164 | 22.336 | 25.157 |
| SCBench · all four | policy | 16/16 | 318,058 | 50.388 | 14.764 | 20.407 |
| SCBench · held out | regular | 8/8 | 186,355 | 31.954 | 12.612 | 12.612 |
| SCBench · held out | policy | 8/8 | 161,146 | 22.607 | 7.554 | 10.375 |
| ConvFinQA | regular | 17/22 | 370,421 | 114.403 | 11.895 | 14.716 |
| ConvFinQA | policy | 18/22 | 373,255 | 126.579 | 15.192 | 15.192 |

* [OpenAI Standard credit card](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-plus-and-pro-plans) estimates per million tokens use 200 for uncached input, 10 for cached input, and 1,000 for output. Input already includes cached reads and output includes reasoning. Estimates are not account debits. Cold first turns reprice only the initial cached tokens at the full input rate. No cache was forced or disabled.

四篇 SCBench 的总 Token 降低 14.54%，累计墙钟时间缩短 14.83%。按实报计数折算下降 33.90%，但首轮命中缓存量分别为 14,848 和 29,696。将两组首问的缓存均按新输入重计后降幅为 18.88%，留出子集为 17.74%。这只是敏感性分析。财报组保留相同输入，结果不同反映单次模型运行和缓存波动，不能归因为策略提升。每条件仅一次，组内有依赖，不能将各轮当独立样本。首组试验中的宽预算发了 205,112 个 Token，高于对应基线 185,796。含试验共 84 次回答，38 个不同问题，折算 78.3592 积分。未测 Fast、套餐扣量、底层请求次数和其他模型。

For the four books, total tokens fell 14.54% and summed latency fell 14.83%. The estimated credit reduction falls from 33.90% to 18.88% if first turns are repriced as cold. Each arm ran once. Network, provider prefix reuse and stochastic outputs can dominate. The finance prompts are byte-identical between arms, so observed differences in that group do not establish a treatment effect. The first wide-budget pilot increased tokens on its eight questions. All 84 turns including that pilot are retained. No official leaderboard claim.

### Paired documents / 逐篇核对

| SCBench ID | Tokens · regular → policy | Seconds · regular → policy | Saved seconds | Cold first-turn estimate · regular → policy |
|---|---:|---:|---:|---:|
| S27 | 92,384 → 78,670 | 10.967 → 10.592 | +0.375 | 6.22903 → 5.01994 |
| S11 | 93,412 → 78,242 | 16.243 → 17.189 | −0.946 | 6.31527 → 5.01189 |
| S36 | 92,969 → 81,089 | 18.926 → 10.221 | +8.705 | 6.30850 → 5.21874 |
| S40 | 93,386 → 80,057 | 13.028 → 12.386 | +0.642 | 6.30393 → 5.15609 |

四篇分别少用 12.78% 至 16.24% 的 Token。耗时的改善集中在 S36，贡献了合计节省 8.776 秒中的 8.705 秒。其余三篇合计只快 0.071 秒，其中一篇更慢。这里保留所有题，单列数据用于检查结果对个别材料的敏感性。不能据此承诺固定加速比例。

Token totals fell on all four documents. One source, S36, accounts for 8.705 of the 8.776 seconds saved. The other three together saved 0.071 seconds, with one slower run. All four remain in the main results. This sensitivity check shows why the timing result should not be extrapolated.

### Samples and scoring / 样本与判分

- [Microsoft SCBench](https://huggingface.co/datasets/microsoft/SCBench/tree/283310bb8c5ba6909dd9a6b1be087d2937f76f6d/data) · four shortest English multiple-choice texts (zero-based 27, 11, 36, 40). Each question independently reattaches the document in the same thread. Only the current question and its answer choices are used to rank passages. Exact A–D scoring. No ungrounded control, so prior knowledge and guessability remain possible.
- [ConvFinQA](https://github.com/czyssrs/ConvFinQA/tree/cf3eed2d5984960bf06bb8145bcea5e80b0222a6) · three longest dev conversations, ties in source order (384, 12, 121). Each starts a new conversation with pre-text, original table and post-text. Later turns provide the question only. All three reports are from one company. Numeric comparison against exe_ans_list with relative tolerance 0.0001 and absolute tolerance 0.00001, explicit % divided by 100. No reference answer or future question is sent.
- 长文前两篇参与调校，后两篇用于留出验证。财报 3 组共 22 个问题，按从长到短选取。按轮记录累计计数与差分，并与适配器事件比对。耗时含建会话、准备材料和返回，排除初始登录检测。留出行已计入总体，不能相加。

### Reproduce / 复现

From the repo root, run `python -X utf8 scripts/context-score.py` to verify counters, pairing, scores and published totals offline. Node 22+, Python 3.10+ and curl.exe are needed for the optional Windows rerun. The following **uses paid or metered model capacity**. Use a fresh directory. The historical pilot is preserved in JSON and is excluded from the current policy rerun.

```powershell
npm run build
$repo = (Get-Location).Path
$env:FORESHADOW_CODEX_PATH = (Get-Command codex.exe).Source
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
Push-Location $dir
python -X utf8 "$repo/scripts/context-data.py"
node "$repo/scripts/context-trial.cjs" controlA F384/regular F121/regular
node "$repo/scripts/context-trial.cjs" controlB S27/regular
node "$repo/scripts/context-trial.cjs" mixed S11/regular F12/policy F12/regular F384/policy F121/policy
node "$repo/scripts/context-trial.cjs" short S27/policy S11/policy S36/regular S36/policy S40/policy S40/regular
python -X utf8 "$repo/scripts/context-score.py" .
Pop-Location
```

### Other evidence / 其他验证

- 43 条 [SWE-bench 轨迹](PREDICTION_REAL.md)回放 426 次 Python 文件读取。默认预取未使用字节减少 39.59%，命中仍为 5/20，最终独立留出组持平。Only offline I/O attribution was tested.
- [LongMemEval S](../scripts/longmem/) 排除拒答题后 470 题。完整证据覆盖从仅近 6 对时的 6 题变为至多 1、3、6 次主题回查时的 95、216、286 题。Retrieval coverage only. The model may choose different calls, and multiple lookups consume the tool budget.
- [GDPval 与 τ²-bench](../scripts/workbench-eval/) 分别验证公开办公附件解析及真实零售读取的预算处理。No simulated customer, action success, document quality score or end-to-end ranking.
