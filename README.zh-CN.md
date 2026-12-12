<p align="center">
  <img src="./assets/hero-banner.svg" width="100%" alt="foreshadow · Local tool prefetch and shadow workspaces"/>
</p>

[Website](https://xingchenyd.github.io/foreshadow/) · [v1.2.0](https://github.com/xingchenyd/foreshadow/releases/tag/v1.2.0) · [English](README.md) · [简体中文](README.zh-CN.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow · 为编程助手提前读取下一个文件

**独立桌面版 [Foreshadow Agent 0.2.0（Windows x64 预览版）](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.2.0/Foreshadow-Agent-0.2.0-win32-x64.zip)**

完整解压，打开 `Foreshadow Agent.exe`，在右上角点击「本地验证」。默认沿用本机官方 Codex 登录，也可以配置兼容 Chat Completions 的只读模型 API。写入任务结束后可查看本轮差异，逐文件保留或撤销符合条件的文本改动。桌面版内置 MCP，预览包未签名。[使用指南和实测](desktop/README.md) · [发布与校验](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.2.0)

当助手通过 Foreshadow 阅读 `orders.ts`，文件中引用了 `./prices`，本地工具就可以提前读取 `prices.ts`。如果助手随后需要第 10 到 20 行，就从预读结果取出这几行。猜错时照常读取，猜中的内容也要等助手明确请求后才返回。

**v1.2.0 首选 `direct`。** 已登录的官方 Agent 继续处理模型请求。Foreshadow 只接收宿主发给它的工具调用，通过本机标准输入和输出工作，无需模型密钥、HTTP 监听或改动模型地址。没有额外的预测模型。宿主自带的文件读取和 Shell 命令不经过这个工具。

## 接入方法

使用 Node.js 22 或更高版本。

```bash
git clone https://github.com/xingchenyd/foreshadow.git
cd foreshadow
npm ci
npm run build
node dist/cli.js --help
```

在 [T3 Code 的 Settings → Tools](https://github.com/pingdotgg/t3code/blob/main/docs/user/tools.md) 中为单个项目添加本地 MCP，或在 [Codex](https://developers.openai.com/codex/mcp/) 注册同一个命令。把下方两个路径替换为实际绝对路径，然后新开会话。每个进程只为一个项目提供服务。

```json
{
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": [
        "/absolute/path/to/foreshadow/dist/cli.js", "direct",
        "--workspace", "/absolute/path/to/project"
      ]
    }
  }
}
```

只提供 `read_file`、`list_dir` 和 `grep_search`。默认紧凑输出、均衡预读，单次最多一个 128 KiB 的源码文件。附加 `--prefetch off` 可关闭预读进行对照。[六次工具调用的回放](docs/DIRECT_MCP.md)预读了三个文件，共 101 字节，其中两个被复用，一个未使用。两组工具文本完全相同。工具注册与实际返回仍可能占用模型上下文。这项对照没有测量账户额度或整段任务耗时。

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
