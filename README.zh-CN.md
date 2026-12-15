[English](README.md) · **简体中文** · [官网](https://xingchenyd.github.io/foreshadow/?lang=zh-CN) · [使用指南](desktop/README.zh-CN.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow

**把目标交给 Agent，随时查看它正在读什么、改什么，下一步准备做什么。**

Foreshadow 是一款通用桌面 Agent 运行环境（Agent Harness）。你选择工作区和模型，说明目标及验收条件。模型决定如何拆解任务，Foreshadow 管理工具权限、任务队列和工作记忆，记录执行过程，并在本机提前准备相关段落、表格统计和可能用到的文件。

**[下载 Windows x64 版 0.10.0](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.10.0/Foreshadow-Agent-0.10.0-win32-x64.zip)** · [校验文件](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.10.0/Foreshadow-Agent-0.10.0-win32-x64.zip.sha256) · [发布说明](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.10.0) · [实机演示](https://xingchenyd.github.io/foreshadow/#demo) · [录屏 MP4](site/demos/agent-0.10.0.mp4) · [实测对照](https://xingchenyd.github.io/foreshadow/#context-preview)

[macOS · Apple Silicon](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.10.0/Foreshadow-Agent-0.10.0-darwin-arm64.zip) · [macOS · Intel](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.10.0/Foreshadow-Agent-0.10.0-darwin-x64.zip) · [安装与验证](docs/MACOS.md) · [欢迎稳定性测试与 PR](https://github.com/xingchenyd/foreshadow/issues/1)

两种 Mac 架构均通过了[原生自动化验证](https://github.com/xingchenyd/foreshadow/actions/runs/49446419212)。包使用临时签名，未经 Apple 公证。Mac 快捷键用 ⌘ 代替 Ctrl。

[![Foreshadow Agent 的工作区、模型选择和任务输入区](site/screenshots/harness.png)](site/screenshots/harness.png)

### 0.10 · 上下文与检索

选择材料后可点「保留」，让后续提问继续引用本次快照。开启「预测上下文」后，短文优先保留原文，长文按题选段。兼容 API 只把近期问答放入活跃历史，旧问答可在同一会话中按主题回查。也可以将同一选段器作为 [DeepSeek Harness 原生插件](integrations/dsh/) 使用。[下载插件包](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.10.0/dsh-foreshadow-0.1.0.tgz)

[公开题实测](docs/CONTEXT_TRIALS.md)中，四篇长文的 16 道题两组均答对，普通预览与选段分别使用 372,151 和 318,058 个 Token。首轮缓存会影响折算成本。短财报两组发送了相同的正文，未显示稳定加速。[43 条工具轨迹](docs/PREDICTION_REAL.md)的未用预取字节减少 39.59%，预测命中次数持平。另见[历史证据回查](scripts/longmem/)及[办公与零售组件验证](scripts/workbench-eval/)。

## 从目标到可检查的结果

1. **选择工作区。** 按 `Ctrl+O` 打开已有目录，或新建独立工作区。直接描述需求。用 `@` 引用文件，拖入材料，或从独立浏览窗口添加选中文字。发送前可预览附件。
2. **选择执行权限。** 默认只读。需要创建或修改文件时，切换为「允许写入项目」。模型返回执行计划时，对话会显示步骤和进度。写入直接落盘，停止任务不会自动撤销。
3. **跟踪执行。** 按 `Ctrl+K` 查找任务、项目和操作。任务队列可暂停调度，重启后由你手动续排。可另行确认使用双 Agent，让两次独立只读分析和一轮汇总共同回答问题。三轮都会产生模型用量。
4. **检查成果。** 查看工具记录、读取轨迹与文件差异，预览静态页面，或确认启动本地 npm 服务。可导出模型回复，或为支持的文件改动保存加密检查点。审查范围有限，重要工作请保留版本记录。

[![桌面端任务队列与运行状态](site/screenshots/queue.png)](site/screenshots/queue.png)

## 预测上下文

在输入框下方点「预测上下文」，核对发送范围后启用。默认关闭，本机按工作区记住选择。试着附上一份会议纪要，用 `@records.csv` 引用明细，再让模型按部门核对合计、指出差异并写出依据。

1. **提前准备只读工具结果。** 在本机提取文档大纲、定位相关段落、统计表格或索引代码符号。长附件可提前准备下一页，等模型请求时再复用。
2. **按任务选择证据。** 从本轮附件和问题中明确 `@` 引用的受支持文本里挑选片段，连同来源和统计一起交给模型。可用 `@notes.md#L4-L12` 限定自动摘录范围。摘录受预算限制，可能增加首轮输入，也可能省去后续查找。
3. **更新任务路径。** 点「预测路径」查看候选工具、实际带入的内容量、命中与未用结果。预测随工具记录更新。预测到复核、导出等步骤不会自动写文件、执行命令或发起网络请求。

[![预测路径与本轮证据来源](site/screenshots/path.png)](site/screenshots/path.png)

### 0.9.0 · 极高推理强度的实测

同样的四份任务，每项对换开关顺序跑两遍，模型与材料在每对中保持一致。两种客户端均有 8 对任务，全部通过关键值校验。

| 模型 | 总耗时，关 → 开 | 总 Token，关 → 开 | 需要留意 |
|---|---:|---:|---|
| GPT-6.3 Astra 极高 | 75.933 → 42.954 秒 | 329,647 → 132,073 | 时间减少 43.43%，非缓存输入增加 5.46% |
| Gemini 4 Neon 极高 | 238.473 → 226.385 秒 | 146,756 → 126,459 | 时间减少 5.07%，简报任务耗时增加 10.07% |

两组工具调用均为 6 → 0。客户端未报告底层模型请求次数。不同供应商的统计口径有差异，不能据此推算订阅额度。查看[分项数据与复现步骤](docs/XHIGH.md)。

### 0.8.0 · 早期对照

用 Codex `gpt-6.3-astra` 分别完成客运数据汇总、简报撰写、跨附件核对和源码查证。每项做两组配对，文件预读均设为自适应，只切换「预测上下文」。开启后，8 对中有 7 对用时更短。

| 8 对任务合计 | 关闭 | 开启 |
| --- | ---: | ---: |
| 通过关键值检查 | 8/8 | 8/8 |
| 耗时 | 93.798 秒 | 50.350 秒（减少 46.32%） |
| 记录到的工具调用 | 6 | 0 |
| 输入与输出 Token 合计 | 329,721 | 132,416（减少 59.84%） |
| 未缓存输入 Token | 139,094 | 131,736（减少 5.29%） |

本组未命中任何预备附件页。工具调用降至 0 时，模型仍需回答，Codex 未提供底层模型请求数。Token 合计含缓存输入，不能直接换算为费用或订阅额度。关键值检查只覆盖指定事实。另一次 Qwen 对照有失败和超时，这些小样本无法说明不同模型的整体回答质量或稳定提速幅度。

[实测方法与局限](docs/HARNESS.md) · [逐轮记录](docs/harness-codex.jsonl) · [预测上下文使用说明](desktop/README.zh-CN.md#预测上下文)

## 模型与工具权限

| 连接方式 | 工作范围 | 使用前需了解 |
| --- | --- | --- |
| Google Antigravity | 用官方 `agy` 选择可用的 Gemini 或 Claude，按模型 ID 固定强度。 | 前台文字任务，隔离目录内只读。命令、写入、MCP 和 URL 工具停用。 |
| 本机官方 Codex | 通过 App Server 使用已登录的官方客户端，支持流式对话、项目工具、写入与检查点 | 由本机 Codex 的沙箱和权限约束执行。真实请求使用账号额度。 |
| 自配模型 API | 支持 OpenAI 兼容、Anthropic、Gemini 三种协议。启用写入后可新建和精确修改文本文件 | 需要模型支持工具调用。命令执行须另外启用并逐次批准，输出可单独决定是否回传。 |
| 已有 Agent + [独立 MCP v1.4.0](https://github.com/xingchenyd/foreshadow/releases/tag/v1.4.0) | 通过 stdio 提供三个只读工具 | 宿主继续管理自己的模型、命令与文件操作。仅经过 Foreshadow 的请求可复用预读。 |
| 本地验证 | 用两个临时文件观察一次预测命中 | 无需登录或调用模型。演示会等待预读结束，耗时不代表真实任务速度。 |

网页工具需为当前轮显式授权。模型可以读取可见文字、查找内容和列出同源链接，每次跟随链接都需确认。手动终端、自配 API 获批命令和本地服务使用系统用户权限。只运行你信任的脚本。发送任务后，所选模型服务可收到问题、选中的材料、上下文和获准的工具结果。[详细设置和数据范围](desktop/README.zh-CN.md)

Foreshadow 通过标准输入输出与本机官方 Codex App Server 或 Antigravity CLI 通信。登录和授权在官方客户端完成。连接设置中的「推理强度」适用于指定的 Codex 模型。WorkBuddy 桌面登录不会自动授权第三方应用，当前未实现 WorkBuddy 账号连接。

[![模型连接与极高档位](site/screenshots/connections.png)](site/screenshots/connections.png)

## 安装 Windows 桌面应用

预览包尚未签名。将 ZIP 和同名校验文件放在一起，在该目录打开 PowerShell。以下命令核对 SHA-256 后再解压到新目录。

```powershell
$zip = '.\Foreshadow-Agent-0.10.0-win32-x64.zip'
$expected = ((Get-Content -LiteralPath "$zip.sha256" -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne $expected) { throw 'SHA-256 mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath .\Foreshadow-0.10.0
& ".\Foreshadow-0.10.0\Foreshadow Agent-win32-x64\Foreshadow Agent.exe"
```

## 提前准备下一次读取

当 Agent 读到 `cart.ts` 中的导入语句时，Foreshadow 会评估是否提前读取 `price.ts`。模型仍需主动请求所需行号，工具会先检查文件是否变化，再返回指定范围。预读无需额外调用模型，未请求的内容留在本机。打开「读取轨迹」可区分预测命中、普通缓存复用和直接读取。

**可选的跨项目学习。** 在「工作记忆」中开启后，应用根据最近任务统计文件类型出现的顺序，例如实现文件之后经常打开测试。重复出现的关系可以影响新任务的候选排序。全局偏好与当前工作区约定在本机加密保存，只有点「本轮带入」才会随本次提问发送。

**连续读取不同区间。** [24 个文件的固定回放](docs/RANGES.md)关闭了跨文件预读，前后均返回 375 次请求的结果。复用小文件分行结果后，全文分行次数从 375 降至 24。这一指标只反映本地处理工作量。[八轮 Codex 对照](docs/LIVE.md)中，四组配对任务中自适应组每次都更慢，尚无证据表明它能稳定加快整轮任务或节省订阅额度。

<details>
<summary>复现购物车示例，检查预读、文件审查和撤销</summary>

1. 在桌面顶栏点「本地验证」，或打开[交互式预读实验室](https://xingchenyd.github.io/foreshadow/lab.html?lang=zh-CN)。桌面验证使用内置运行环境。
2. 复现真实任务时，将 [购物车示例](examples/northwind-cart) 复制到独立目录，在应用中打开。用已登录的本机 Codex，选择「智能预读」和「允许写入项目」，发送以下要求。

> 请用 foreshadow 的 read_file 依次读取 src/cart.ts 和 src/price.ts，分别调用。将计算结果写入新文件 total.txt，只写数值。用一句中文说明依据。

3. 在「审查改动」中检查新文件的内容是否为 `126`。保存检查点，重启应用并在同一项目打开检查点，确认撤销。若其他程序已修改文件，应用会阻止覆盖。
4. 检查本轮统计。本地预读命中与模型的缓存输入单独计量。模型可能选用自己的工具，或在预读尚未完成时发起第二次请求。

[![Foreshadow 实际任务，左侧文件树，中间显示两次读取与写入结果，右侧是 cart.ts 源码](site/screenshots/workbench.png)](site/screenshots/workbench.png)

*0.3 版 Codex 实拍 · 在示例仓库中，第一次读 cart.ts，第二次读 price.ts 命中预读，随后将 42 × 3 的结果写入 total.txt。*

| [逐文件审查](site/screenshots/review.png) | [本轮用量](site/screenshots/metrics.png) |
| --- | --- |
| ![新增文件的实际差异](site/screenshots/review.png) | ![真实任务的用量](site/screenshots/metrics.png) |

[0.4.1 版离线验证实拍](site/screenshots/studio.png) · [分支操作实拍](site/screenshots/branches.png) · [旧版官网截图](site/screenshots/website.png) · [完整安装、配置、快捷键与故障排查](desktop/README.zh-CN.md)

[0.6.0 历史实拍 · 月报](desktop/pictures/report-060.png) · [预约应用](desktop/pictures/booking-060.png)

</details>

## 把独立 MCP 接入已有编程助手

准备 Git 和 Node.js 22 或更新版本。从固定版本构建服务，项目根目录执行下列命令。

```sh
git clone --branch v1.4.0 https://github.com/xingchenyd/foreshadow.git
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

## 如何选预读策略

桌面版新任务默认开启 **自适应**。CLI 的 `direct` 保留 **均衡** 默认值。下面的设置入口位于桌面输入区的预读菜单，切换策略后新建任务。

![自适应预读设置](site/screenshots/policy.png)

| 模式 | 适用场景 |
| --- | --- |
| `off` 关闭 | 快速连续发出请求、本机文件访问已经很快，或需要基线测量。 |
| `balanced` 均衡 | 少量相对导入与单文件搜索线索。 |
| `smart` 智能 | 预计会顺着调用链连续浏览，优先覆盖更多文件。 |
| `adaptive` 自适应 | 想限制无效预读，允许跳过部分可能命中的候选。 |

**真实任务观测。** [八轮 Codex 对照](docs/LIVE.md)中两组各 4 项都通过，但开启自适应后四次都更慢。当前读盘优化尚未证明能加快整轮模型任务或节省订阅额度。

## 智能预读如何选文件

1. **收集线索。** 从已经读过的代码中找相对导入、调用、别名、测试文件名和搜索命中。会话内记录依赖关系，不先扫描整个项目。
2. **按任务排序。** `auto` 根据文件路径和搜索线索选择策略。排错用 `debug`，追踪测试用 `test`，熟悉仓库用 `explore`，改代码用 `edit`。可选 `--git-history` 会在本地查询最近至多 64 个非合并提交，至少共同变化两次才加分。默认关闭。
3. **限制后台工作。** 每次最多检查 4 条路径，预读 1 个不超过 128 KiB 的源文件。会话总预算为 64 个文件和 8 MiB。首次命中可查看候选数量、排名、依据和分数。分数代表优先顺序，不能解读成成功概率。
4. **按需交付。** 工具请求到来时检查缓存有效性，支持从完整读取结果中截取行区间。重复读取已缓存的文件不会重复算作一次成功预测。

详见 [预测算法与评测](docs/PREDICTION.md) 和 [排序实现](src/mcp/prediction.ts)。动态引用、同名函数和不常见的目录布局会影响判断。

**自适应再决定是否预读。** 多个普通导入竞争时降低置信度，读取大文件时提高门槛。若接下来的两次文件读取都未用到预测，后续同类任务更谨慎。命中或连续跳过后逐步放宽。反馈只在当前 MCP 进程内生效。

## 桌面工作台的技术特点

- **项目操作。** 在文件树中预览带行号的源码。Git 工作区干净时可创建或切换本地分支。最多两个不同项目并行，同一仓库或相互嵌套的项目不能同时运行。终端每次需手动确认，命令使用本机权限执行。
- **任务恢复。** 恢复历史时先创建只读草稿，发送追问才会携带有限的对话记录启动新任务。历史为本机明文。改动审查只覆盖限定范围内的文本文件。需要跨重启撤销时手动保存加密检查点，仍建议用 Git 保留重要版本。
- **接口与插件。** 可管理可信的本机 stdio MCP 服务，启用后应用到新的 Codex 任务。自配 API 使用服务商自己的密钥，仅保留在当前应用进程中。问题、保留的对话和实际请求的工具内容会发给所选服务。
- **上下文控制。** 自配 API 每次请求可选 16,000、32,000 或 64,000 个 UTF-16 代码单元。限制按序列化后的请求计算。长文件按行截取，可续读。重复结果复核后只保留一份正文。官方 Codex 自行管理上下文。

## 实测结果和适用范围

### 预读能命中多少次？

本仓库 9 条固定导航路线共 24 次读取，首读后有 15 次可评价的访问。脚本每步都等预读完成。工具正文和结果数据与关闭时一致。

| 策略 | 预读文件次数 | 后续命中 | 前台执行次数 |
| --- | ---: | ---: | ---: |
| 关闭 | 0 | 0 / 15 | 24 |
| 均衡 | 17 | 5 / 15 | 19 |
| 智能自动 | 21 | 7 / 15 | 17 |
| 自适应自动 | 15 | 7 / 15 | 17 |
| 智能指定任务 | 20 | 8 / 15 | 16 |
| 自适应指定任务 | 14 | 8 / 15 | 16 |

[全量依赖回放](docs/PREDICTION.md)逐一访问 75 条本地相对导入和导出关系。均衡、智能自动和自适应自动各命中 19 次，分别预读 116、140 和 115 次。自适应比智能少 25 次。每条边使用独立会话，这部分变化来自候选与成本筛选。另测连续错过依赖 24 次时，反馈使预读从 24 次降到 7 次。

[Express、Flask、Vue 与 ripgrep 的 32 条路线](docs/REPOSITORIES.md)里，预读完成后，智能命中 34/98，自适应命中 27/98。未复用字节从 635,627 降到 268,773，减少 57.72%。另测连续请求时关闭预读最快。每次间隔 10 毫秒时，智能模式的前台处理时间最低。

### Codex 整轮耗时

[真实模型对照](docs/LIVE.md)使用相同模型，每项任务各跑一次关闭和自适应。三个只读任务和一个配置修复均核对答案与最终文件状态。两组分别调用 Foreshadow 15 次，自适应命中 6 次。

| 四轮合计 | 关闭 | 自适应 |
| --- | ---: | ---: |
| 任务正确 | 4/4 | 4/4 |
| 整轮耗时 | 65.441 秒 | 85.767 秒 |
| 工具等待合计 | 44.258 毫秒 | 44.746 毫秒 |
| 输入与输出 token 合计 | 358,975 | 376,182 |
| 非缓存输入 token | 61,864 | 58,721 |

只测了四对小任务。工具等待时间只占很小一部分。请求次数、输出长度和缓存状态会波动，单次合计无法推断费用。

### 会多用多少 token？

本地预测本身不额外请求模型。宿主注册工具、传递结构化信息和实际返回结果仍可能消耗上下文。[自配 API 对照实验](docs/CONTEXT.md)使用真实本地只读工具与模拟模型响应，关闭预读，在相同的工具序列下比较累计请求正文大小。默认预算为 32,000 个 UTF-16 代码单元。

| 场景 | 旧版字节 | 新版字节 | 减少 |
| --- | ---: | ---: | ---: |
| 短文件 | 4,274 | 4,224 | 1.17% |
| 四个长文件 | 132,807 | 61,264 | 53.87% |
| 包含两次重复读取 | 204,730 | 60,959 | 70.22% |

实际模型可能要求补读省略的行。上方截图里的 Codex 单轮报告输入 80,741 个 token，其中缓存输入 73,856 个，输出 341 个，耗时约 18.9 秒。单次观测缺少对照，无法据此承诺订阅额度低于某个倍率。三种 API 协议通过本地模拟服务验证，尚未逐一使用付费账号测试。

在源码根目录完成构建后，以下测试和回放均可离线执行。

```sh
npm test
npm --prefix desktop ci --ignore-scripts
node --test "desktop/test/*.test.cjs"
node scripts/eval-prediction.mjs --details
node scripts/eval-context.cjs
node scripts/eval-codex.mjs --dry-run
node scripts/eval-codex.mjs --report < docs/codex-pairs.jsonl
```

<details>
<summary>历史流式实验、SDK 与临时工作区</summary>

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

## 历史流式实验中的 Token 开销

[本地 20 文件对照](docs/TOKEN_BUDGET.md)包含 6 次读取、2 次目录列表和 2 次搜索。关闭、均衡和全量预取三种策略均转发 10 个相同请求，额外请求为 0，三组紧凑工具文本逐字节一致，各为 **1,934 个 Token**。原始结果对象的紧凑 JSON 共 2,327 个，包含计时字段的完整工具文本本次共 3,825 个。只读和全部工具定义分别为 305 和 700 个。

以上采用 `o200k_base` 独立编码。客户端可能缓存、重复注册工具，也可能同时传入文本与结构化数据。实际账单要结合模型、上下文与供应商计费规则。错猜仍有本地磁盘和计算成本。

## 历史流式实验的延迟与复现

[426 文件的真实仓库回放](docs/REAL_WORLD_EVAL.md)中，36 对读取的结果哈希全部一致。短窗口命中 6/18，额外预留 1,500 毫秒后为 12/18。部分小查询直接执行更快。[25 文件演示](src/bench/benchmark.ts)默认给冷读操作增加 18 毫秒模拟延迟，历史记录的 504.62 → 56.15 毫秒（8.99 倍）仅涵盖脚本任务的阻塞工具等待。模型生成、索引和收尾不在计时范围。用 `--io-ms 0` 观察本机实际 I/O。只有最后两条计量命令依赖 Python。

```sh
npm test
node dist/cli.js bench --io-ms 0
node dist/cli.js bench --io-ms 18 --json
python -m pip install tiktoken==0.12.0
python scripts/count-context.py
```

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

[影子工作区](src/shadow/)会尝试文件系统克隆，也可能实际复制文件或链接依赖。耗时受仓库大小和磁盘影响。副本无法隔离网络访问和任意宿主机副作用，仅应执行可信命令。早期的[架构说明](docs/ARCHITECTURE.md)与[测试报告](docs/TEST_REPORT.md)保留供历史比较，当前版本行为以源码和 CI 为准。

</details>
