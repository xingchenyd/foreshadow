# 分段复用实测 · Reusing disjoint line ranges

## 测了什么

编程助手先读一个文件的第 1–20 行，再读第 21–40 行。此前两次请求都要加载全文、计算摘要并分行，缓存只留请求的那一段。现在第一次读完后，小文件的分行结果留在当前会话。第二次请求先校验文件，再截取对应行。只有实际返回的行参与下一份文件的预测。

- 仅在前台读取普通文件时扩大缓存范围，文件最多 64 KiB 且不超过 2,048 行。较大文件继续按原请求范围保留，整个读取缓存上限仍为 256 项。这会增加部分小文件在内存中保留的数据量。
- 检查文件大小、修改时间和状态变化时间。时间戳变化或处于 50 毫秒窗口内时会重新读取并核对 SHA-256。检测到内容变化后重新执行读取。
- [源码实现](../src/containment/projections.ts)和[缓存复用](../src/containment/lattice-cache.ts)不会把额外行发给模型。普通分段复用只计入缓存命中，独立统计跨文件预读命中。

## 固定输入对照 · Matched replay

Windows x64, Node 22.17.0. Both builds read the same 24 TypeScript files from [088ac74](https://github.com/xingchenyd/foreshadow/tree/088ac743a7b7982b58342236f0479081282f4005/src), in path order, in disjoint windows of 20 lines. Each run starts a fresh direct MCP session with cross-file prefetch off. No model was involved.

| 构建 Build | 文件 Files | 请求 Requests | 完整执行 Direct executions | 分段复用 Cache hits |
| --- | ---: | ---: | ---: | ---: |
| 088ac74 | 24 | 375 | 375 | 0 |
| Small-file reuse | 24 | 375 | 24 | 351 |

两版的 375 个请求、工具文本和结果按顺序计算 SHA-256，两个摘要相同。脚本独立比对源文件对应行、行号和字节长度。时间、命中来源等诊断信息排除在内容比较之外。检出时采用不同换行符会改变摘要，同一份输入上的两版摘要应一致。

Full-file processing fell by 93.6% in this deliberately sequential workload. This counts calls that load and split a file. Metadata checks and occasional reads for freshness still occur. Tool request count stayed at 375. The replay does not measure physical disk reads, wall-clock savings, model tokens or quota. For agents that read each file once, this optimization offers little benefit.

## 复现 · Reproduce

在当前源码目录运行。需要本地有对应的 Git 提交、Node.js 22 及开发依赖。下面的 PowerShell 使用一个新临时目录保存旧版本的源码和编译产物，比较前后两个版本时都指向同一份旧源码。

~~~powershell
npm ci
npm run build
$base = Join-Path ([IO.Path]::GetTempPath()) ('foreshadow-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $base | Out-Null
git -c core.autocrlf=false archive --format=zip --output="$base/base.zip" 088ac743a7b7982b58342236f0479081282f4005 src package.json tsconfig.json
Expand-Archive -LiteralPath "$base/base.zip" -DestinationPath "$base/tree"
node node_modules/typescript/bin/tsc -p "$base/tree/tsconfig.json" --typeRoots "$PWD/node_modules/@types"
$previous = node scripts/eval-ranges.mjs --root "$base/tree" --runtime "$base/tree/dist/index.js" | ConvertFrom-Json
$current = node scripts/eval-ranges.mjs --root "$base/tree" | ConvertFrom-Json
if (!$previous.sha256 -or $previous.sha256 -ne $current.sha256) { throw "Reply mismatch" }
$previous, $current | Format-Table files, requests, directExecutions, hits, sha256
~~~

For a quick check on the current tree run `node scripts/eval-ranges.mjs`. The number of requests can change as source files grow. For a comparison use `--root` to pin one source tree and `--runtime` to select each compiled module. See the [replay script](../scripts/eval-ranges.mjs) and [cross-file evaluation](PREDICTION.md).
