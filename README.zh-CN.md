[English](README.md) · **简体中文** · [官网](https://xingchenyd.github.io/foreshadow/?lang=zh-CN) · [使用指南](desktop/README.zh-CN.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow

**[2.0.1 新一轮对照](docs/AGENT_V2_R2.zh-CN.md)** · [复核 μ 与真实 Jev 实验](docs/KEV_R2.zh-CN.md) · [交付验收规则](docs/VERIFICATION.zh-CN.md) · [脱敏计量](docs/agent-v2/r2-trials.json)

2.0.1 仍为开发预览。新版按任务反馈选择介入时机，支持核对金额、引用和编号，并可选择压缩 JSONL 和 Node TAP 记录。新旧两版的公开题得分持平。压缩组的两个模型都节约了 Token，耗时均有增加。

**[Agent 2.0 开发预览与实测](docs/AGENT_V2.zh-CN.md)** · [执行设置](desktop/README.zh-CN.md) · [0.12 系列历史对照](docs/ARCHITECTURE.md)

本分支提供 2.0 源码。下方公开下载仍指向 0.12.2。桌面版本与独立 MCP 包分别编号。

**模型还在思考下一步，Foreshadow 已经在本机准备可能用到的材料。**

Foreshadow 是一款通用桌面 Agent 运行环境（Agent Harness）。你选择工作区和模型，说明目标及验收条件。模型决定如何拆解任务，Foreshadow 管理工具权限、任务队列和工作记忆，记录执行过程，并在本机提前准备相关段落、表格统计和可能用到的文件。

**[下载 Windows x64 版 0.12.2](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-win32-x64.zip)** · [校验文件](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-win32-x64.zip.sha256) · [发布说明](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.12.2) · [实机演示](https://xingchenyd.github.io/foreshadow/#demo) · [录屏 MP4](site/demos/agent-0.12.0.mp4) · [实测对照](https://xingchenyd.github.io/foreshadow/#trials)

[macOS · Apple Silicon](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-darwin-arm64.zip) · [macOS · Intel](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.2/Foreshadow-Agent-0.12.2-darwin-x64.zip) · [安装与验证](docs/MACOS.md) · [欢迎稳定性测试与 PR](https://github.com/xingchenyd/foreshadow/issues/1)

Windows 预览版未签名。两个 Mac 包使用临时签名，未经 Apple 公证。[原生打包与自动化测试](https://github.com/xingchenyd/foreshadow/actions/workflows/macos.yml) · Mac 快捷键用 ⌘ 代替 Ctrl。

### [两种架构与各自的实测](https://xingchenyd.github.io/foreshadow/?lang=zh-CN#architectures)

[预测式上下文 · 0.12.0](https://xingchenyd.github.io/foreshadow/?lang=zh-CN#trials) 使用本地预读和原文复用。[自适应执行 · 0.12.2](https://xingchenyd.github.io/foreshadow/?lang=zh-CN#adaptive) 保留这些能力，还能按模型和任务选择策略。两组实验使用不同任务，降幅只在各自的对照组内计算。

**[0.12.0 实测基线与下载](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.12.0)** 保留了原有预测策略和开发阶段的分项对照。以下是 Astra 极高在四组复测里的表现。百分比表示相对同组对照的总量降幅。

| Astra 分项复测 | 通过数，常规 → 候选 | 少用 Token | 少用时间 | 预估少用 Standard 积分 |
| --- | ---: | ---: | ---: | ---: |
| SWE-bench 已知源码修复 | 16 → 16 / 16 | **56.69%** | 14.24% | 38.64% |
| DataBench 新题 | 60 → 60 / 60 | **51.53%** | 17.21% | 53.27% |
| QuALITY 保留长文 | 113 → 117 / 120 | **40.55%** | 17.51% | 57.42% |
| MultiHop-RAG 答案与出处 | 65 → 67 / 72 | **41.78%** | 35.34% | 47.18% |

源码修复只有 8 个问题，每题重复两次，耗时降幅的区间跨零。五类主实验合计，Astra 检查结果保持 162/174，Token 减少 16.99%，耗时增加 3.86%。Neon 的 DataBench 只采集到 11/12 对，未评分，整组排除。[完整结果、版本与区间](docs/EXPANDED.md)

**[0.12.2 自适应执行与逐轮数据](docs/SCHEDULING.md)** 两道模拟构建队列调度题分别试用默认记录和共享字段名。两款真实模型的 8 次作答都通过本地检查。

| 模型 | 合计耗时 | 总 Token | 第三题自动选择 |
| --- | ---: | ---: | --- |
| Astra | 18.219 → 17.254 秒（−5.30%） | 34,958 → 32,911（−5.86%） | 第二题慢了 16.74%，保留默认，通过 |
| Neon | 49.505 → 38.443 秒（−22.35%） | 36,994 → 33,248（−10.13%） | 沿用共享字段名，通过 |

第三题只验证选中的策略。历史五类任务的离线回放中，两款模型的总耗时略降，Token 反而增加。长期双项收益仍待验证。兼容 API 的独立读文件并发和失败重试控制另有离线测试。

**[0.12.1 执行策略与实测](docs/LEARNING.md)** 在工作记忆中可选开启按模型和任务学习。默认策略仍可用。两道新修复题分别用默认与精简上下文完成，两款模型两组均通过 2/2。Astra 耗时减少 0.65%，Token 减少 0.60%。Neon 耗时减少 9.23%，Token 减少 1.11%。两者均未达到双项 5% 的试用条件，下一题都回到默认。尚无证据表明持续使用会稳定提速和节省用量。新旧实验任务不同，不能按百分比给版本排名。

[![Foreshadow Agent 的工作区、模型选择和任务输入区](site/screenshots/workspace-012.png)](site/screenshots/workspace-012.png)

### 从一篇报道到一份 Word 备忘录

[观看 51 秒实机演示](https://xingchenyd.github.io/foreshadow/?lang=zh-CN#demo) · [材料、操作与中英文字幕](site/demos/README.md)

在输入框附上报道，点「保留」，打开「预测上下文」。第一轮询问一家企业为何选择共享办公室，第二轮比较两种计费方式，第三轮加入八人团队和扩员假设，最后生成带有依据和待确认项的 Word 备忘录。点击「预测路径」查看实际发出的片段，再去「用量」核对每轮与整段对话的开销。画面来自 Windows 上的真实 Astra 极高会话，剪短了等待时间。

| 保留材料，分轮追问 | 检查用量，核对缓存 |
| --- | --- |
| [![附上报道并保留](site/screenshots/brief-012.png)](site/screenshots/brief-012.png) | [![本轮与累计用量](site/screenshots/meter-012.png)](site/screenshots/meter-012.png) |

### 预测能帮到哪里

- **输入时准备。** 本地分批建立长文索引，表格等材料由独立线程处理。发送时按问题、来源、已交付的证据和最近续读情况选择片段。来不及准备或预计收益太小时，仍能照常发送。
- **执行时复用。** 提前读取可能需要的源码，按实际请求交付。重复搜索和行范围读取可以复用同一份已校验的索引。应用不会为了猜测下一步而调用另一个模型。
- **中途改变方向。** 从某轮回答创建分支，换一个模型复核。需要的原始附件可重新添加。也能编辑之前的问题，先检查要携带的对话节选。原会话保留，文件仍在同一个工作区。

**什么时候值得打开？** 在 335 道 SWE-bench Verified 留出题的 3,399 次读取回放中，加入题目路径等线索后，实际采用的预读占比从 43/185（23.2%）升到 107/220（48.6%）。在 5 毫秒间隔下，比只用普通缓存慢约 1%。Astra 极高在 MultiHop-RAG 样本的答案与出处同时正确数从 65/72 提高到 67/72，总耗时减少 35%。同一模型在主实验的五组基准上合计却慢约 4%。结果依赖材料、模型与任务。

[双模型实测与逐轮数据](docs/EXPANDED.md) · [预读回放](docs/PREDICTION_REAL.md) · [架构选择](docs/ARCHITECTURE.md) · [DeepSeek Harness 原生插件](integrations/dsh/) · [下载 DSH 0.2.0 插件](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.0/dsh-foreshadow-0.2.0.tgz)

## 从目标到可检查的结果

1. **选择工作区。** 按 `Ctrl+O` 打开已有目录，或新建独立工作区。直接描述需求。用 `@` 引用文件，拖入材料，或从独立浏览窗口添加选中文字。发送前可预览附件。
2. **选择执行权限。** 默认只读。需要创建或修改文件时，切换为「允许写入项目」。模型返回执行计划时，对话会显示步骤和进度。写入直接落盘，停止任务不会自动撤销。
3. **跟踪执行。** 按 `Ctrl+K` 查找任务、项目和操作。任务队列可暂停调度，重启后由你手动续排。可另行确认使用双 Agent，让两次独立只读分析和一轮汇总共同回答问题。三轮都会产生模型用量。
4. **检查成果。** 查看工具记录、读取轨迹与文件差异，预览静态页面，或确认启动本地 npm 服务。可导出模型回复，或为支持的文件改动保存加密检查点。审查范围有限，重要工作请保留版本记录。

[![从指定轮次开启独立的对话分支](site/screenshots/fork-012.png)](site/screenshots/fork-012.png)

## 预测上下文

在输入框下方点「预测上下文」，核对发送范围后启用。默认关闭，本机按工作区记住选择。试着附上一份会议纪要，用 `@records.csv` 引用明细，再让模型按部门核对合计、指出差异并写出依据。

1. **提前准备只读工具结果。** 在本机提取文档大纲、定位相关段落、统计表格或索引代码符号。长附件可提前准备下一页，等模型请求时再复用。
2. **按任务选择证据。** 从本轮附件和问题中明确 `@` 引用的受支持文本里挑选片段，连同来源和统计一起交给模型。可用 `@notes.md#L4-L12` 限定自动摘录范围。摘录受预算限制，可能增加首轮输入，也可能省去后续查找。
3. **更新任务路径。** 点「预测路径」查看候选工具、实际带入的内容量、命中与未用结果。预测随工具记录更新。预测到复核、导出等步骤不会自动写文件、执行命令或发起网络请求。

[![查看第四轮实际复用的材料](site/screenshots/forecast4-012.png)](site/screenshots/forecast4-012.png)

## 模型与工具权限

| 连接方式 | 工作范围 | 使用前需了解 |
| --- | --- | --- |
| Google Antigravity | 用官方 `agy` 选择可用的 Gemini 或 Claude，支持前台任务、排队和双 Agent。 | 临时目录内只读文字任务。命令、项目写入、MCP 和 URL 工具停用。 |
| 本机官方 Codex | 通过 App Server 使用已登录的官方客户端，支持流式对话、项目工具、写入与检查点 | 由本机 Codex 的沙箱和权限约束执行。真实请求使用账号额度。 |
| 自配模型 API | 支持 OpenAI 兼容、Anthropic、Gemini 三种协议，可选流式预览。启用写入后可新建和精确修改文本文件 | 需要模型支持工具调用。命令执行须另外启用并逐次批准，输出可单独决定是否回传。 |
| 已有 Agent + [独立 MCP v1.6.0](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.12.0/foreshadow-1.6.0.tgz) | 通过 stdio 提供三个只读工具 | 宿主继续管理自己的模型、命令与文件操作。仅经过 Foreshadow 的请求可复用预读。 |
| 本地验证 | 用两个临时文件观察一次预测命中 | 无需登录或调用模型。演示会等待预读结束，耗时不代表真实任务速度。 |

网页工具需为当前轮显式授权。模型可以读取可见文字、查找内容和列出同源链接，每次跟随链接都需确认。手动终端、自配 API 获批命令和本地服务使用系统用户权限。只运行你信任的脚本。发送任务后，所选模型服务可收到问题、选中的材料、上下文和获准的工具结果。[详细设置和数据范围](desktop/README.zh-CN.md)

Foreshadow 通过标准输入输出与本机官方 Codex App Server 或 Antigravity CLI 通信。登录和授权在官方客户端完成。连接设置中的「推理强度」适用于指定的 Codex 模型。WorkBuddy 桌面登录不会自动授权第三方应用，当前未实现 WorkBuddy 账号连接。

## 安装 Windows 桌面应用

预览包尚未签名。将 ZIP 和同名校验文件放在一起，在该目录打开 PowerShell。以下命令核对 SHA-256 后再解压到新目录。

```powershell
$zip = '.\Foreshadow-Agent-0.12.2-win32-x64.zip'
$expected = ((Get-Content -LiteralPath "$zip.sha256" -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne $expected) { throw 'SHA-256 mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath .\Foreshadow-0.12.2
& ".\Foreshadow-0.12.2\Foreshadow Agent-win32-x64\Foreshadow Agent.exe"
```

## 把独立 MCP 接入已有编程助手

准备 Git 和 Node.js 22 或更新版本。从固定版本构建服务，项目根目录执行下列命令。

```sh
git clone --branch agent-v0.12.2 https://github.com/xingchenyd/foreshadow.git
cd foreshadow
npm ci
npm run build
node dist/cli.js --help
```

将以下配置加入宿主的 MCP 设置。替换两个绝对路径，Windows 可用 `C:/projects/cart` 这类写法。一个服务进程对应一个项目，宿主负责启动进程。手动运行 `direct` 时停在空白行代表它在等待标准输入。

```json
{
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": [
        "/absolute/path/to/foreshadow/dist/cli.js", "direct",
        "--workspace", "/absolute/path/to/project",
        "--prefetch", "adaptive", "--task-type", "auto"
      ]
    }
  }
}
```

也可在 [Codex CLI](https://developers.openai.com/codex/mcp/) 注册同一命令。使用 [T3 Code](https://github.com/pingdotgg/t3code/blob/main/docs/user/tools.md) 时可在项目工具设置中填入上方命令和参数。两种配置任选其一，重开会话后让助手明确使用 Foreshadow。

```sh
codex mcp add foreshadow -- node "/absolute/path/to/foreshadow/dist/cli.js" direct --workspace "/absolute/path/to/project" --prefetch adaptive --task-type auto
```

可用工具为 `list_dir`、`grep_search`、`read_file`。用 `startLine` 和 `endLine` 请求指定范围。CLI 省略预读选项时使用 `balanced`，用 `--prefetch off` 做对照。调试时追加 `--stats`。独立 MCP 无需模型密钥，也无需修改请求地址。 [Direct MCP](docs/DIRECT_MCP.md)

需要命中行附近的代码时，在 `grep_search` 中指定 `contextLines`（0 至 12）。默认仅返回命中行。附加片段最多 4 段、合计 3,200 字符。用 `--no-search-context` 移除此选项。

## 如何选预读策略

桌面版新任务默认开启 **自适应**。CLI 的 `direct` 保留 **均衡** 默认值。下面的设置入口位于桌面输入区的预读菜单，切换策略后新建任务。

| 模式 | 适用场景 |
| --- | --- |
| `off` 关闭 | 快速连续发出请求、本机文件访问已经很快，或需要基线测量。 |
| `balanced` 均衡 | 少量相对导入与单文件搜索线索。 |
| `smart` 智能 | 预计会顺着调用链连续浏览，优先覆盖更多文件。 |
| `adaptive` 自适应 | 想限制无效预读，允许跳过部分可能命中的候选。 |

## 智能预读如何选文件

1. **收集线索。** 从已经读过的代码中找相对导入、调用、别名、测试文件名和搜索命中。会话内记录依赖关系，不先扫描整个项目。
2. **按任务排序。** `auto` 根据文件路径和搜索线索选择策略。排错用 `debug`，追踪测试用 `test`，熟悉仓库用 `explore`，改代码用 `edit`。可选 `--git-history` 会在本地查询最近至多 64 个非合并提交，至少共同变化两次才加分。默认关闭。
3. **限制后台工作。** 每次最多检查 4 条路径，预读 1 个源文件。普通候选上限 128 KiB。桌面端自适应模式启动时，首个由任务明确指定的源文件可放宽到 512 KiB，仍受 512 KiB 未用预算约束。会话总预算为 64 个文件和 8 MiB。首次命中的分数表示优先顺序，不能解读成成功概率。
4. **按需交付。** 工具请求到来时检查缓存有效性，支持从完整读取结果中截取行区间。重复读取已缓存的文件不会重复算作一次成功预测。

详见 [预测算法与评测](docs/PREDICTION.md) 和 [排序实现](src/mcp/prediction.ts)。动态引用、同名函数和不常见的目录布局会影响判断。

**自适应再决定是否预读。** 多个普通导入竞争时降低置信度，读取大文件时提高门槛。若接下来的两次文件读取都未用到预测，后续同类任务更谨慎。命中或连续跳过后逐步放宽。反馈只在当前 MCP 进程内生效。

## 桌面工作台的技术特点

- **项目操作。** 在文件树中预览带行号的源码。Git 工作区干净时可创建或切换本地分支。最多两个不同项目并行，同一仓库或相互嵌套的项目不能同时运行。终端每次需手动确认，命令使用本机权限执行。
- **任务恢复。** 恢复历史时先核对可编辑的节选，默认创建只读草稿，发送追问才会携带有限的对话记录启动新任务。历史为本机明文。改动审查只覆盖限定范围内的文本文件。需要跨重启撤销时手动保存加密检查点，仍建议用 Git 保留重要版本。
- **接口与插件。** 可管理可信的本机 stdio MCP 服务，启用后应用到新的 Codex 任务。自配 API 使用服务商自己的密钥，仅保留在当前应用进程中。问题、保留的对话和实际请求的工具内容会发给所选服务。
- **上下文控制。** 自配 API 每次请求可选 16,000、32,000 或 64,000 个 UTF-16 代码单元。限制按序列化后的请求计算。长文件按行截取，可续读。重复结果复核后只保留一份正文。官方 Codex 自行管理上下文。

<details>
<summary>流式接口、SDK 与临时工作区</summary>

## 可选的历史流式模式

以下选项仅供已获准使用流式中间件的应用参考。直接使用官方登录时，保留上面的 `direct` 配置即可。原有 `serve` 才会在本机同一个进程中共享模型流事件和工具缓存。[流式用量统计](docs/USAGE.md)只适用于该路径。

| 选项 | 用途 |
| --- | --- |
| `--prefetch balanced` | `serve` 默认模式。每条流最多提前读 4 个高置信文件，默认并发 2，不自动遍历或搜索整个仓库。 |
| `--prefetch off` | 关闭预测，保留正常的工具结果复用。适合对照实验。 |
| `--prefetch full` | 允许宽范围目录、搜索及后续读取预测。SDK 与独立 `proxy`、`mcp` 默认选择此模式。 |
| `--tools read-only` | 只开放读文件、列目录、搜索工具，同时关闭命令预执行。默认 `all` 开放全部 9 项。 |
| `--output compact` | 返回紧凑文本，将目录和搜索中的重复字段名整理为列名。完整结构化数据仍保留。默认 `full` 在文本中包含运行指标。 |
| `--verify-cmd` | 仅当已配置的验证命令被流中反引号完整引用，且允许所有工具时，才可能提前执行。省略时关闭。 |

## 工作原理与 SDK

[流解析与索引](src/speculator/)负责把文件名或导出符号对应到实际路径。[缓存与投影](src/containment/)负责从完整结果提取行区间、子目录或符合条件的搜索结果。宽搜结果被截断时会重新查找。子目录查询可以与仍在进行的全仓扫描并行，先采用满足条件的结果。工作区变化会使既有结果失效。

```typescript
import { ForeshadowRuntime, ForeshadowMcpServer, ForeshadowSseProxy } from 'foreshadow';

const runtime = new ForeshadowRuntime({ workspaceRoot: process.cwd(), prefetch: 'balanced' });
const tools = new ForeshadowMcpServer(runtime, { tools: 'read-only', output: 'compact' });
const proxy = new ForeshadowSseProxy({ runtime, upstreamBaseUrl: 'https://api.openai.com', port: 8787 });
await proxy.start();
const stdio = tools.startStdio();
try {
  await stdio.closed;
} finally {
  await proxy.stop();
  await runtime.close();
}
```

## 在副本中试运行

对可信项目运行 `node dist/cli.js exec "npm test" --workspace . --json` 可查看变化。全部工具模式还提供 `shadow_exec`、`preview_blast_radius`、`commit_shadow`、`rollback_shadow` 和 `foreshadow_metrics`。`write_file` 直接写入当前项目。应用副本的变更之前请核对差异和并发修改。

[影子工作区](src/shadow/)会尝试文件系统克隆，也可能实际复制文件或链接依赖。耗时受仓库大小和磁盘影响。副本无法隔离网络访问和任意宿主机副作用，仅应执行可信命令。[架构说明](docs/ARCHITECTURE.md)

</details>
