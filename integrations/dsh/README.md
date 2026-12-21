# Foreshadow for DeepSeek Harness

Use a local evidence selector before a DeepSeek Harness step. Explicitly pick up to three **text files attached to your current message** and ask a question. The plugin calls the same selection code as Foreshadow Desktop. DSH owns the provider, credentials, tools, approvals and message history.

## Install

This bundle targets **DeepSeek Harness 0.3.0-rc.2, rc.3 and rc.4**. Use a compatible Node runtime (24.22.3 to <25, or 26.13.1+) and pnpm for the DSH CLI. [Official plugin guide](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish) · [Host API](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/core/agent/src/runtime-types.ts#L338-L352) · [Attachment API](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/attachment/attachment/src/index.ts#L240-L254)

From the checkout root, build and test with these commands. A local checkout installation links this directory. Keep the checkout in place and rebuild after changing the shared policy.

```sh
cd integrations/dsh
npm test
npm pack --pack-destination ./dist
```

For a standalone tarball, open a terminal in the folder containing it. In the example, `my-files` is **an existing profile** that supports file attachments. Replace it with your chosen profile in all commands. A new blank profile created by `dsh plugin` contains only the base bundle, so add this extension to a profile with an app.

```sh
dsh --version
dsh plugin --profile my-files add ./dsh-foreshadow-0.2.0.tgz
dsh --profile my-files --dump-config
```

Check for `foreshadow-evidence` and restart your profile. For a checkout link use `dsh plugin --profile my-files add ./integrations/dsh` from the repository root after building. Remove with `dsh plugin --profile my-files remove dsh-foreshadow`. Removing the plugin does not erase messages already logged.

## Use

Attach a UTF-8 text file and begin the **first text block** of the same message with the literal selector, one space, then a question. Number files from 1 in their attachment order. Images do not count.

```text
[foreshadow:1] How much was spent on recycling?
[foreshadow:1,3] Compare the dates on which these leave policies take effect.

[foreshadow:1] Check both questions in the meeting notes.
1. How much was budgeted for annual trail repairs?
2. When was the station inspection scheduled?
```

The 0.2.0 bundle can select separate passages for a numbered list in one long file. It keeps a single selection budget. Where the document uses explicit cross-references it can follow named headings in the same attachment. Use the returned offsets to check the underlying text.

A bare file path, an earlier upload, a quoted instruction, a tool result, or an invalid index cannot trigger this selection. The last direct user message in the current batch is eligible. A rejected step is preserved. DSH's own default behavior for file attachments still applies.

- Accepted formats are .txt, .md, .rst, .csv, .tsv and .json. Text selection does not compute table totals. Use the host's original file tools for exact row-by-row work.
- The host streams and verifies the selected reference. Limits per file are 1,200,000 bytes and 400,000 UTF-16 code units. A total selection budget of 6,000 code units is shared equally. A second bound of 9,000 includes prompt instructions and JSON.
- A separate logged user-role recall includes file indexes and zero-based UTF-16 offsets. Only `complete` includes all text. `relevant` marks retrieved spans and `opening` marks an unmatched opening excerpt. `coverage` defers a detected exhaustive request to the host. Unsupported, damaged or oversized files contribute a status only.
- Treat model-visible excerpts as disclosed to your chosen provider. They may persist in DSH's session history. Only opt in with material you are allowed to share. The plugin makes no network requests, accesses no account state and never opens paths. It neither invokes a second model nor controls the provider's KV cache. It does not add Foreshadow's independent MCP file prefetcher.

## Offline host check

`npm test` builds the shared selector and runs dependency-free tests. Optionally run the following from this source directory with an existing npm installation of the specified official DSH version. Pass the directory **containing** its node_modules. The check mounts Cordis, LocalAttachmentStore and the plugin in an isolated context. It writes a disposable attachment, submits official message objects to the pre-step waterfall, verifies extraction and full-text fallback, and removes its temporary store. No model is contacted.

```sh
node verify-host.mjs /path/to/isolated-dsh-project
```

Tested on Windows with Node 24.22.3. DSH 0.3.0-rc.2 used Cordis 4.2.0. The rc.3 and rc.4 installations used Cordis 4.2.1. Each test used a disposable profile and the headless help command. The offline test extracted a fact from the last line of an 8,512-character fixture. No signed-in session, model answer, billing or end-to-end speed was evaluated.

---

# 在 DeepSeek Harness 中使用 Foreshadow

这个原生插件会在模型调用前，针对你本条消息明确选择的文字附件，使用 Foreshadow 桌面端的共享逻辑整理材料。模型、账号、工具、审批和会话日志仍由 DSH 负责。

## 安装与使用

1. 通过 `dsh --version` 核对版本。当前支持 0.3.0-rc.2、rc.3 和 rc.4。示例中的 `my-files` 请换成已有且支持文件附件的 DSH 配置名称。预先构建好的 tgz 可以直接安装，无需下载整个仓库。
2. 在 tgz 所在目录执行 `dsh plugin --profile my-files add ./dsh-foreshadow-0.2.0.tgz`。通过 `dsh --profile my-files --dump-config` 确认存在 `foreshadow-evidence` 并重启该配置。
3. 附加文字材料，在同一条消息开头写下以下指令之一。文件按当前消息的附件顺序从 1 开始计数，图片不计入。一次最多选 3 份。一般提问不加前缀即可。
4. 如需卸载，执行 `dsh plugin --profile my-files remove dsh-foreshadow`。已写入的会话记录仍在。

```text
[foreshadow:1] 回收支出是多少？注明依据。
[foreshadow:1,3] 对比两份请假制度的生效日期。
```

支持 UTF-8 的 txt、md、rst、csv、tsv、json。每份文件限 120 万字节、40 万个 UTF-16 码元。本轮所有附件共享 6,000 码元选段预算。仅 `complete` 代表包含全文。检测到逐行、全文等要求且预算不足时，插件返回 `coverage`，提示需要用宿主已有的授权工具核查原文。涉及跨表求和或逐项审查时也应核验原文。读取失败、文件超限或编码错误只追加状态。

0.2.0 版可以从同一份长材料的不同位置选段，也能按明确引用查找文内的其他标题。例如上传会议纪要后，在同一条消息里写下两个问题。

```text
[foreshadow:1] 请分别核实
1. 沿湖步道的年度检修预算
2. 东站消防设施验收时间
```

这样的清单共享一个选段预算。若改为“逐项核实”，插件会保守地按全文检查处理，材料放不下时会提示查阅原文。

插件通过宿主的校验接口读取所选附件，不自行打开路径、不接触账号、不发起额外模型请求。选段会发给当前模型并可能保存在历史记录中，请只分享有权交给该模型处理的材料。此插件提供材料整理功能。MCP 工作区预取、模型缓存策略、桌面界面各有独立的执行环境。

在 Windows 上用 Node 24.22.3 和三个独立临时配置验证了这三个版本的官方 CLI 安装、配置合并、headless 帮助页启动和原生 SDK 的附件选段流程。未使用个人账号测试模型回答或计费。
