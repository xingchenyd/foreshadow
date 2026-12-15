# LongMemEval · 会话证据回查 / Session evidence retrieval

## 中文

比较最近 6 组问答与本地回查策略，检查一条新问题需要的历史证据能否重新进入候选上下文。按题计算，只有该题所有标注消息的完整正文都在近期窗口或检索结果里，才算完整覆盖。演示仅测检索，没有调用模型、评分答案或测量费用。

数据来自 [LongMemEval](https://github.com/xiaowu0162/LongMemEval) 的[固定数据版本](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/tree/98d7416c24c778c2fee6e6f3006e7a073259d48f)。S 包含干扰历史，Oracle 仅含预选证据会话。两份数据使用相同的 500 道题，每份排除 30 道应拒答题，剩余 470 题共标注 886 条证据消息。两列不得相加。先观察了 48 组策略的表现，之后调整容量和排序，在同一批题上复测，未做独立盲测。

| 策略 / Strategy | S · 完整覆盖 / full coverage | Oracle · 完整覆盖 / full coverage |
|---|---:|---:|
| 仅末 6 组 / Last six pairs | 6 (1.28%) | 171 (36.38%) |
| 活跃窗口 / Actual live window | 6 (1.28%) | 170 (36.17%) |
| 48 组 + 精确词 / 48 + literal | 11 (2.34%) | 214 (45.53%) |
| 1,500 组 + 精确词 / 1,500 + literal | 25 (5.32%) | 214 (45.53%) |
| 48 组 + 主题前 6 / 48 + ranked top 6 | 42 (8.94%) | 407 (86.60%) |
| 1,500 组 + 主题前 6 / 1,500 + ranked top 6 | 286 (60.85%) | 407 (86.60%) |

### 回查预算 / Retrieval budget

下表使用 1,500 组上限，按同一主题排名依次取候选，遇到无结果时停止。回查长度按 470 题平均计算，仅计本地取出的正文。第 4 到第 6 次合计多覆盖 70 题，平均每题增取约 3,277 个代码单元。这些读取会占用当轮有限的工具次数。

| 最多次数 / Max lookups | S · 全覆盖 / full | S · 调用合计 / calls | S · 平均长度 / mean UTF-16 units | Oracle · 全覆盖 / full |
|---:|---:|---:|---:|---:|
| 1 | 95 (20.21%) | 470 | 671.8 | 297 (63.19%) |
| 3 | 216 (45.96%) | 1,409 | 2,488.9 | 383 (81.49%) |
| 6 | 286 (60.85%) | 2,812 | 5,766.2 | 407 (86.60%) |

For the 1,500-pair pool, we take the first one, three or six results of the same ranking and stop when a rank returns no result. Mean length counts only retrieved text across all 470 scored questions. On S, ranks four through six recover all missing evidence on 70 additional questions at a mean extra cost of about 3,277 UTF-16 units per question. These lookups share the turn's tool budget.

### 方法和边界

1. 按原始数组顺序，只配对同一段会话中相邻的用户提问和助手回答。每个问题单独创建一个真实的 [SessionHistory](../../desktop/context.cjs) 并将配对结果作为一个合成任务回放。未配对的消息不会塞入其他对话，相关的遗漏仍算未命中。实际应用不会跨任务查找。
2. 回放输入只含问题和按顺序排列的角色与原文。所有检索结束后，才用消息位置核对 `has_answer`。不读取参考答案和答案会话 ID。S 共 231,606 条历史消息，配成 114,870 组。Oracle 共 10,288 条，配成 5,140 组。
3. 活跃历史上限为 6 组和 24,000 个序列化 UTF-16 代码单元。旧暂存上限为 48 组及 128,000 单元，扩大后为 1,500 组及 2,000,000 单元。精确词策略取问题里最长的至多 6 个非停用词，逐个匹配最新一条包含原文的旧消息。主题策略使用问题的前 512 个单元，按稀有词、相邻短语和消息长度排序。每次返回 1 段，最多 2,000 个单元。主题策略在能装下整条消息时从开头取，精确词策略沿用以命中位置为中心的窗口。两个策略同时改变排序和截取方式。
4. 结果记录在 [s.json](s.json) 和 [oracle.json](oracle.json)。`topicComplete.all` 要求每条证据消息完整可见。`topic.all` 允许只找到片段，此时 S 为 294 题。有标注的消息里还可能有大量无关文字。结果无法证明模型最终会选择相同的关键词、引用正确片段或给出正确答案。

## English

This is a local retrieval diagnostic using the [official dataset](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/tree/98d7416c24c778c2fee6e6f3006e7a073259d48f). S includes distractor sessions. Oracle includes only preselected evidence sessions. Both use the same 500 questions. Excluding 30 abstention items leaves 470 questions and 886 labeled messages per split. We increased retention and changed retrieval after observing the 48-pair run, then reran the same splits. The results are exploratory.

Each question gets a fresh [SessionHistory](../../desktop/context.cjs). The harness replays consecutive user/assistant pairs within source sessions, preserving array order and treating the paired history as one synthetic task. Unpaired messages cannot be retrieved and still count as misses. Actual app sessions remain isolated. The lookup code sees only role, text and the new question. It checks message positions against `has_answer` only after retrieval. Reference answers and session labels never enter lookup.

The recent window keeps at most six pairs and 24,000 serialized UTF-16 units. We compare 48 pairs / 128,000 units with 1,500 pairs / 2,000,000 units. Literal search takes up to six of the longest non-stopwords in the question, returning the latest exact match for each. Topic search uses the first 512 units of the question, rewards rare terms and adjacent phrases and normalizes for length. Each lookup returns one excerpt of up to 2,000 units. Ranked lookup includes a whole matching message when it fits. Literal lookup preserves its earlier match-centered cropping. Both ranking and excerpt selection change.

Full coverage requires all annotated messages to be completely visible in the recent window or results. The relaxed `topic.all` metric allows partial matches and covers 294 S items. The benchmark exercises the memory component directly. It omits provider transport limits, tool schemas, model decisions, billing and answer evaluation. Actual requests can trim further. These figures are independent of the official answer-quality leaderboard.

## 复现 / Reproduce

Node.js 22 + curl. Run from the repository root. The scripts stream the two public JSON files and verify byte counts, SHA-256 hashes and aggregate metrics. No model or authentication is required. Downloads are approximately 15 MB and 277 MB.

```sh
node --test scripts/longmem/eval.test.cjs
node scripts/longmem/eval.cjs --check
node scripts/longmem/eval.cjs --s --check
```

To use an existing pinned file, add `--input path/to/file.json` to the matching command. Checksums and immutable URLs are in [s.json](s.json) and [oracle.json](oracle.json). The app does not download these datasets.
