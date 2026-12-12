<p align="center">
  <img src="./assets/hero-banner.svg" width="100%" alt="foreshadow · Local tool prefetch and shadow workspaces"/>
</p>

[Website](https://xingchenyd.github.io/foreshadow/) · [v1.1.0](https://github.com/xingchenyd/foreshadow/releases/tag/v1.1.0) · [English](README.md) · [简体中文](README.zh-CN.md) · [CI](https://github.com/xingchenyd/foreshadow/actions/workflows/ci.yml) · [MIT](LICENSE)

# Foreshadow · 在编程助手请求之前准备工具结果

模型公开的流式输出里提到 `orders.ts` 时，Foreshadow 可以先读文件。等助手真正请求第 10 到 20 行时，工具从结果中提取这几行，或复用正在进行的任务。未命中时照常读取。预测在本机完成，无需再请求一个模型。运行时使用 Node.js 内置模块。

**v1.1 建议使用 `serve`。** 它在同一个进程内启动 HTTP 流式代理与 stdio MCP 服务，两者共享一份缓存。单独启动的 `proxy` 与 `mcp` 各自维护内存，无法共享提前读取的结果。[命令行集成测试](tests/serve.test.ts)覆盖首次读取命中和关闭预测后的直接读取。

## 接入方法

使用 Node.js 22 或更高版本。

```bash
git clone https://github.com/xingchenyd/foreshadow.git
cd foreshadow
npm ci
npm run build
node dist/cli.js --help
```

让 MCP 客户端启动以下进程，并保持标准输入连接。替换仓库和项目绝对路径、上游地址与端口。对于使用 `/v1` 的上游，在同一客户端将模型请求地址改为 `http://127.0.0.1:8787/v1`，避免重复拼接路径。JSON 使用常见的 MCP 配置格式。

```json
{
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": [
        "/absolute/path/to/foreshadow/dist/cli.js", "serve",
        "--workspace", "/absolute/path/to/project",
        "--upstream", "https://api.openai.com", "--port", "8787",
        "--prefetch", "balanced", "--tools", "read-only", "--output", "compact"
      ]
    }
  }
}
```

客户端须允许配置推理地址，也须实际调用这里的 MCP 工具。只有接口公开的流式事件能驱动预测。单独注册 MCP 可以使用工具，模型流不会自动接进来。查看[上游用量读取方法](docs/USAGE.md)。

| 选项 | 用途 |
| --- | --- |
| `--prefetch balanced` | `serve` 默认模式。每条流最多提前读 4 个高置信文件，默认并发 2，不自动遍历或搜索整个仓库。 |
| `--prefetch off` | 关闭预测，保留正常的工具结果复用。适合对照实验。 |
| `--prefetch full` | 允许宽范围目录、搜索及后续读取预测。SDK 与独立 `proxy`、`mcp` 默认选择此模式。 |
| `--tools read-only` | 只开放读文件、列目录、搜索工具，同时关闭命令预执行。默认 `all` 开放全部 9 项。 |
| `--output compact` | 返回紧凑文本，将目录和搜索中的重复字段名整理为列名。完整结构化数据仍保留。默认 `full` 在文本中包含运行指标。 |
| `--verify-cmd` | 仅当已配置的验证命令被流中反引号完整引用，且允许所有工具时，才可能提前执行。省略时关闭。 |

## 会多消耗多少 Token？

[本地 20 文件对照](docs/TOKEN_BUDGET.md)包含 6 次读取、2 次目录列表和 2 次搜索。关闭、均衡和全量预取三种策略均转发 10 个相同请求，额外请求为 0，三组紧凑工具文本逐字节一致，各为 **1,934 个 Token**。原始结果对象的紧凑 JSON 共 2,327 个，包含计时字段的完整工具文本本次共 3,825 个。只读和全部工具定义分别为 305 和 700 个。

以上采用 `o200k_base` 独立编码。客户端可能缓存、重复注册工具，也可能同时传入文本与结构化数据。实际账单要结合模型、上下文与供应商计费规则。错猜仍有本地磁盘和计算成本。

## 延迟与复现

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
