# Foreshadow Agent

[下载 Windows x64 预览版 0.1.0](https://github.com/xingchenyd/foreshadow/releases/download/agent-v0.1.0/Foreshadow-Agent-0.1.0-win32-x64.zip) · [版本与 SHA-256 校验文件](https://github.com/xingchenyd/foreshadow/releases/tag/agent-v0.1.0) · [独立 MCP 接入](../README.zh-CN.md)

在桌面上选一个项目，向 Codex 提问，观察它读了哪些文件，再决定是否允许它修改项目。预读工具随应用一起启动。已有其他编程客户端的用户，也可以只接入命令行版 MCP。

![两个临时文件上的本地预读验证](../assets/agent-demo.png)

## 第一次使用

1. 完整解压 ZIP，打开目录里的 `Foreshadow Agent.exe`。预览包尚未签名。可在 PowerShell 用 `Get-FileHash .\Foreshadow-Agent-0.1.0-win32-x64.zip` 对照发布页的 SHA-256。请保留同目录的 DLL、`resources` 和 `locales`。
2. 点右上角「本地验证」。应用会新建一个临时项目，读取引用了 `price.ts` 的 `cart.ts`，等预读完成后再读 `price.ts`。展开工具行可查看来源和等待时间。演示结束会清理两个临时文件，不发起模型推理。
3. 使用官方 Codex 时，先在本机官方客户端登录。左下角显示连接结果和 CLI 版本。检测失败可点击重新检测，或者将环境变量 `FORESHADOW_CODEX_PATH` 指向官方 `codex.exe` 的绝对路径后重启。桌面包自带运行工具所需的 Node 环境，不含 Codex 本体。
4. 按 `Ctrl+O` 选择项目，保留「只读」。可以先问「请用 foreshadow 的 list_dir 和 read_file 找到项目入口，说明怎么启动，并列出引用的文件」。按 Enter 发送，Shift+Enter 换行，Esc 停止。右上角的统计显示本轮模型用量和当前记录中带来源的工具调用。
5. 若要让 Codex 编辑文件，用 `Ctrl+N` 新建任务，确认项目目录后切换到「允许写入项目」。这会允许 Codex 在沙箱内直接修改文件和运行命令。停止任务不会撤销已完成的修改。建议在 Git 项目中检查 diff 后再保留。

## 三种路径

| 选择 | 模型与数据 | 能力 |
| --- | --- | --- |
| 官方 Codex | 由本机 [Codex App Server](https://developers.openai.com/codex/app-server/) 维护登录和请求，应用使用标准速度档 | 选择账号可用模型、流式回复、连续追问、只读或项目写入 |
| 其他模型 API | 自行提供完整的 Chat Completions 地址、模型名和密钥。请求直接发给所选服务商 | 支持工具调用的模型可以查阅项目，每轮至多 6 次只读调用。完成后显示回答 |
| 本地验证 | 仅临时示例和本机 MCP 处理程序 | 不需要账号或模型，验证缓存能否复用 |

在新任务中点击左下角连接设置，或打开模型选择器，配置其他模型。地址示例为 `https://example.com/v1/chat/completions`。远程服务需要 HTTPS 和 Bearer Key。本机 `localhost` 或 `127.0.0.1` 可用 HTTP，允许空密钥。密钥只保存在本次进程内。提示词、对话上下文和模型实际请求的工具结果可能发送给对应服务商，请选择允许交给该服务商处理的项目。兼容 API 每条提问最多 12,000 字符，每条工具结果最多 12,000 字符，超出时提示截断。追问保留最近至多 6 组已完成问答，序列化长度上限 24,000 字符。

## 预读和用量

应用把三个只读操作 `read_file`、`list_dir`、`grep_search` 注册到当前会话。预读在本机根据已读文件的依赖关系进行，不增加预测模型请求。只有下一次请求命中时才可能省去等待。Codex 自带工具、Shell 命令和其他 MCP 不经过这套缓存。打开「预读」不会改变模型解码速度。

一组 Windows x64 开发验证使用官方 Codex CLI 0.177.1、相同模型、两个新会话和同一句问题，明确要求按顺序各读取一次 `cart.ts` 和 `price.ts`。两次都回答 126。下表为该轮所有模型请求累计的 Token，缓存输入已经包含在输入总量中。

| 本地预读 | 第一次读取 | 第二次读取 | 总输入 | 其中缓存输入 | 输出 |
| --- | --- | --- | ---: | ---: | ---: |
| 开 | 普通 | 命中 | 62,713 | 46,720 | 143 |
| 关 | 普通 | 普通 | 62,893 | 46,848 | 210 |

本次输入加输出分别为 62,856 和 63,103。这里包括宿主上下文、工具定义及多次推理请求，不能把这些数字都归到两个文件上。两次回答措辞和缓存状态不同。每种设置只有一次观测，无法据此推断稳定的速度、费用或订阅额度倍数。模型输入缓存和本地文件缓存是两套独立机制。

## 权限和历史

- 只读是默认值。仅对随包提供的三个只读工具设置当前线程的调用许可。文件写入由官方 Codex 沙箱执行，额外权限申请会被拒绝。官方 CLI 仍可使用自己的配置和工具。Foreshadow 的目录约束仅适用于自己的工具。
- 应用通过标准输入输出连接官方进程和本地 MCP，不读取登录令牌，不修改全局 Codex 配置，不启动模型反向代理。Windows 上先在空目录检查官方 [MXC 沙箱](https://developers.openai.com/codex/windows/) 是否可用。通过时仅在本次进程选择 MXC，否则使用官方默认沙箱。写入前还会核实就绪状态。
- 本地记录位于 `%APPDATA%\Foreshadow Agent\history.json`，以明文保存所选路径、任务消息、工具摘要和用量，最多 40 项，每项最近 240 条消息。不要在提示中粘贴密钥。侧栏可删除本机记录，删除操作不影响服务商的记录或项目文件。
- 同一时间运行一个任务。当前模型会话可继续追问，启动另一个任务或重启应用后，原记录可回看。新建任务时重新选择权限。左侧栏可用 `Ctrl+B` 收起。

## 从源码构建

在仓库根目录使用 Node.js 22.12+。开发和打包需要下载 Electron，首次下载可能较慢。

```powershell
npm ci
npm run build
npm --prefix desktop ci
node desktop/node_modules/electron/install.js
npm --prefix desktop test
npm --prefix desktop start
npm --prefix desktop run package:win
```

输出目录为 `desktop/dist/Foreshadow Agent-win32-x64`。打包脚本只复制运行时代码、界面、许可证和编译产物。独立 CLI 的安装方式保持不变。

## English quick start

Extract the entire unsigned Windows x64 preview and launch `Foreshadow Agent.exe`. The Chinese UI offers a local demo (本地验证), a project picker (Ctrl+O), and a new task button (Ctrl+N). The installed official Codex client manages authentication. Read-only mode is the default. Switching to 允许写入项目 authorizes sandboxed project edits. Esc stops a running task without rolling back changes.

Alternatively, configure a Chat Completions endpoint in the lower left. The API mode is read-only. Prompts and requested tool results can go to the configured provider. The key stays in memory. Task history is plaintext on disk. File prefetch avoids some local waits and adds no prediction request. Model token totals and subscriptions depend on the provider and task.
