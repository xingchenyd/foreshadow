# Terminal-Bench 2.1 离线容器对照

这组实验想测量一个问题。任务中途停下时，容器里留下的文件是否已经通过了独立验收？Agent 的「完成」声明和超时信号均不直接决定得分。只要基础设施正常，每次都要在终止代理进程后运行题目原有的验证器。

## 题目和对照

从 [Terminal-Bench 2.1 固定提交](https://github.com/harbor-framework/terminal-bench-2-1/tree/12b7565679ce5006230b820666353673a133db93/tasks) 选取 12 道无需联网即可完成的任务。覆盖文件与日志、数据库、日程、Git、并发、编译、解释器、压缩和电路。上游标注的难度分布为 1 易、8 中、3 难。按题目类型、离线可行性和环境验证情况选题，样本不能代表全部 89 题。

下表是环境校验数据。正对照运行原作者提供的解法，负对照在全新容器中直接交卷。每道题按验证器写出的二值 reward 计 0 或 1 分，分项检查仅用于诊断。

| 题目 | 难度 | 上游代理限时 | 参考解通过的 pytest 分项 | 空提交通过的分项 |
|---|---|---:|---:|---:|
| cancel-async-tasks | 难 | 900 秒 | 6/6 | 0/6 |
| constraints-scheduling | 中 | 1200 秒 | 3/3 | 0/3 |
| log-summary-date-ranges | 中 | 900 秒 | 2/2 | 0/2 |
| fix-git | 易 | 900 秒 | 2/2 | 0/2 |
| regex-log | 中 | 900 秒 | 1/1 | 0/1 |
| sqlite-db-truncate | 中 | 900 秒 | 1/1 | 0/1 |
| multi-source-data-merger | 中 | 900 秒 | 3/3 | 0/3 |
| schemelike-metacircular-eval | 中 | 2400 秒 | 1/1 | 0/1 |
| large-scale-text-editing | 中 | 1200 秒 | 5/5 | 0/5 |
| polyglot-c-py | 中 | 900 秒 | 1/1 | 0/1 |
| circuit-fibsqrt | 难 | 3600 秒 | 3/3 | 2/3 |
| write-compressor | 难 | 900 秒 | 3/3 | 0/3 |
| 合计 | | | **31/31** | **2/31** |

参考解全部通过，空提交 0/12。空容器里的电路任务已有初始文件，所以文件存在与规模检查可通过，功能检查失败。这也是必须统计整题成功率的原因。每题的原始 reward、分项计数和报告摘要见[正负对照记录](../scripts/bench/tb-controls.json)。报告摘要对去除首尾空白后的 CTRF 原文计算 SHA-256，其中含有运行时间，复跑会变化。

这 24 次环境校验与模型作答分开统计。预检阶段发现多源数据任务的依赖搜索路径有误，在进入模型实验前改为单目录并重跑该题两项对照。缺少 CTRF、计数冲突或环境初始化失败均按基础设施错误处理，不能计作模型答错。

## 实验边界

- [μ 的公开协议](https://github.com/qybaihe/mu/blob/d5e3ea41706b62113ebd8ad0180570d0d9df99f4/docs/benchmarks/terminal-bench-2.1.md)运行了 Harbor，对 88 题分别比较三次尝试。本地使用自有 Docker 适配器，模型、代理工具、并发度、轮次上限和覆盖范围均不同。只能在本次相同任务、相同预算的组之间比较。完整官方评测另见 [Terminal-Bench 文档](https://github.com/harbor-framework/terminal-bench-docs/blob/main/content/docs/run-terminal-bench-2-1.mdx)。
- [固定清单](../scripts/bench/tb-lock.json)记录上游版本、各题原始镜像的内容摘要、题面和验证文件校验值、CPU、内存及时间配置。容器使用 linux/amd64，按各题配置限制 1 核和 2048 MiB 内存，禁用联网及主机目录挂载。另有限制进程数量，未逐容器预留 10 GB 存储空间。部分上游题目允许联网，此处为两组统一关闭。
- [容器适配器](../scripts/bench/tb-run.cjs)通过独立的 Docker 容器 ID 区分并发运行。执行阶段读取原始题面，在镜像自带目录运行 Bash。参考解和私有检查脚本都留在外部。交卷时先以零宽限时间重启容器，终止包括后台写入进程在内的全部代理进程，保留容器可写层。随后才注入验证器。
- 验证阶段使用本地缓存的 uv 0.9.5、CPython 3.13.9、pytest 8.4.1、pytest-json-ctrf 0.3.5 以及需要的额外依赖。将 `tests/test.sh` 开头的联网安装步骤换成离线准备，保留安装后所有检查、输入再生成、pytest 参数和分数写入逻辑。日志统计任务的参考解所需 grep 和 coreutils 已在镜像中，跳过该解脚本中的 apt 安装。没有修改任何题目的检查条件。
- 模型运行时间、容器准备和独立评分分别记录。即便模型触发限时，也要根据落盘结果区分「超时仍通过」和「超时且未通过」。回合耗尽、客户端异常和命令超时应另列。参考解的解释器与大文件编辑评分分别约 212 秒、168 秒，评分时间不能加入代理耗时。

## 复现实验环境

需要 Node.js 22、Python 3.10 及以上、Git、curl 和已启动的 Docker Linux 引擎。将私有缓存放在 Foreshadow 仓库与模型工作区之外。下列命令只校验环境，未调用外部模型。首次准备会拉取锁定的仓库文件、镜像和 Python 依赖。

```powershell
$root = Join-Path $HOME 'foreshadow-tb-private'
python -X utf8 scripts/bench/tb-cache.py $root
node --test scripts/bench/tb-run.test.cjs
node scripts/bench/tb-isolation.cjs $root
node scripts/bench/tb-run.cjs oracle regex-log $root
node scripts/bench/tb-run.cjs blank regex-log $root
```

若只需试验单题，可在准备命令后加 `--task regex-log`。隔离检查使用两个同名逻辑试验验证工作区彼此隔离、评分前看不到私有测试、检查点仍可读、后台写入已终止、同一容器无法重复评分。

复跑所有参考解与空提交可执行以下 PowerShell 循环。

```powershell
$tasks = (Get-Content scripts/bench/tb-lock.json -Raw | ConvertFrom-Json).tasks.PSObject.Properties.Name
foreach ($task in $tasks) {
    foreach ($mode in 'oracle', 'blank') {
        $row = node scripts/bench/tb-run.cjs $mode $task $root
        if ($LASTEXITCODE) { throw "Verifier setup failed for $task" }
        if (($row | ConvertFrom-Json).pass -ne ($mode -eq 'oracle')) { throw "Unexpected control result for $task" }
        Write-Output $row
    }
}
```

模型试验通过 [long-live.cjs](../scripts/bench/long-live.cjs) 为不同条件分别新建容器。运行中的模型只获得自身题面和所执行命令的输出。仓库中保留清单及汇总验证数据，题面、参考解、私有测试和原始模型轨迹不进入发布包。

## 复核模型试验的私有记录

在本轮 R3 私有运行目录上执行下面的命令。这里使用包含 plan.json、private 和 tb 三项的父目录。检查器将计划与执行、评分、合并三份记录对照，核验题面摘要、模型、控制器、每题原始限时和两组统一的 24 轮上限。分项数量必须与正对照一致，重复的验收报告摘要会报错。

~~~powershell
node scripts/bench/tb-audit.cjs $runRoot
~~~

运行中可附加 --partial 查看待评分和基础设施异常数。结束后应去掉该选项。该核对检查已保留的记录，无法从摘要还原原始报告或独立证明远端模型身份。
