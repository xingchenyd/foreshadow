# 从一篇报道到 Word 备忘录 · From one article to a Word memo

[Windows 录屏 / Windows recording](agent-0.12.0.mp4) · [中文字幕](agent-0.12.0.zh.vtt) · [English captions](agent-0.12.0.en.vtt) · [用量 / Usage](../screenshots/meter-012.png)

**材料与署名 · Source and attribution**

Geraldine Bedell, [*New work order*](https://thelongandshort.org/spaces/coworking), The Long + Short, 22 July 2016. © Nesta. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). 采用 [QuALITY](https://github.com/nyu-mll/quality) 的纯文本版本，自拟中文任务，模型概括、翻译并加入虚构团队假设。价格反映报道当时的情况。The Chinese responses summarize and translate the plain-text version in QuALITY. The team of eight and its plans are fictional. Prices refer to 2016. The original images are not used.

## 四轮操作 · Four turns

Foreshadow Agent 0.12 development build on Windows, recorded from [5cf0a7c](https://github.com/xingchenyd/foreshadow/commit/5cf0a7c) using real Codex app-server replies from GPT-6.3-Astra at extra high effort. A script drives the visible controls in an isolated profile. Waiting between submission and answer has been shortened. This walkthrough is excluded from benchmark results.

使用 Windows 开发版、独立测试配置和真实 Codex 会话，脚本操作可见界面。全程工作区只读，Word 由应用写入独立导出目录。视频只剪短提交后等待回复的部分。问题由我们编写，未计入公开基准分数。

| 时间 / Time | 操作 | Action |
| --- | --- | --- |
| 00:00 | 选择模型与推理强度，确认本地预测的权限 | Select the model, reasoning effort and predictive context |
| 00:08 | 保留报道，询问 Bulb 的选址原因 | Pin the article and ask why Bulb chose a shared office |
| 00:17 | 查看首轮实际带入的材料和未使用的预读页 | Inspect which text went out and which prepared page went unused |
| 00:20 | 对比两家的收费方式 | Compare pricing in a table |
| 00:27 | 加入八人团队与扩员假设 | Add a team of eight and a growth scenario |
| 00:34 | 导出 Word，检查最后一轮复用和累计用量 | Export a Word memo and inspect reuse and total usage |

## 如何读用量 · Reading the counters

| 轮次 / Turn | 新增原文字符 / New text | 常规首发字符 / Usual | 实际首发字符 / Sent | 输入 / Input | 其中缓存 / Cached | 输出 / Output |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 8,685 | 12,534 | 9,201 | 17,702 | 14,848 | 366 |
| 2 | 8,272 | 12,626 | 8,874 | 20,027 | 17,699 | 413 |
| 3 | 6,229 | 12,536 | 6,789 | 21,884 | 20,024 | 317 |
| 4 | 0 | 12,832 | 752 | 22,396 | 21,881 | 446 |

前三轮覆盖 23,186 个原文字符，第四轮沿用会话。第四轮新增原文为 0，模型仍处理了 22,396 个输入 Token，其中 515 个未命中缓存。全程没有补读或命中预读页。常规首发由同一份本地材料生成，仅用于字符对比。要判断能否省时、省额度，请看[独立对照实验](../../scripts/expanded/PROTOCOL.md)。

All 23,186 source characters were introduced across turns 1–3. The fourth turn reused the thread and still consumed 22,396 input tokens including 515 uncached. No page reads or prefetch hits occurred. “Usual” is the length of an alternative first message assembled locally. Only one setting went to the provider here. Use the [paired experiments](../../scripts/expanded/PROTOCOL.md) for comparisons.

[用量截图](../screenshots/meter-012.png)重新打开了录屏的本地记录，用新版界面展示同一笔用量。四轮共 82,009 个输入 Token，其中 74,452 个命中缓存。按 [Astra Standard 参考费率](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business)估算，缓存读取占 0.74452 / 3.79792 积分。实际以服务商账单为准。

The [meter screenshot](../screenshots/meter-en-012.png) reopens the same recorded session in the updated app. Cache reads represented 90.8% of input tokens but only 19.6% of estimated Standard credits including output. The local client version shown when reopening can differ from the one used for the original turns.

Video · H.264 · 1520 × 1030 · 30 fps · 50.9 s · SHA-256 `1dbb76c1cd2dbaf2c773ad0e2c21b4fd07978f5dae02c06e82363e6fec07805e`.
