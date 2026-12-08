<div align="center">

# ◈ `foreshadow`

### 面向 AI 编程智能体的思考流投机工具执行（`SWAN` 宽预取）与写时复制（CoW）影子沙箱预演运行时

🌐 **官方网站与交互式多轮推理轨迹仿真器**: **[https://xingchenyd.github.io/foreshadow/](https://xingchenyd.github.io/foreshadow/)**

[![Website](https://img.shields.io/badge/官方网站-实时轨迹仿真器-00e5ff?style=flat-square)](https://xingchenyd.github.io/foreshadow/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.0.0-10b981?style=flat-square&logo=node.js)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/运行时第三方依赖-0-00e5ff?style=flat-square)](#)
[![Tests](https://img.shields.io/badge/自动化测试-22%2F22_全绿通过-10b981?style=flat-square)](./docs/TEST_REPORT.md)
[![License: MIT](https://img.shields.io/badge/开源协议-MIT-94a3b8?style=flat-square)](./LICENSE)

**[English](./README.md)** | **简体中文** · **[形式化架构与数学证明](./docs/ARCHITECTURE.md)** · **[测试与对抗审计报告](./docs/TEST_REPORT.md)**

</div>

---

## 1. 什么是 `foreshadow`？它解决什么核心痛点？

新一代推理增强型编程智能体（基于 **DeepSeek-R1 / V3.2** 的 `dsh`、**`mu`**、**Claude Code**、**Cline**、**Cursor**、**OpenHands**）在每一轮发出工具调用 JSON 之前，都会花费 **1.5 秒至 12 秒** 流式输出内部推理思维链（`<think>...</think>`、`delta.reasoning_content`、`thinking_delta` 或 OpenAI Responses API 推理摘要）。

在现有串行架构下，这带来了两大严峻的系统级瓶颈：

1. **“先思考、后串行阻塞”的巨大延迟空泡**：当模型在思考流中写出 *“让我们检查 `jwt.ts` 第 42 行附近的 `verifySignature` 并运行 `npm test`”* 时，本机 CPU、文件系统与测试运行器处于 **100% 空转等待**状态。而简单的精确键值预取器在真实工程中几乎无法命中——因为大模型在思考时常引用简称（如写 `"jwt.ts"` 而非 `"src/auth/jwt.ts"`，引发大量无效 `ENOENT` 磁盘风暴），且最终工具调用往往只请求窄区间（如 `startLine: 36, endLine: 68`）。
2. **宿主机直接执行 Shell 的高危爆炸半径**：智能体直接在开发者的真实工作区上运行测试、迁移脚本甚至幻觉产生的清理命令（`rm -rf`、`git reset --hard`、破坏性重构），不仅容易泄露 `process.env` 中的云密钥与数据库连接串，更可能直接损毁代码库或静默覆盖人类开发者的并发修改。

**`foreshadow`** 以 **零运行时第三方依赖的纯 Node.js 22 系统级引擎** 同时攻克这两大难题：

- **边思考边宽预取，`<0.2ms` 无损窄投影回答（`SWAN` 范式）**：以 **0ms 缓冲延迟** 透明旁路解析实时 SSE 推理流，基于内存级 **工作区路径与导出符号字典树（Workspace Trie）** 精准锚定真实文件（`0` 虚假 `ENOENT`），投机调度宽超集任务（`W`），并在窄请求（`N`）到达时通过包含格投影算子 `project(W, N)` 瞬时切片返回，或直接挂载至 **飞行中 Promise（In-Flight Coalescing）**。
- **`<15ms` 写时复制（CoW）影子工作区与五维爆炸半径回执**：利用内核 `COPYFILE_FICLONE` 与受保护的只读依赖联接（检测到高危销毁命令自动切换为 **100% 物理气隙隔离**）在 `~12.5ms` 内构建影子空间，自动擦除敏感环境变量，计算前后 **SHA-256 Merkle 树差异与统一 Diff**，并通过 **两阶段乐观并发控制（Two-Phase OCC `commitShadow`）** 防止覆盖人类并发编辑。

### 与 2026 年 12 月前沿系统/论文对比矩阵

| 系统 / 论文 | 核心定位 | 4 格式跨字节安全 SSE 思考流解析 | 工作区路径 + 导出符号 Trie | 形式化 `W ⊇ N` SWAN 包含格 | 飞行中 Promise 合并 | 跨平台 CoW 影子沙箱 + 五维回执 | 两阶段 OCC 宿主机冲突检测 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`foreshadow`（本项目）** | **双模 SSE 代理 + MCP 投机执行与 CoW 影子运行时** | **支持全部 4 种格式（1 字节切分安全）** | **支持（路径 + 导出函数/类/常量）** | **4 类算子（`read`/`list`/`grep`/`verify`）** | **支持（含飞行中写失效保护）** | **Win32 + POSIX（`FICLONE` + 气隙联接）** | **支持（SHA-256 MVCC 校验）** |
| **SWAN 论文** (`arXiv:2612.00940`) | 宽投机预取 / 窄无损投影理论框架 | 论文形式化定义 | 无符号字典树 | Read / Grep 代数 | 理论模型 | 无影子沙箱引擎 | 无 |
| **AgentFS** (Turso) | 基于 SQLite / FUSE 的虚拟智能体文件系统 | 不支持 | 不支持 | 不支持 | 不支持 | 虚拟文件系统（Linux FUSE / SQLite） | 部分支持 |
| **Shadowbox** | Linux 容器/命名空间命令沙箱 | 不支持 | 不支持 | 不支持 | 不支持 | 仅支持 Linux `overlayfs` | 不支持 |
| **PASTE** | 工具调用后置预测预取 | 不支持（仅工具结束后） | 不支持 | 仅精确键值匹配 | 不支持 | 不支持 | 不支持 |
| **SPORK** | 基于进程派生的投机执行 | 部分支持 | 不支持 | 仅精确键值匹配 | 仅 POSIX `fork()` | 不支持 Windows | 不支持 |
| **`speculative-tools`** | 开源精确匹配工具缓存原型 | 单一格式 | 不支持（高 `ENOENT` 率） | 不支持（行号不同即未命中） | 不支持 | 不支持 | 不支持 |

---

## 2. 核心工作原理与架构图

```mermaid
flowchart LR
    subgraph Wire["大模型实时 SSE 流"]
        SSE["OpenAI / DeepSeek / Anthropic / Responses"]
    end

    subgraph Spec["1. 思考流投机调度器"]
        FSA["跨字节安全 4 格式解析器<br/>(KMP <think> 前缀状态机)"]
        Trie["工作区路径与导出符号 Trie<br/>(零虚假 ENOENT 锚定)"]
        Markov["在线马尔可夫转移矩阵<br/>P(tool_t+1 | tool_t)"]
    end

    subgraph SWAN["2. SWAN 形式化包含格"]
        Cache["单调代数计数器 + 50ms Racy-Git<br/>SHA-256 磁盘新鲜度校验"]
        Coalesce["飞行中 Promise 合并器"]
        Proj["无损窄投影算子<br/>Π(W, N) -> <0.2ms"]
    end

    subgraph Shadow["3. 混合 CoW 影子沙箱引擎"]
        Snap["COPYFILE_FICLONE 克隆<br/>+ 气隙依赖联接 (<15ms)"]
        Receipt["密钥擦除 + Merkle 差异<br/>+ 五维爆炸半径回执"]
        OCC["两阶段 OCC commitShadow<br/>与零痕迹 rollbackShadow"]
    end

    SSE -->|"0ms 零缓冲直通"| Agent["编程智能体 (dsh / mu / Claude Code)"]
    SSE -.->|"异步微任务旁路监听"| FSA --> Trie --> Markov
    Markov -->|"宽预取任务 W"| Coalesce --> Cache
    Agent -->|"窄 MCP 请求 N"| Cache -->|"W ⊇ N"| Proj --> Agent
    Agent -->|"shadow_exec"| Snap --> Receipt --> OCC
    OCC -.->|"workspaceGeneration++"| Cache
```

### 四大深度系统支柱

1. **工作区锚定的流式思考投机器 (`src/speculator/`)**：
   - 统一解析 DeepSeek/OpenAI `delta.reasoning_content`、开源模型内联 `<think>...</think>`（采用 KMP 前缀有限状态自动机，完美处理 `"<th"` + `"ink>"` + `"</thi"` + `"nk>"` 等任意 1–3 字节分片、内部 `<` 运算符及跨 Chunk 多字节 UTF-8 字符）、Anthropic `thinking_delta` 以及 OpenAI Responses API 推理增量。
   - 启动时扫描并增量维护 **工作区路径后缀与导出符号索引**，将 `"jwt.ts"` 或符号 `"verifySignature"` 精准映射至 `src/auth/jwt.ts`，同时拦截幻觉文件名（**`0` 次无效 `ENOENT` 预取**）。
   - 内置 **Dirichlet 平滑在线马尔可夫动作转移预测器**，自动学习 `grep_search -> read_file -> write_file -> verify_cmd` 序列并在有界并发预算内调度。
2. **形式化 `SWAN` 包含格与飞行中 Promise 合并器 (`src/containment/`)**：
   - **`read_file`**：宽读取按 `/[^\n]*\n|[^\n]+/g` 切分行片段，任意 `[startLine, endLine]` 投影均 **100% 逐字节保留 `CRLF` / `LF` 换行符、字节数与总行数**，并自动统一 Windows `\` 与 POSIX `/` 缓存键。
   - **`list_dir`**：一次工作区宽目录树扫描即可变基并深度裁剪出任意子目录列表。
   - **`grep_search`**：当宽字面量搜索未截断（`W.isTruncated === false`，如搜索 `"verify"`）时，可无损投影出限定子目录、Glob（如 `*.ts`）、大小写敏感及更具体子串（如 `"verifySignature"`）的窄搜索结果。
   - **飞行中合并与双重防陈旧机制**：若宽任务耗时 180ms，窄请求在第 110ms 到达时将直接挂载至同一 Promise，70ms 后零重复开销返回；任何写入立即递增 `workspaceGeneration++` 并标记飞行中旧任务失效，同时结合 **50ms Racy-Git SHA-256 磁盘校验** 杜绝同毫秒等长外部修改导致的脏读。
3. **混合写时复制（CoW）影子工作区与五维爆炸半径引擎 (`src/shadow/`)**：
   - 对受跟踪源码使用 `COPYFILE_FICLONE` 并行快照，对 `node_modules` / `.venv` 采用只读目录联接（平均快照耗时仅 **`12.55ms`**）；一旦静态识别到 `rm -rf`、`rmSync`、`rmdir /s`、`git reset --hard`、`DROP TABLE` 等高危指令，自动启用 **100% 依赖气隙隔离**，保护宿主机 `node_modules` 毫发无损。
   - 自动擦除子进程敏感环境变量（`*KEY*`、`*TOKEN*`、`*SECRET*`、`*PASSWORD*`、`AWS_*`、`DATABASE_URL` 等），超时自动清理完整进程树（Windows `taskkill /T /F`，POSIX `-PGID SIGKILL`）且零残留临时目录。
   - 生成 **五维爆炸半径回执**，支持 **两阶段乐观并发控制 `commitShadow(shadowId)`**（提交前复核宿主机实时 SHA-256，若人类开发者在快照后修改了同一文件则立即拒绝覆盖）与瞬时零痕迹回滚 `rollbackShadow(shadowId)`。
4. **双模无侵入集成：流式 LLM 代理 + JSON-RPC 2.0 MCP 服务器 (`src/proxy/`, `src/mcp/`)**：
   - 同时支持透明 HTTP/HTTPS SSE 代理与完整 9 工具 stdio MCP 服务（兼容 NDJSON 与 `Content-Length` 双帧格式）。

---

## 3. 快速上手与完整使用指南

### 3.1 安装与 5 秒本地基准复现

环境要求：**Node.js ≥ 22.0.0**（零运行时依赖）：

```bash
git clone https://github.com/xingchenyd/foreshadow.git
cd foreshadow
npm install
npm run build

# 运行多轮真实编程智能体对比基准测试（串行基线 vs Foreshadow）：
node dist/cli.js bench

# 运行全部 22 项单元、端到端集成与对抗回归测试：
npm test
```

### 3.2 CLI 命令行工具

```bash
# 1. 启动零缓冲流式 LLM 投机代理（支持 OpenAI / DeepSeek / Anthropic）
foreshadow proxy --port 8787 --upstream https://api.deepseek.com --workspace . --verify-cmd "npm test"

# 2. 启动标准 JSON-RPC 2.0 Stdio MCP 工具服务器
foreshadow mcp --workspace . --verify-cmd "npm test"

# 3. 在隔离 CoW 影子工作区中安全试运行任意命令并输出五维爆炸半径回执
foreshadow exec "npm test" --workspace . --json

# 4. 试运行脚本，仅当退出码为 0、非高危销毁且无宿主机并发冲突时原子提交至宿主机
foreshadow exec "node scripts/codemod.mjs" --workspace . --commit

# 5. 运行确定性多轮基准测试（支持 --json 输出结构化指标）
foreshadow bench
```

### 3.3 主流 AI 编程智能体即插即用配置

#### Claude Code
```bash
claude mcp add foreshadow -- node /absolute/path/to/foreshadow/dist/cli.js mcp --workspace . --verify-cmd "npm test"
```

#### DeepSeek Harness (`dsh`) — 代理 + MCP 双模协同 (`~/.dsh/config.json`)
```json
{
  "apiBaseUrl": "http://127.0.0.1:8787/v1",
  "model": "deepseek-reasoner",
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": ["/absolute/path/to/foreshadow/dist/cli.js", "mcp", "--workspace", ".", "--verify-cmd", "npm test"]
    }
  }
}
```

#### `mu` 智能体 (`.mu/settings.json`)
```json
{
  "provider": {
    "baseURL": "http://127.0.0.1:8787/v1",
    "streaming": true
  },
  "mcp": {
    "foreshadow": {
      "command": "node",
      "args": ["/absolute/path/to/foreshadow/dist/cli.js", "mcp", "--workspace", "."]
    }
  }
}
```

#### Cline / Cursor (`.cursor/mcp.json` / `cline_mcp_settings.json`)
```json
{
  "mcpServers": {
    "foreshadow": {
      "command": "node",
      "args": [
        "/absolute/path/to/foreshadow/dist/cli.js",
        "mcp",
        "--workspace",
        "${workspaceFolder}",
        "--verify-cmd",
        "npm test"
      ]
    }
  }
}
```

### 3.4 TypeScript SDK 编程接口

```typescript
import { ForeshadowRuntime } from 'foreshadow';

const runtime = new ForeshadowRuntime({
  workspaceRoot: process.cwd(),
  maxConcurrentSpeculations: 4,
  defaultVerifyCommand: 'npm test',
});

// 1. 实时喂入任意字节分片的 SSE 或内联 <think> 推理流
runtime.ingestReasoningChunk('turn-1', '<th');
runtime.ingestReasoningChunk('turn-1', 'ink>检查 `jwt.ts` 第 40 行附近的 `verifySignature`</thi');
runtime.ingestReasoningChunk('turn-1', 'nk>');
runtime.flushReasoningStream('turn-1');

// 2. 窄区间读取在 <0.2ms 内从 SWAN 宽缓存无损切片返回（或挂载飞行中 Promise）
const slice = await runtime.readFile('src/auth/jwt.ts', 35, 60);
console.log(slice.source, slice.waitMs, slice.result.lineEnding);

// 3. 在 CoW 影子空间内预演命令并校验爆炸半径
const { result: receipt } = await runtime.shadowExec({
  command: 'node scripts/migrate.mjs && npm test',
  keepAlive: true,
});

if (receipt.commitSafety.canAutoCommit) {
  const commit = await runtime.commitShadow(receipt.shadowId);
  console.log('是否成功原子提交:', commit.committed, '冲突列表:', commit.conflicts);
} else {
  await runtime.rollbackShadow(receipt.shadowId);
}

await runtime.close();
```

---

## 4. 真实基准评测与回归测试结果

在 **Node.js `v22.17.0` (`win32-x64`)** 上对 25 文件真实工程运行 `node dist/cli.js bench` 实测结果：

| 评测阶段 / 核心指标 | 传统串行基线 Agent | `foreshadow` 运行时 | 实测收益 / 安全结果 |
| :--- | :---: | :---: | :---: |
| **工具调用总同步阻塞等待耗时** | `504.62 ms` | **`56.15 ms`** | **节省 `448.47 ms`（延迟降低 `88.87%` · `8.99×` 加速）** |
| **第 1 轮：目录探测 + 窄 Grep + 3 次窄行读取** | `148.28 ms` | **`3.47 ms`** | **`5/5` SWAN 窄投影全部命中（`-97.7%`）** |
| **第 2 轮：写入补丁 + CoW 影子 `node --test`** | `171.36 ms` | **`50.58 ms`** | **飞行中 Promise 合并命中（`-70.5%`）** |
| **第 3 轮：跨模块审计切片 + 二次验证** | `184.98 ms` | **`2.10 ms`** | **Merkle 绑定 `verify_cmd` 瞬时命中（`-98.9%`）** |
| **第 4 轮：幻觉高危清理 `rm -rf src/auth`** | **宿主机损毁（`src/auth` 被删）** | **`100.0%` 宿主机完好保留** | **前后 Merkle 根 `fd1a4f44...` 完全一致** |
| **SWAN 包含格综合命中率** | `0.0%` | **`100.0%`** | `7` 次完成态命中 + `1` 次飞行中合并命中 |
| **CoW 影子工作区平均快照开销** | N/A | **`12.55 ms`** | 优于 `<15ms` 指标 · `0` 次虚假 `ENOENT` |

全部 **22 / 22** 项自动化单元、集成与 9 大对抗边缘场景回归测试均在 `1.25s` 内通过（详见 [`docs/TEST_REPORT.md`](./docs/TEST_REPORT.md)）。

---

## 开源协议

基于 [MIT License](./LICENSE) 开源发布。
