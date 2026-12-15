# Public work samples · 公开任务组件验证

These are offline component checks. No model, user simulation, mutation, score for task completion or inference about billing. The downloader retrieves public fixtures, verifies SHA-256 digests and removes the temporary directory when finished. No reference document, prompt or retail record is distributed here.

从仓库根目录执行 `python -X utf8 scripts/workbench-eval/run.py`。需要 Python 3.10+、Node 22、已安装的 desktop 依赖与公网读取权限。脚本只用官方题面做本地关键词索引，数据中的指令不会执行。版本、题号、引用附件、校验和见 [sources.json](sources.json)，汇总见 [results.json](results.json)。

## [OpenAI GDPval](https://huggingface.co/datasets/openai/gdpval)

从 train 前 15 项选择 5 份小型材料，覆盖两份 XLSX、两份 PDF 和一份 DOCX。桌面 parseFile 均返回非空文本且未标记截断。将原题和解析文本传给共享 selectEvidence，用 1,500 与 6,000 UTF-16 码元预算校验每个片段的原文位置、顺序和上限。

按文件统计题目和全文共有的不同英文词（长度至少 5）或数字串（至少 3 位），再数选段保留多少。6,000 预算下为 56/57，直接取相同预算的开头也是 56/57。1,500 预算下，第 1 行材料因要求完整覆盖而返回 coverage，第 8 行 PDF 只保留 2/4，直接取开头保留 4/4。行号从零开始。这项词汇代理指标无法证明事实充分性或表格完整性。

## [τ²-bench retail](https://github.com/sierra-research/tau2-bench/tree/d92229001ad574251e4696545abcae1e74c3edaf/data/tau2/domains/retail)

按官方参考动作顺序将 get_order_details、get_product_details、get_user_details 参数映射到初始数据库，不执行工具。114 题中 65 题有可映射记录，共 272 次读取，另有 7 个参数未匹配。每题在单轮 TurnContext 中逐次加入模拟调用与原始记录并以 OpenAI 格式序列化，检查调用标识、最新记录标识和完整内容。

| JSON 字符预算 | 成功序列化 | 最终完整保留 | 重复合并 | 其余裁剪 | 各题最后一项保留标识 |
|---|---:|---:|---:|---:|---:|
| 12,000 | 272 | 249 | 16 | 7 | 65/65 |
| 32,000 | 272 | 256 | 16 | 0 | 65/65 |

这里固定短提示词、空工具定义，不模拟写操作、状态变化、用户或完整官方工具返回格式。预算以序列化字符计，和模型 Token 的价格没有直接对应关系。
