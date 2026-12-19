# Two official clients · 双模型实测复现

[Results and limitations / 结果和限制](../../docs/PAIRED.md) · [SWE-bench replay](../../docs/PREDICTION_REAL.md)

Offline verification from the checkout root needs only Node.js 22 and Python 3.10+. It recalculates the paired totals from the public per-turn counters, validates pair membership and checks the website data. It does not re-grade private answers.

```sh
node scripts/paired/report.cjs --check
python -X utf8 scripts/swe-check.py
```

## Live rerun / 联网重跑

**Consumes quota.** Use Windows with Node 22, Python 3.13, curl, a running Docker Linux engine, and the official Codex and agy CLIs authenticated for the exact XHigh models. The adapter requirements are listed under [workbench-eval](../workbench-eval/). Use a disposable Python environment. Public attachments and task prompts go to the chosen providers. Do not publish raw answers, files, customer data or local logs.

**重跑会消耗模型额度。** 请在独立空目录准备临时样本，先在官方客户端中完成登录。原始输出留在本机。每个 case 都是新的隔离会话。下列顺序在第二遍反转开关。实际采集中，不同工作负载分批交叠，同一比较的开关顺序按组交叉，计时含外部服务波动。下面的顺序执行命令可减少机器负载重叠，无法复现服务端的缓存状态和延迟。

```powershell
npm ci
npm run build
npm --prefix desktop ci --ignore-scripts
$repo = (Get-Location).Path
$env:FORESHADOW_CODEX_PATH = (Get-Command codex.exe).Source
python -m pip install -r scripts/workbench-eval/requirements.txt
$work = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work
Set-Location $work
python -X utf8 "$repo/scripts/paired/prepare.py"
Set-Location bench19
$first = 'S36-off-1 S40-on-1 F12-off-1 T0-off-1 T11-on-1 G1-off-1 G8-on-1 W10051-off-1 L0-off-1 L70-on-1 L233-off-1 L366-on-1 L444-off-1'.Split(' ')
foreach ($provider in 'codex','agy') {
  foreach ($task in $first) {
    $id,$a,$rep=$task.Split('-')
    $b=if($a -eq 'on'){'off'}else{'on'}
    node "$repo/scripts/paired/live.cjs" $provider "$id-$a-1" "$id-$b-1" "$id-$b-2" "$id-$a-2"
    if ($LASTEXITCODE) {throw "Inspect the partial log before continuing."}
  }
}
python -X utf8 "$repo/scripts/paired/grade.py"
Push-Location ../tasks19
python -X utf8 "$repo/scripts/workbench-eval/rebuild.py"
Pop-Location
```

To regenerate the public tables in a **separate clean checkout**, run `node scripts/paired/report.cjs /absolute/path/to/bench19`. It writes the aggregate CSV, minimal turn records and site data there. The unmodified SWE-bench image must fail the target test and pass the 15 regressions. Candidate edits are applied only inside disposable, network-disabled containers. Docker startup, material preparation before the desktop request and independent scoring are excluded from user-turn timing.
