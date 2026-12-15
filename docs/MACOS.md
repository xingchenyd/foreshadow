# Foreshadow Agent · macOS 预览版

[English](#english) · [版本与下载](https://github.com/xingchenyd/foreshadow/releases) · [原生构建记录](https://github.com/xingchenyd/foreshadow/actions/workflows/macos.yml) · [反馈问题](https://github.com/xingchenyd/foreshadow/issues)

欢迎使用 Apple Silicon 或 Intel Mac 的用户参加稳定性测试并提交 PR。请优先选用示例文件或项目副本。社区测试尤其需要覆盖浏览器下载后的首次启动、系统权限对话框、长任务、休眠唤醒和外部模型连接。

## 选择版本

在苹果菜单中打开「关于本机」。芯片为 Apple M 系列时选 `darwin-arm64`，处理器为 Intel 时选 `darwin-x64`。

1. 在对应版本的 GitHub Release 中下载 `Foreshadow-Agent-<版本>-darwin-<架构>.zip` 和同名的 `.zip.sha256` 文件。如果该架构尚未发布，可查看上方原生构建记录，或按下方说明从源码构建。
2. 进入下载目录，使用 `shasum -a 256 -c 文件名.zip.sha256` 核对压缩包，确认结果为 `OK`。校验值用于比对文件内容。
3. 用 Finder 解压并将整个 `Foreshadow Agent.app` 移到「应用程序」。保留应用包内部的文件和目录结构。

**签名状态**　预览包采用本机临时签名（ad hoc），未使用 Apple Developer ID，未经过 Apple 公证。系统可能拦截浏览器下载的应用。请保留系统保护设置，参考 [Apple 的应用安全说明](https://support.apple.com/en-us/102445)。如有提示，欢迎记录完整提示和系统版本，或选择从已审阅的源码构建。

## 首次使用

- 先点「本地验证」检查文件读取，无需登录或消耗模型额度。按 `⌘K` 打开搜索，`⌘P` 查找文件，`⌘N` 新建任务。
- 点击红色关闭按钮或按 `⌘W` 会隐藏主窗口并保留草稿。正在执行任务时会先询问是否保留后台工作。点击程序坞图标或按应用菜单内的 `⌘0` 可恢复窗口。用 `⌘Q` 退出。
- 使用 Codex 时，先安装官方客户端或 CLI 并登录。Foreshadow 查找可执行的 `codex`，兼顾 Finder 启动、Homebrew 的常用路径和「应用程序」中的 Codex.app。如果自定义安装位置，可从终端设置 `FORESHADOW_CODEX_PATH` 为绝对路径并启动应用。
- 应用在系统的「文稿」目录下创建 `Foreshadow/Workspaces` 和 `Foreshadow/Exports`。如果系统询问访问权限，请仅授予当前任务所需的访问。更多操作见[中文手册](../desktop/README.zh-CN.md)。

## 反馈与贡献

请先在 [Issues](https://github.com/xingchenyd/foreshadow/issues) 查找相同问题。反馈时写清 macOS 版本、芯片类型、应用版本、安装方式、最小复现步骤、预期和实际结果。请移除账号信息、密钥、对话内容、个人目录和私人材料。修复 PR 请注明测试机型及已运行的检查。

<a id="english"></a>
## English

[Release downloads](https://github.com/xingchenyd/foreshadow/releases) · [Builds](https://github.com/xingchenyd/foreshadow/actions/workflows/macos.yml) · [Agent guide](../desktop/README.md)

Stability reports and pull requests are welcome on both Intel and Apple Silicon Macs. Use test files or a project copy. Please include the chip, macOS and app versions, distribution method, steps, expected behavior and symptoms in your [issue](https://github.com/xingchenyd/foreshadow/issues). Remove private content and account details. Include relevant test results in a fix PR.

1. Open **About This Mac**. Choose the `darwin-arm64` ZIP for Apple silicon or `darwin-x64` for Intel and download its matching `.zip.sha256`. When using an Actions artifact, first unpack the outer artifact to find both files.
2. In the download directory, run `shasum -a 256 -c filename.zip.sha256` with the downloaded checksum filename. Check for `OK`, extract the ZIP and move the complete **Foreshadow Agent.app** bundle into Applications.
3. Preview bundles use ad hoc signing. They lack an Apple Developer ID signature and notarization. macOS may block a downloaded build. Keep system protections enabled, consult [Apple’s guidance](https://support.apple.com/en-us/102445) or build from reviewed source.
4. Use the built-in local check first. It reads temporary files without a provider. The red close button and **⌘W** hide the main window and preserve your draft. Click the Dock icon or use **⌘0** within the app to bring it back. **⌘Q** quits. Search with **⌘K**, open a file with **⌘P**, and start a task with **⌘N**.
5. For Codex, sign in using the official app or CLI. Finder launches include common Homebrew paths and Codex.app discovery. Set `FORESHADOW_CODEX_PATH` to an absolute executable path when launching from a terminal if needed. Local exports and newly created workspaces go under the system Documents folder in `Foreshadow`.

## 本机构建与测试 / Native builds and tests

在对应架构的 Mac 上，从仓库根目录运行。需要匹配芯片的 Node.js 22.12 或更高版本及 macOS 开发工具。下面的测试以隔离的临时目录运行。Run at the repository root with a native Node.js 22.12+ and macOS developer tools. Use a separate native checkout for each architecture.

```sh
npm ci
npm run build
npm --prefix desktop ci --ignore-scripts
npm --prefix desktop run package:mac
npm --prefix desktop run test:mac
arch="$(node -p 'process.arch')"
exe="desktop/dist/Foreshadow Agent-darwin-$arch/Foreshadow Agent.app/Contents/MacOS/Foreshadow Agent"
node desktop/scripts/smoke-delivery.cjs "$exe"
node desktop/scripts/smoke-jobs.cjs "$exe"
```

[工作流](../.github/workflows/macos.yml)在两个原生架构上分别打包，重新解压后验证程序签名、图标、原生图形模块、窗口恢复、离线预读、附件与 DOCX 交付、队列取消和恢复。仅上传通过检查的 ZIP 和校验文件。模型响应来自本机测试服务，不能据此认定真实账号、浏览器下载后的 Gatekeeper 行为或长期稳定性已验证。

The [workflow](../.github/workflows/macos.yml) builds separately for each architecture. It unpacks the generated archive, checks signatures, icon metadata and native graphics, then exercises window restoration, offline prefetch, document delivery and queue controls. Only a passing build uploads its ZIP and checksum. The model fixtures run on loopback. Actual account access, Gatekeeper behavior after a browser download, sleep and wake, and sustained use need separate testing.
