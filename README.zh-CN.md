[English](README.md) · [简体中文](README.zh-CN.md) · [官网](https://xingchenyd.github.io/foreshadow/?lang=zh-CN) · [桌面指南](desktop/README.zh-CN.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow

**在编程助手思考时，提前读好下一份代码。**

例如，Agent 读到 `cart.ts` 引用了 `price.ts`。Foreshadow 在本机预读单价文件，等 Agent 真的请求它时，检查文件是否仍然有效，再返回需要的行。猜错了就正常读取。预测无需再调用一个模型，未被请求的文件内容留在本机。

**[下载 Windows x64 桌面版 0.4.1](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Agent-0.4.1-win32-x64.zip)** · [SHA-256](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Agent-0.4.1-win32-x64.zip.sha256) · [独立 MCP v1.4.0](https://github.com/xingchenyd/foreshadow/releases/tag/v1.4.0)

[![Foreshadow Agent 0.4.1 新任务页和三个快捷入口](site/screenshots/welcome.png)](site/screenshots/welcome.png)

0.4.1 实拍。点击「了解项目」「追踪调用」或「检查改动」可预填任务。你可以先修改文字，再决定是否发送。右上角的「本地验证」可以直接体验预读，全程无需调用模型。

[桌面操作录屏](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Agent-0.4.1.mp4) · [官网交互录屏](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.4.1/Foreshadow-Web-0.4.1.mp4) · [预读实验室](https://xingchenyd.github.io/foreshadow/lab.html?lang=zh-CN)

## 先选使用方式

| 场景 | 入口 | 适用范围 |
| --- | --- | --- |
| 先看一次预读 | 桌面版 → 本地验证 | 两个临时文件，不调用模型，主动等待预读完成。 |
| 在独立应用中工作 | 桌面版 → 选择项目 → Codex | 查看代码、只读问答或授权项目写入，按文件审查，手动保存加密检查点。 |
| 使用自己的 API | 桌面版 → 连接设置 | OpenAI 兼容、Anthropic、Gemini 三种协议，工具只读，可控制上下文。 |
| 保留现有 Agent | 由宿主启动本地 stdio MCP | 仅处理发给 Foreshadow 的三个只读工具，不接管宿主的文件工具、终端或网络请求。 |

## 安装桌面版，复现购物车示例

1. 下载 ZIP 和旁边的校验文件。Windows PowerShell 中运行下方命令，核对哈希值后完整解压。预览版尚未签名。

```powershell
Get-FileHash -Algorithm SHA256 .\Foreshadow-Agent-0.4.1-win32-x64.zip
Get-Content .\Foreshadow-Agent-0.4.1-win32-x64.zip.sha256
Expand-Archive .\Foreshadow-Agent-0.4.1-win32-x64.zip -DestinationPath .\Foreshadow
& ".\Foreshadow\Foreshadow Agent-win32-x64\Foreshadow Agent.exe"
```

2. 左下角可切换界面语言。先点右上角的本地验证。只体验预读无需登录，也无需另装 Node.js。
3. 复现真实任务时，将 [购物车示例](examples/northwind-cart) 复制到单独目录，在应用里选择这个目录。先让本机 Codex 完成登录，选「智能预读」和「允许写入项目」，发送下面的内容。真实模型会消耗你的账号用量。

> 请用 foreshadow 的 read_file 依次读取 src/cart.ts 和 src/price.ts，分别调用。将计算结果写入新文件 total.txt，只写数值。用一句中文说明依据。

4. 打开「审查改动」，检查新增文件 (126)。保存检查点，重启后在相同项目打开检查点，确认撤销。新建的文件应消失。若文件已被别人修改，应用会阻止覆盖。
5. 查看本轮统计，分清本地缓存命中与模型的缓存输入。模型可能选用自己的工具，也可能在预读尚未完成时就发起第二次请求。

[![Foreshadow 实际任务，左侧文件树，中间显示两次读取与写入结果，右侧是 cart.ts 源码](site/screenshots/workbench.png)](site/screenshots/workbench.png)

*0.3 版 Codex 实拍 · 在示例仓库中，第一次读 cart.ts，第二次读 price.ts 命中预读，随后将 42 × 3 的结果写入 total.txt。*

| [逐文件审查](site/screenshots/review.png) | [本轮用量](site/screenshots/metrics.png) |
| --- | --- |
| ![新增文件的实际差异](site/screenshots/review.png) | ![真实任务的用量](site/screenshots/metrics.png) |

[新版离线验证实拍](site/screenshots/studio.png) · [分支操作实拍](site/screenshots/branches.png) · [官网截图](site/screenshots/website.png) · [完整安装、配置、快捷键与故障排查](desktop/README.zh-CN.md)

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
