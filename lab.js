(() => {
  'use strict';

  let currentLang = 'zh';
  let currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
  try {
    if (localStorage.getItem('foreshadow.theme') === 'light') currentTheme = 'light';
  } catch { /* Storage is optional. */ }
  let activeMarkovState = 'grep_search';
  let activeBlastTab = 'destructive';
  let activeAlgebraOp = 'read';
  let activeCfgKey = 'direct';
  let traceTimer = null;

  const activeRadarSeries = new Set(['shortSerial', 'shortPrefetch', 'longSerial', 'longPrefetch']);

  const I18N = {
    en: {
      nav_bento: "Research",
      nav_sim: "Replay",
      nav_viz: "Stream results",
      nav_algebra: "SWAN",
      nav_configs: "Local setup",
      page_title: "Foreshadow Lab",
      back: "← Back to Foreshadow",
      lab_name: "Foreshadow Lab",
      lab_intro: "Four repositories. The same 131 tool calls. Change the time between calls to see when reading ahead pays off.",
      agent_guide: "Desktop guide ↗",
      btn_copy: 'Copy',
      kpi1_title: "Read-only tools",
      kpi2_title: "File prefetched at a time",
      kpi3_title: "Maximum file size for prefetch",
      kpi4_title: "Extra model calls for prediction",
      bento_kicker: "02  /  STREAM ARCHIVE",
      bento_heading: "Inside the earlier runtime",
      bento_lead: "Explore six ideas from the stream and shadow workspace experiments. Direct MCP works only with local tool results.",
      b1_title: "Start local work while a response arrives",
      b1_desc: "The earlier stream experiment read fragments of a scripted response and started selected work before the tool call arrived. The timeline below illustrates that experiment.",
      b2_title: "Resolve paths and symbols",
      b2_desc: "Try a filename, an exported function or a typo in this sample index. The browser only searches the examples below.",
      b3_title: "SWAN · Narrow a wider result",
      b3_desc: "Reuse a file for a line range, a directory tree for a subfolder, or a complete search for a narrower query. Truncated searches cannot establish coverage.",
      b4_title: "Share work already in progress",
      b4_desc: "If a matching request arrives 110 ms into a 180 ms task, it can wait for the remaining 70 ms. A narrow subdirectory search can also race a broad scan.",
      b5_title: "Preview changes and check conflicts",
      b5_desc: "The runtime tries to clone files and can fall back to copying them. It checks file hashes before applying changes. A workspace copy is not an operating system sandbox.",
      b6_title: "Next tool probabilities from local history",
      b6_desc: "Select a tool to see an example transition distribution. In full mode, search results can trigger prefetches of the top matches. The numbers below are illustrative.",
      sim_kicker: "03  /  BROWSER SIMULATION",
      sim_heading: "Replay an earlier experiment",
      sim_lead: "These scripted presets demonstrate the stream runtime and shadow copies. They do not run direct mode or contact any model. Changes are simulated in the browser.",
      btn_play: "Play",
      btn_reset: "Reset",
      sim_stream_hdr: "1. Scripted tool events",
      sim_placeholder: "Choose a preset and play the scripted trace.",
      sim_trie_hdr: 'Workspace Trie Entity Resolution',
      sim_gantt_hdr: "2. Blocking tool wait",
      gantt_serial: "Serial execution",
      gantt_fs: "foreshadow · Overlapped work",
      sim_log_hdr: "Cumulative tool wait",
      blast_hdr: "3. Workspace change preview",
      blast_tab_rm: "Blocked deletion",
      blast_tab_fix: "Verified patch",
      occ_chk_label: 'Simulate concurrent human edit on host jwt.mjs (MVCC conflict)',
      btn_commit: "Apply in demo",
      btn_rollback: "Discard",
      viz_kicker: "04  /  STREAM MEASUREMENTS",
      viz_heading: "Tool wait in the stream experiments",
      viz_lead: "These scripted stream replays do not measure direct mode. The 25-file demo adds 18 ms to uncached reads and scans. Blocking tool wait fell from 504.62 to 56.15 ms (−88.87%, 8.99×). This ratio does not describe whole-task speed. In a separate 426-file replay, 36 paired reads matched, but some searches took longer.",
      c1_title: "Figure 1 · Tool wait in the scripted demo",
      c1_sub: "25 files · hover a bar for the recorded time",
      c2_title: "Figure 2 · Six tasks on a real repository",
      c2_sub: "Median wait in ms, 0 at center and 5 at edge. Smaller is faster. Toggle the series below.",
      c3_title: "Figure 3 · Estimated task time over 25 turns",
      c3_sub: "What if each turn had the tool wait in Figure 1? Vary other work and the fraction of turns that see the full benefit. This model ignores added local overhead.",
      lbl_think_slider: "Other work per turn",
      lbl_files_slider: "Share of turns benefiting",
      alg_kicker: "05  /  SWAN",
      alg_heading: "When can a result be reused?",
      alg_lead: "Explore four projection rules in pseudocode and nine selected regression cases. Check the linked CI run for current test results.",
      r1_t: '1–3 Byte <think> Tag & UTF-8 Splits',
      r1_d: 'KMP prefix automaton parses ["<th","ink>","...","</thi","nk>"], interior < operators, and 2-byte slices across 3-byte CJK UTF-8 sequences.',
      r2_t: 'Write-After-Prefetch & Mid-Flight Invalidation',
      r2_d: 'write_file bumps workspaceGeneration++ and marks running wide reads invalidated=true so coalesced waiters re-read post-write bytes.',
      r3_t: 'Multi-Waiter In-Flight Coalescing',
      r3_d: 'Concurrent narrow slices [1..10] and [21..30] arriving mid-flight attach to one wide read Promise (executions === 1).',
      r4_t: 'Path Traversal Containment Guard',
      r4_d: 'Rejects ../../etc/passwd, ..\\..\\Windows\\win.ini, symlink escapes, and null bytes with PathContainmentError across all 5 tools.',
      r5_t: 'Windows CRLF & Slash Unification',
      r5_d: 'src\\auth\\jwt.ts and src/auth/jwt.ts hit the identical canonical cache key while preserving exact \\r\\n line boundaries.',
      r6_t: 'Two-Phase MVCC Host Conflict Abort',
      r6_d: 'Detects concurrent human edits on live host via SHA-256 mismatch (HOST_MODIFIED_SINCE_SNAPSHOT) and refuses to clobber.',
      r7_t: "Process cleanup after timeouts",
      r7_d: 'Kills hung child trees via taskkill /T /F (Win32) / -PGID (POSIX) on timeout and immediately purges shadow temp directories.',
      r8_t: '50ms Racy-Git Equal-Size Write Guard',
      r8_d: "For recent writes, a hash check can catch a same-size edit with a matching timestamp.",
      r9_t: "Dependency links in a shadow workspace",
      r9_d: "The regression checks that the runtime skips dependency links for the test command and that the sample dependency survives.",
      cfg_kicker: "01  /  LOCAL SETUP",
      cfg_heading: "Connect your coding agent",
      cfg_lead: "Build the CLI with Node.js 22 or later. Replace both paths with absolute paths. In T3 Code, add a project command in Settings → Tools. In Codex, use the MCP command. Start a fresh session and verify that all three tools appear.",
      kpi1_sub: "Read files, list folders and search",
      kpi2_sub: "No queue or recursive prediction",
      kpi3_sub: "Larger files stay on demand",
      kpi4_sub: "Tool descriptions and results still use tokens",
      cfg_build: "Build",
      cfg_mode: "The host chooses which tools to use. Foreshadow only sees calls to its own read_file, list_dir and grep_search. It returns compact results and cannot take over built-in tools or run commands in direct mode. Append --prefetch off to keep the tools without predictions.",
      traceTitle: "426 files · tool wait by task (P50, ms)",
      traceSource: "Read the benchmark method ↗",
      traceNote: "Across six read tasks with three runs each, the stream experiment recorded 6/18 short-window hits and 12/18 long-window hits. The long window adds 1.5 seconds before the tool call. That time is excluded from tool wait. In the short window the median snapshot took 429.51 ms on NTFS with regular file copying.",
      token_title: "Earlier serve replay · How much context did the tools use?",
      token_method: "Measurement notes ↗",
      token_input: "serve mode only · 20 synthetic files · 10 fixed calls · compact text counted with o200k_base",
      token_predict: "Prefetch mode",
      token_upstream: "Forwarded requests",
      token_extra: "Extra model requests",
      token_return: "Tool result tokens",
      token_defs: "With the same calls, the 3 read-only tool definitions take 305 tokens versus 700 for all 9. Across the 10 results, compact MCP text uses 1,934 tokens, compared with 2,327 for plain JSON. The client decides which fields enter the prompt.",
      download: "Download MCP v1.4.0 ↗",
      usage_link: "Historical stream usage counters ↗",
      token_output: "In this run full MCP text used 3,825 tokens. Timing fields vary. The comparison counts only content[0].text.",
      token_note: "This loopback test used the older serve command. It did not measure direct sessions, end-to-end billing or account quotas. Actual context use depends on the host, tools and workload.",
      cfg_direct: "Command",
      cfg_json: "MCP JSON",
      cfg_codex: "Codex CLI",
      cfg_off: "Prefetch off",
      cfg_example: "For example, reading a TypeScript file that imports ./utils may warm utils.ts. A complete search with 1–16 matches in a single source file may also trigger a read. Without a clear candidate, the tool waits for the next request.",
      cfg_replay: "Direct mode in a local replay · With prefetch off and on, the same six tool calls returned identical compact text. Of three files prefetched (101 bytes), two were reused and one (27 bytes) was unused. The test waited for prefetching to finish. It does not measure task speed or account usage.",
      cfg_guide: "Direct setup and verification ↗",
      cfg_t3: "T3 Code tools ↗",
      cfg_codex_help: "Codex MCP ↗",
      nav_measure: "Benchmarks",
      lab_suffix: "Lab",
      report: "Full report",
      metric_time: "Time",
      metric_hits: "Hits",
      gap_label: "Request gap",
      no_gap: "None",
      time_title: "Foreground time · ms",
      hits_title: "Read hits · 4 runs",
      time_method: "Median of four passes. Excludes idle gaps and model time.",
      hits_method: "392 follow-up reads across four passes. Includes in-flight reuse.",
      cfg_more: "What do these tools read?",
      topic_overlap: "Overlap",
      topic_lookup: "Symbol lookup",
      topic_projection: "Projection",
      topic_coalesce: "Shared work",
      topic_merge: "Changes",
      topic_matrix: "Tool transitions",
      preset_full: "A · Four-step workspace replay",
      preset_coalesce: "B · Reuse an in-flight test",
      preset_conflict: "C · Concurrent edit",
      op_read: "Read lines",
      op_grep: "Filter matches",
      op_list: "List a subtree",
      op_verify: "Verify changes",
      lab_menu: "Navigation",
      ready: "Ready",
      step: "Step",
      trace_done: "Replay complete",
      lane_serial: "Serial",
      lane_wait: "Wait 148 ms",
      lane_test: "Test 171 ms",
      lane_stream: "Stream",
      lane_receive: "Stream",
      lane_continue: "Next step",
      lane_read: "Read files",
      lane_copy: "Run test",
      lane_reason: "Model work",
      tele_gen: "Gen",
      tele_serial: "Serial",
      tele_swan: "SWAN hits",
    },
    zh: {
      nav_bento: "实验原理",
      nav_sim: "轨迹回放",
      nav_viz: "流式模式实测",
      nav_algebra: "SWAN",
      nav_configs: "本地接入",
      page_title: "Foreshadow 实验室",
      back: "← 返回 Foreshadow",
      lab_name: "Foreshadow 实验室",
      lab_intro: "在四个开源仓库中，回放同一组 131 次工具调用。切换请求间隔，看看什么时候预读能缩短等待。",
      agent_guide: "桌面版指南 ↗",
      btn_copy: '复制',
      kpi1_title: "只读工具",
      kpi2_title: "同时预读的文件上限",
      kpi3_title: "单个预读文件的大小上限",
      kpi4_title: "预测额外发起的模型请求",
      bento_kicker: "02  /  早期流式实验",
      bento_heading: "早期引擎怎样工作",
      bento_lead: "从六个例子了解流式处理和影子工作区。当前的 Direct MCP 只使用本地工具返回的结果。",
      b1_title: "收到回复片段时启动本地任务",
      b1_desc: "早期实验利用脚本生成的响应片段，在工具调用到达前开始部分工作。下图为当时的时序示例。",
      b2_title: "从文件名和函数名找到路径",
      b2_desc: "试试文件名、导出函数或拼写有误的路径。这里使用内置示例索引，不读取你的工作区。",
      b3_title: "SWAN · 从完整结果中提取片段",
      b3_desc: "读整份文件后可以按行截取，列出目录树后可以提取子目录。复用搜索结果前还要确认它覆盖请求的范围且没有被截断。",
      b4_title: "复用进行中的任务",
      b4_desc: "一个 180 毫秒的任务已经执行了 110 毫秒，此时相同的请求只需再等 70 毫秒。子目录的精确查询也可以与全仓扫描并行，优先使用先到的有效结果。",
      b5_title: "预演文件变更，提交前检查冲突",
      b5_desc: "运行时优先尝试文件克隆，不支持时退回普通复制。应用变更前会复核文件哈希。工作副本只用于预演，不能替代操作系统级沙箱。",
      b6_title: "根据本地调用记录估计下一步操作",
      b6_desc: "选择当前工具，查看下一步操作的示例概率。full 模式可以根据历史转移概率，在搜索完成后预读排名靠前的文件。下方数值用于演示。",
      sim_kicker: "03  /  浏览器模拟",
      sim_heading: "回放早期实验",
      sim_lead: "脚本轨迹演示了流式预取和工作副本。这里没有运行 direct，也不请求模型，所有文件变更均为浏览器中的模拟。",
      btn_play: "播放",
      btn_reset: "重置",
      sim_stream_hdr: "1. 模拟工具事件",
      sim_placeholder: "选择场景，点击「播放」查看预设的工具事件。",
      sim_trie_hdr: '工作区字典树实体消歧结果',
      sim_gantt_hdr: "2. 工具阻塞等待时间",
      gantt_serial: "串行执行",
      gantt_fs: "foreshadow · 提前执行",
      sim_log_hdr: "累计工具等待",
      blast_hdr: "3. 工作区变更预览",
      blast_tab_rm: "阻止删除",
      blast_tab_fix: "已验证补丁",
      occ_chk_label: '模拟人类开发者并发修改宿主机 jwt.mjs（触发 MVCC 冲突保护）',
      btn_commit: "模拟应用",
      btn_rollback: "丢弃副本",
      viz_kicker: "04  /  流式模式数据",
      viz_heading: "流式模式节省了多少工具等待？",
      viz_lead: "两组结果均来自早期流式回放，不能用来衡量 direct 的速度。25 个文件的演示给未命中缓存的读盘或扫描增加 18 毫秒延迟，工具阻塞等待从 504.62 毫秒降至 56.15 毫秒（下降 88.87%）。8.99 倍仅指等待时间之比，不代表整个任务加速。426 个文件的回放里，36 对读取结果一致，部分搜索耗时更长。",
      c1_title: "图 1 · 脚本演示中的工具等待",
      c1_sub: "25 个文件 · 悬停查看各轮毫秒数",
      c2_title: "图 2 · 真实仓库的六类读取任务",
      c2_sub: "工具等待中位数。中心 0 毫秒，外圈 5 毫秒。越靠内越快，点击图例切换。",
      c3_title: "图 3 · 25 轮任务总用时推演",
      c3_sub: "假设每轮的工具等待与图 1 合计值相同。调整每轮其他耗时和获得完整收益的轮次比例，比较预计总用时。此推演忽略额外本地开销。",
      lbl_think_slider: "每轮其他耗时",
      lbl_files_slider: "受益轮次占比",
      alg_kicker: "05  /  SWAN",
      alg_heading: "哪些结果可以复用？",
      alg_lead: "切换四种操作，查看复用条件与示例伪代码。下方选列九项回归用例，最新测试结果见页尾的持续集成记录。",
      r1_t: '1–3 字节 <think> 标签切分与中文 UTF-8 跨块重组',
      r1_d: 'KMP 前缀自动机无损处理 ["<th","ink>","...","</thi","nk>"]、代码内 < 运算符及跨 Chunk 切分的 3 字节中文序列。',
      r2_t: '预取后写入及在途飞行期写入强失效保护',
      r2_d: 'write_file 立即递增 workspaceGeneration++ 并标记运行中旧宽读 invalidated=true，强制挂载等待者重读最新磁盘字节。',
      r3_t: '多并发窄请求单次在途合并',
      r3_d: '飞行途中同时到达的 [1..10] 与 [21..30] 窄切片自动共享同一次底层磁盘/命令 Promise（executions === 1）。',
      r4_t: '全工具路径穿越逃逸阻断',
      r4_d: '在触盘与查缓存前直接拦截 ../../etc/passwd、..\\..\\Windows\\win.ini、跨盘符路径与空字节注入。',
      r5_t: 'Windows CRLF 行尾与正反斜杠键统一',
      r5_d: 'src\\auth\\jwt.ts 与 src/auth/jwt.ts 归一命中同一缓存项，并逐字节精确保留 \\r\\n 原始行边界。',
      r6_t: '两阶段 MVCC 宿主机并发编辑冲突中止',
      r6_d: '提交前复核宿主机实时 SHA-256，检测到人类并发热修（HOST_MODIFIED_SINCE_SNAPSHOT）立即中止，零字节覆盖。',
      r7_t: "超时后的进程清理",
      r7_d: '超时自动调用 taskkill /T /F (Win32) 或 -PGID SIGKILL (POSIX) 清理进程树，并立即回收临时影子目录。',
      r8_t: '50ms Racy-Git 同毫秒等长覆写防护',
      r8_d: "针对刚发生的写入，额外比对哈希，以识别时间戳和长度均未改变的内容更新。",
      r9_t: "工作副本中的依赖链接",
      r9_d: "用例核对指定命令下工作副本是否跳过依赖链接，以及测试依赖是否保持原样。",
      cfg_kicker: "01  /  本地接入",
      cfg_heading: "接入你的编程助手",
      cfg_lead: "用 Node.js 22 或更高版本构建 CLI，将两处路径替换为本机绝对路径。T3 Code 在「设置 → 工具」中添加项目命令，Codex 使用 MCP 注册命令。新开会话并确认三个工具均已列出。",
      kpi1_sub: "读取文件、列出目录、搜索内容",
      kpi2_sub: "不排队，不递归预测",
      kpi3_sub: "大文件按需读取",
      kpi4_sub: "工具描述和结果仍占用上下文",
      cfg_build: "构建",
      cfg_mode: "宿主决定调用哪些工具。只有交给 Foreshadow 的 read_file、list_dir、grep_search 请求才会进入本地进程。direct 返回紧凑结果，不会接管内置工具，也不能运行命令。追加 --prefetch off 可保留工具并关闭预读。",
      traceTitle: "426 个文件 · 各任务工具等待中位数（毫秒）",
      traceSource: "查看实验方法与原始记录 ↗",
      traceNote: "流式实验对 6 个读取任务分别重复 3 次，短窗口命中 6/18，长窗口命中 12/18。长窗口在请求前额外等待 1.5 秒，这段时间不计入工具等待。短窗口下，NTFS 使用普通复制，快照耗时中位数为 429.51 毫秒。",
      token_title: "历史 serve 回放 · 工具占用了多少上下文？",
      token_method: "查看计量方法 ↗",
      token_input: "仅测量 serve 模式 · 20 个合成文件 · 固定 10 次调用 · o200k_base 紧凑文本计数",
      token_predict: "预取模式",
      token_upstream: "转发次数",
      token_extra: "额外请求",
      token_return: "结果 Token",
      token_defs: "3 个只读工具的定义共 305 个 Token，9 个工具共 700 个。同样的 10 次调用，紧凑文本合计 1,934 个 Token，直接序列化结果为 JSON 共 2,327 个。客户端决定把哪些字段交给模型。",
      download: "下载 MCP v1.4.0 ↗",
      usage_link: "历史流式用量统计方法 ↗",
      token_output: "同一次回放中，完整 MCP 文本为 3,825 个 Token，计时字段会引起波动。此处只统计 content[0].text。",
      token_note: "这组测试使用旧版 serve 在本机回放，未测量 direct 会话、实际账单或账号额度。客户端如何加载工具、选择工具和传递历史记录都会影响总用量。",
      cfg_direct: "本地命令",
      cfg_json: "MCP JSON",
      cfg_codex: "Codex CLI",
      cfg_off: "关闭预读",
      cfg_example: "例如，读到 TypeScript 文件中的相对导入 ./utils 后，可提前读取 utils.ts。当搜索结果完整、共 1 到 16 条且都来自同一个源文件时，也可预读该文件。没有明确候选就等下一次请求。",
      cfg_replay: "direct 本地回放中，开关预读两组各执行 6 次工具调用，返回的紧凑文本逐条一致。预读的 3 个文件共 101 字节，其中 2 个被复用，另 1 个文件的 27 字节未被用到。测试刻意等待预读完成，不能据此推断任务提速或账号额度变化。",
      cfg_guide: "直连配置与验证步骤 ↗",
      cfg_t3: "T3 Code 工具文档 ↗",
      cfg_codex_help: "Codex MCP 文档 ↗",
      nav_measure: "实测对比",
      lab_suffix: "实验室",
      report: "完整报告",
      metric_time: "耗时",
      metric_hits: "命中",
      gap_label: "请求间隔",
      no_gap: "无间隔",
      time_title: "前台工具耗时 · ms",
      hits_title: "文件命中次数 · 4 遍",
      time_method: "取四遍回放的中位数，不计请求间隔和模型耗时。",
      hits_method: "四遍共 392 次后续读取，包含进行中的请求复用。",
      cfg_more: "这些工具会读取什么？",
      topic_overlap: "并行处理",
      topic_lookup: "符号查找",
      topic_projection: "结果投影",
      topic_coalesce: "请求合并",
      topic_merge: "变更预览",
      topic_matrix: "工具切换",
      preset_full: "A · 工作区四步回放",
      preset_coalesce: "B · 复用正在执行的测试",
      preset_conflict: "C · 并发修改冲突",
      op_read: "读取行区间",
      op_grep: "筛选搜索结果",
      op_list: "列出子目录",
      op_verify: "验证变更",
      lab_menu: "导航菜单",
      ready: "就绪",
      step: "步骤",
      trace_done: "回放完成",
      lane_serial: "串行执行",
      lane_wait: "等待读取 148 ms",
      lane_test: "测试 171 ms",
      lane_stream: "流式执行",
      lane_receive: "收到片段",
      lane_continue: "后续步骤",
      lane_read: "预读文件",
      lane_copy: "提前运行测试",
      lane_reason: "模型处理",
      tele_gen: "代次",
      tele_serial: "串行",
      tele_swan: "SWAN 命中",
    }
  };

  /* Workspace Trie Mock Index for Bento Card 2 Live Demo */
  const WORKSPACE_INDEX = [
    { symbol: 'verifySignature', path: 'src/auth/jwt.ts', line: 42, kind: 'EXPORTED_FN' },
    { symbol: 'issueRefreshToken', path: 'src/auth/session.ts', line: 18, kind: 'EXPORTED_FN' },
    { symbol: 'jwt.ts', path: 'src/auth/jwt.ts', line: 1, kind: 'PATH_SUFFIX' },
    { symbol: 'invoice.ts', path: 'src/billing/invoice.ts', line: 1, kind: 'PATH_SUFFIX' },
    { symbol: 'ContainmentCache', path: 'src/containment/lattice-cache.ts', line: 27, kind: 'EXPORTED_CLASS' },
    { symbol: 'ShadowWorkspace', path: 'src/shadow/cow-engine.ts', line: 34, kind: 'EXPORTED_CLASS' },
  ];

  const MARKOV_MATRIX = {
    grep_search: [
      { next: 'read_file', p: 0.64 },
      { next: 'grep_search', p: 0.14 },
      { next: 'write_file', p: 0.11 },
      { next: 'list_dir', p: 0.06 },
      { next: 'verify_cmd', p: 0.05 },
    ],
    list_dir: [
      { next: 'read_file', p: 0.56 },
      { next: 'grep_search', p: 0.24 },
      { next: 'list_dir', p: 0.10 },
      { next: 'write_file', p: 0.05 },
      { next: 'verify_cmd', p: 0.05 },
    ],
    read_file: [
      { next: 'read_file', p: 0.38 },
      { next: 'write_file', p: 0.34 },
      { next: 'grep_search', p: 0.14 },
      { next: 'verify_cmd', p: 0.10 },
      { next: 'list_dir', p: 0.04 },
    ],
    write_file: [
      { next: 'verify_cmd', p: 0.72 },
      { next: 'read_file', p: 0.13 },
      { next: 'write_file', p: 0.09 },
      { next: 'grep_search', p: 0.04 },
      { next: 'list_dir', p: 0.02 },
    ],
    verify_cmd: [
      { next: 'read_file', p: 0.41 },
      { next: 'write_file', p: 0.33 },
      { next: 'verify_cmd', p: 0.14 },
      { next: 'grep_search', p: 0.08 },
      { next: 'list_dir', p: 0.04 },
    ],
  };

  const ALGEBRA_SPECS = {
    read: {
      titleEn: 'Π_read · Byte-Exact CRLF/LF Line-Range Subsumption',
      titleZh: 'Π_read · 逐字节精确 CRLF/LF 行区间包含投影',
      invariant: 'W.path === canon(N.path) ∧ W.gen === Σ.gen ∧ [W.start, W.end] ⊇ [N.start, N.end] ∧ Fresh50ms(W)',
      descEn: 'Splits raw file buffers via /[^\\n]*\\n|[^\\n]+/g so projecting any narrow [startLine, endLine] preserves mixed Windows \\r\\n and POSIX \\n endings, exact UTF-8 byte lengths, and total line counts in a single operation.',
      descZh: '采用 /[^\\n]*\\n|[^\\n]+/g 保留原始行尾切分缓冲，任意窄区间 [startLine, endLine] 切片保持 Windows \\r\\n 与 POSIX \\n 字节一致性。',
      code: `// src/containment/lattice-cache.ts
const lines = wideEntry.rawLines; // partitioned via /[^\\n]*\\n|[^\\n]+/g
const slice = lines.slice(narrow.startLine - 1, narrow.endLine).join('');
assert.strictEqual(Buffer.byteLength(slice), uncachedDiskByteLength);`
    },
    grep: {
      titleEn: 'Π_grep · Untruncated Literal/Substring Superset Filtering',
      titleZh: 'Π_grep · 未截断宽搜索超集无损重过滤',
      invariant: 'W.isTruncated === false ∧ SubDir(N.dir, W.dir) ∧ Substring(W.pattern, N.pattern) ∧ GlobSubset(N.glob, W.glob)',
      descEn: 'When the speculator prefetches an untruncated search for "verify" across src/, any narrower grep for "verifySignature" inside src/auth/*.ts is mathematically guaranteed to be a subset of W.matches.',
      descZh: '当思考期对 src/ 预取未截断的 "verify" 宽匹配集后，智能体正式调用限定 src/auth/*.ts 与 "verifySignature" 的窄搜索时，直接内存重过滤即可无损命中。',
      code: `// Mathematical completeness requires W.isTruncated === false
if (!wide.isTruncated && isSubPath(narrow.dir, wide.dir) && narrow.query.includes(wide.query)) {
  return wide.matches.filter(m => matchGlob(m.file, narrow.glob) && m.text.includes(narrow.query));
}`
    },
    list: {
      titleEn: 'Π_list · Recursive Directory Tree Prefix Rebasing',
      titleZh: 'Π_list · 递归目录树前缀变基与深度裁剪',
      invariant: 'SubDir(N.dir, W.dir) ∧ W.maxDepth ≥ relDepth(W.dir, N.dir) + N.maxDepth',
      descEn: 'A single workspace-wide directory snapshot rebases relative entry paths and clamps depth to answer arbitrary nested list_dir calls within the captured depth.',
      descZh: '一次工作区目录树宽扫描即可通过相对路径变基与深度裁剪，复用已覆盖范围内的子目录和深度查询结果。',
      code: `const relPrefix = toPosixRelative(wide.rootDir, narrow.targetDir);
return wide.entries
  .filter(e => e.relPath.startsWith(relPrefix) && depthDelta(e, relPrefix) <= narrow.maxDepth)
  .map(e => rebaseEntry(e, relPrefix));`
    },
    verify: {
      titleEn: 'Π_verify · Merkle-Pinned CoW Shadow Command Coalescing',
      titleZh: 'Π_verify · Merkle 根哈希锚定的影子测试合并',
      invariant: 'NormCmd(W.cmd) === NormCmd(N.cmd) ∧ W.merkleRoot === Σ.currentMerkleRoot',
      descEn: 'Runs predicted test suites (node --test, npm test, tsc) inside a shadow workspace. If the real tool call arrives mid-run, it coalesces onto the active Promise and saves the elapsed wall-clock time.',
      descZh: '在影子工作区内提前启动 node --test / tsc；若真实调用在运行途中到达，直接挂载复用在途 Promise，消除已跑完的等待耗时。',
      code: `const inflight = registry.findRunningVerify(normCmd, currentMerkleHash);
if (inflight && !inflight.invalidated) {
  metrics.coalescedHits++;
  return await inflight.promise; // Zero duplicate test runner spawn!
}`
    }
  };


  const AGENT_CONFIGS = {
    adaptive: "node /absolute/path/to/foreshadow/dist/cli.js direct --workspace /absolute/path/to/project --prefetch adaptive --task-type auto --stats",
    smart: "node /absolute/path/to/foreshadow/dist/cli.js direct --workspace /absolute/path/to/project --prefetch smart --task-type test --stats",
    build: "git clone --branch v1.4.0 https://github.com/xingchenyd/foreshadow.git\ncd foreshadow\nnpm ci\nnpm run build\nnode dist/cli.js --help",
    direct: "node /absolute/path/to/foreshadow/dist/cli.js direct --workspace /absolute/path/to/project",
    json: "{\n  \"mcpServers\": {\n    \"foreshadow\": {\n      \"command\": \"node\",\n      \"args\": [\n        \"/absolute/path/to/foreshadow/dist/cli.js\",\n        \"direct\",\n        \"--workspace\",\n        \"/absolute/path/to/project\"\n      ]\n    }\n  }\n}",
    codex: "codex mcp add foreshadow -- node /absolute/path/to/foreshadow/dist/cli.js direct --workspace /absolute/path/to/project",
    off: "node /absolute/path/to/foreshadow/dist/cli.js direct --workspace /absolute/path/to/project --prefetch off",
  };


  /* -------------------- Section 2: Live Workspace Trie & Markov Matrix -------------------- */
  function editDistance1(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let diffs = 0;
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        i++;
        j++;
      } else {
        diffs++;
        if (diffs > 1) return false;
        if (a.length > b.length) i++;
        else if (b.length > a.length) j++;
        else { i++; j++; }
      }
    }
    return true;
  }

  function evaluateLiveTrie() {
    const input = document.getElementById('liveTrieInput');
    const out = document.getElementById('liveTrieResult');
    if (!input || !out) return;

    const raw = input.value.trim();
    if (!raw) {
      out.innerHTML = `<span style="color:var(--text-muted);">Type a symbol or filename above...</span><span class="badge badge-cobalt">IDLE</span>`;
      return;
    }

    if (raw.includes('..') || raw.includes('\0') || /^[a-zA-Z]:\\/.test(raw) || raw.startsWith('/etc/')) {
      out.innerHTML = `<span style="color:var(--rose);">PathContainmentError: blocked "${raw.replace(/</g, '&lt;')}"</span><span class="badge badge-rose">CONTAINMENT GUARD</span>`;
      return;
    }

    const clean = raw.split(':')[0].replace(/\\/g, '/');
    const base = clean.split('/').pop()?.toLowerCase() || '';

    const exact = WORKSPACE_INDEX.find((e) => e.symbol.toLowerCase() === clean.toLowerCase() || e.path.toLowerCase().endsWith(clean.toLowerCase()));
    if (exact) {
      out.innerHTML = `<span><code>${exact.path}</code> (line ${exact.line})</span><span class="badge badge-emerald">${exact.kind} · W:read(1..∞)</span>`;
      return;
    }

    const fuzzy = WORKSPACE_INDEX.find((e) => editDistance1(base, e.symbol.toLowerCase()));
    if (fuzzy) {
      out.innerHTML = `<span>Fuzzy Damerau≤1 → <code>${fuzzy.path}</code></span><span class="badge badge-cobalt">FUZZY HIT · 0 ENOENT</span>`;
      return;
    }

    out.innerHTML = `<span style="color:var(--text-secondary);">Unindexed hallucination "${clean.replace(/</g, '&lt;')}" skipped</span><span class="badge badge-amber">0 DISK I/O</span>`;
  }

  function renderMarkovMatrix() {
    const grid = document.getElementById('markovProbGrid');
    if (!grid) return;
    document.querySelectorAll('[data-markov-state]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.markovState === activeMarkovState)));
    const dist = MARKOV_MATRIX[activeMarkovState] || MARKOV_MATRIX.grep_search;
    enter(grid);
    grid.innerHTML = dist.map((item, idx) => `
      <div class="m-prob-cell">
        <div style="display:flex;justify-content:space-between;font-size:0.71rem;">
          <span style="color:${idx === 0 ? 'var(--cobalt)' : 'var(--text-secondary)'};font-weight:${idx === 0 ? 700 : 500};">${item.next}</span>
          <strong>${Math.round(item.p * 100)}%</strong>
        </div>
        <div class="m-prob-bar-track">
          <div class="m-prob-bar-fill" style="width:${Math.round(item.p * 100)}%;background:${idx === 0 ? 'var(--cobalt)' : 'var(--emerald)'};"></div>
        </div>
        <div style="font-size:0.65rem;color:var(--text-muted);">${idx === 0 ? 'Slot #1 Prefetch' : 'Prior α=0.5'}</div>
      </div>
    `).join('');
  }

  /* -------------------- Section 3: Trace Chronometer & 5D Blast-Radius Terminal -------------------- */
  // Scripted examples only. Keep the timeline, labels and event list in one state.
  const traceSamples = {
    full: [
      [1, 148.28, 3.47, '5/5', 'verifySignature · jwt.mjs', '复用缓存中的五个文件片段', 'Reuse five cached ranges'],
      [2, 319.64, 54.05, '6/6', 'node --test', '复用进行中的测试', 'Join the ongoing test run'],
      [2, 504.62, 56.15, '8/8', 'session.mjs', '重新检查调用方', 'Recheck the callers'],
      [2, 504.62, 56.15, '8/8', 'src/auth', '拒绝模拟删除', 'Block the simulated deletion'],
    ],
    coalesce: [
      [2, 45, 1.2, '1/1', 'jwt.mjs', '工作区版本更新', 'Update the workspace generation'],
      [2, 110, 12.6, '1/1', 'node --test', '在副本上提前运行测试', 'Start the test on the copy'],
      [2, 171.36, 50.58, '2/2', 'node --test', '等待同一测试的剩余部分', 'Wait for the remainder of that test'],
    ],
    conflict: [
      [1, 82.4, 0.14, '2/2', 'jwt.mjs · 36–68', '读取指定区间', 'Read the requested lines'],
      [1, 164, 12.9, '3/3', 'jwt.mjs', '模拟工作区并发编辑', 'Simulate a concurrent edit'],
      [2, 240, 14.2, '3/3', 'HOST_MODIFIED_SINCE_SNAPSHOT', '检测到原文件变更，停止写回', 'Stop because the source file changed'],
    ],
  };
  let shownFrames = 0;
  function renderTrace() {
    const dict = I18N[currentLang];
    const frames = traceSamples[byId('simPresetSelect').value];
    const frame = frames[shownFrames - 1];
    const [gen, serial, fs, hits] = frame || [1, 0, 0, '0 / 0'];
    byId('simGenVal').textContent = gen;
    byId('simHitVal').textContent = hits;
    byId('simSerialVal').textContent = byId('ganttSerialSummary').textContent = serial.toFixed(2) + ' ms';
    byId('simFsVal').textContent = byId('ganttFsSummary').textContent = fs.toFixed(2) + ' ms';
    byId('simGainBadge').textContent = serial ? '−' + ((1 - fs / serial) * 100).toFixed(1) + '%' : '—';
    byId('simFormatPill').textContent = !frame ? dict.ready :
      shownFrames === frames.length ? dict.trace_done : dict.step + ' ' + shownFrames + '/' + frames.length;
    document.querySelectorAll('.gantt-rail i').forEach((bar, index) => {
      bar.style.width = 100 * (index === 0 ? serial : fs) / frames.at(-1)[1] + '%';
    });
    const box = byId('simStreamBox');
    const log = byId('simEventLog');
    log.replaceChildren();
    box.textContent = frame ? '' : dict.sim_placeholder;
    frames.slice(0, shownFrames).forEach((step, index) => {
      const source = document.createElement('div');
      source.textContent = '0' + (index + 1) + '   ' + step[4];
      box.append(source);
      const row = document.createElement('div');
      row.className = 'stack-row';
      row.textContent = step[currentLang === 'zh' ? 5 : 6];
      const value = document.createElement('span');
      value.className = 'mono';
      value.textContent = step[2].toFixed(2) + ' ms';
      row.append(value);
      log.append(row);
    });
    enter(log.lastElementChild);
    enter(box.lastElementChild);
  }
  function resetTrace() {
    clearInterval(traceTimer);
    traceTimer = null;
    shownFrames = 0;
    activeBlastTab = 'destructive';
    byId('occConflictCheckbox').checked = false;
    renderBlastTerminal();
    renderTrace();
  }
  function playTraceSimulation() {
    resetTrace();
    const preset = byId('simPresetSelect').value;
    const total = traceSamples[preset].length;
    activeBlastTab = preset === 'full' ? 'destructive' : 'migration';
    byId('occConflictCheckbox').checked = preset === 'conflict';
    renderBlastTerminal();
    function step() {
      shownFrames = reduced.matches ? total : shownFrames + 1;
      renderTrace();
      if (shownFrames === total) {
        clearInterval(traceTimer);
        traceTimer = null;
      }
    }
    step();
    if (shownFrames < total) traceTimer = setInterval(step, 930);
  }

  function renderBlastTerminal() {
    const metaBox = document.getElementById('blastMetaBox');
    const diffPre = document.getElementById('blastDiffPre');
    const commitBtn = document.getElementById('commitShadowBtn');
    const toast = document.getElementById('blastToast');
    if (!metaBox || !diffPre) return;
    if (toast) {
      toast.className = 'receipt-toast';
      toast.textContent = '';
    }

    document.querySelectorAll('[data-blast-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.blastTab === activeBlastTab);
      b.setAttribute('aria-pressed', String(b.dataset.blastTab === activeBlastTab));
    });

    if (activeBlastTab === 'destructive') {
      metaBox.innerHTML = `
        <div class="kv-row"><span style="color:var(--text-muted);">Risk Classification</span><span class="badge badge-rose">DESTRUCTIVE_HIGH_RISK</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Command Intercepted</span><code>rm -rf src/auth</code></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Dependency Junctions</span><span style="color:var(--emerald);">Dependency links omitted</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Env Secrets Scrubbed</span><span>6 keys (OPENAI_API_KEY, AWS_*, DB_URL)</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Merkle Delta</span><span style="color:var(--rose);">0 added · 0 modified · 4 deleted (-318 lines)</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Shadow Verification</span><span class="badge badge-rose">FAILED (4 auth tests broken)</span></div>
      `;
      diffPre.innerHTML = `<span class="d-hunk">--- a/src/auth/jwt.mjs (SHA-256: fd1a4f447677...)</span>
<span class="d-hunk">+++ /dev/null (DELETED IN SHADOW — HOST UNTOUCHED)</span>
<span class="d-del">- export function verifySignature(token, secret, skewMs = 5000) {</span>
<span class="d-del">-   const decoded = parseJwtPayload(token);</span>
<span class="d-del">-   if (Date.now() > decoded.exp * 1000 + skewMs) throw new TokenExpiredError();</span>
<span class="d-del">-   return timingSafeHmacVerify(token, secret);</span>
<span class="d-del">- }</span>`;
      if (commitBtn) commitBtn.disabled = true;
    } else {
      metaBox.innerHTML = `
        <div class="kv-row"><span style="color:var(--text-muted);">Risk Classification</span><span class="badge badge-cobalt">MUTATING_WRITE</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Shadow Snapshot Time</span><span style="color:var(--emerald);">12.55 ms (demo)</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Env Secrets Scrubbed</span><span>6 keys stripped from child env</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Merkle Delta</span><span style="color:var(--emerald);">0 added · 1 modified (+3 / -1 lines) · 0 deleted</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Shadow Verification</span><span class="badge badge-emerald">PASSED (node --test · 14/14 green)</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Two-Phase OCC Status</span><span>Ready for SHA-256 host pre-commit check</span></div>
      `;
      diffPre.innerHTML = `<span class="d-hunk">--- a/src/auth/jwt.mjs (Base SHA-256: 8b91e3a0...)</span>
<span class="d-hunk">+++ b/src/auth/jwt.mjs (Shadow SHA-256: 4c72d91f...)</span>
<span class="d-del">-   if (Date.now() > decoded.exp * 1000) {</span>
<span class="d-add">+   const toleranceMs = Math.max(0, options.clockSkewMs ?? 5000);</span>
<span class="d-add">+   if (Date.now() > decoded.exp * 1000 + toleranceMs) {</span>
      throw new Error('JWT_EXPIRED');
    }`;
      if (commitBtn) commitBtn.disabled = false;
    }
  }

  /* -------------------- Section 4: DeepSeek Technical-Report Interactive SVG Charts -------------------- */
  function renderBenchmarkBarChart() {
    const mount = document.getElementById('barChartMount');
    const tipEl = document.getElementById('barChartTooltip');
    if (!mount) return;
    if (tipEl) tipEl.textContent = "504.62 ms → 56.15 ms";

    const data = [
      { labelEn: 'Turn 1 (5 Ops)', labelZh: '第 1 轮 (5 工具)', serial: 148.28, fs: 3.47, mode: '5/5 SWAN Projections (-97.7%)' },
      { labelEn: 'Turn 2 (Patch+Test)', labelZh: '第 2 轮 (修复+单测)', serial: 171.36, fs: 50.58, mode: 'In-Flight Promise Coalesced (-70.5%)' },
      { labelEn: 'Turn 3 (Re-Verify)', labelZh: '第 3 轮 (跨模块复验)', serial: 184.98, fs: 2.10, mode: 'Manifest-Pinned SWAN Hit (-98.9%)' },
      { labelEn: 'Total Blocking', labelZh: '全场总阻塞等待', serial: 504.62, fs: 56.15, mode: 'tool wait −88.87%' },
    ];

    const W = Math.max(258, Math.min(620, mount.clientWidth));
    const narrow = W < 490;
    const H = 295;
    const padL = 54;
    const padR = 20;
    const padT = 28;
    const padB = 48;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const maxY = 540;

    let grid = '';
    [0, 135, 270, 405, 540].forEach((v) => {
      const y = padT + plotH - (v / maxY) * plotH;
      grid += `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--chart-grid)" stroke-width="1"/>
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="var(--chart-axis)" font-size="10" font-family="JetBrains Mono, monospace">${v}ms</text>
      `;
    });

    const gw = plotW / data.length;
    let bars = '';
    data.forEach((d, idx) => {
      const gx = padL + idx * gw;
      const bw = Math.min(28, (gw - 12) / 2);
      const x1 = gx + gw / 2 - bw - 3;
      const x2 = gx + gw / 2 + 3;
      const h1 = Math.max(3, (d.serial / maxY) * plotH);
      const h2 = Math.max(3, (d.fs / maxY) * plotH);
      const y1 = padT + plotH - h1;
      const y2 = padT + plotH - h2;
      const speedup = (d.serial / d.fs).toFixed(2) + '×';
      const lbl = currentLang === 'zh' ? d.labelZh : d.labelEn;
      const tick = narrow ? (idx === 3 ? (currentLang === 'zh' ? '合计' : 'Total') : 'T' + (idx + 1)) : lbl;
      const summary = `${lbl}: ${d.serial}ms → ${d.fs}ms (${speedup} · ${d.mode})`;

      bars += `
        <rect class="fs-bar-hover" x="${x1}" y="${y1}" width="${bw}" height="${h1}" rx="4" fill="var(--chart-serial)" data-msg="${encodeURIComponent(summary)}" style="cursor:pointer;"/>
        <text x="${x1 + bw / 2}" y="${y1 - 5}" text-anchor="middle" fill="var(--text-muted)" font-size="9.2" font-family="JetBrains Mono, monospace">${narrow ? "" : d.serial.toFixed(0)}</text>
        <rect class="fs-bar-hover" x="${x2}" y="${y2}" width="${bw}" height="${h2}" rx="4" fill="var(--chart-blue)" data-msg="${encodeURIComponent(summary)}" style="cursor:pointer;"/>
        <text x="${x2 + bw / 2}" y="${y2 - 5}" text-anchor="middle" fill="var(--chart-blue)" font-weight="700" font-size="9.5" font-family="JetBrains Mono, monospace">${narrow ? "" : d.fs.toFixed(2)}</text>
        <text x="${gx + gw / 2}" y="${padT + plotH + 20}" text-anchor="middle" fill="var(--text-primary)" font-size="10.5" font-weight="600">${tick}</text>
        <text x="${gx + gw / 2}" y="${padT + plotH + 34}" text-anchor="middle" fill="var(--emerald)" font-size="9.5" font-family="JetBrains Mono, monospace">${speedup}</text>
      `;
    });

    mount.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Per-Turn Blocking Latency Chart">
      <rect x="${padL}" y="7" width="10" height="10" rx="2" fill="var(--chart-serial)"/>
      <text x="${padL + 15}" y="16" fill="var(--text-secondary)" font-size="10.5">${currentLang === 'zh' ? '串行 (ms)' : 'Serial (ms)'}</text>
      <rect x="${padL + 80}" y="7" width="10" height="10" rx="2" fill="var(--chart-blue)"/>
      <text x="${padL + 94}" y="16" fill="var(--text-secondary)" font-size="10.5">foreshadow (ms)</text>
      ${grid}
      ${bars}
    </svg>`;

    mount.querySelectorAll('.fs-bar-hover').forEach((el) => {
      const message = decodeURIComponent(el.getAttribute('data-msg') || '');
      el.setAttribute('tabindex', '0');
      el.setAttribute('aria-label', message);
      const show = () => { if (tipEl) { tipEl.textContent = message; enter(tipEl); } };
      el.addEventListener('mouseenter', show);
      el.addEventListener('click', show);
      el.addEventListener('focus', show);
    });
  }

  function renderLatencyRadar() {
    const mount = document.getElementById('radarChartMount');
    const legend = document.getElementById('radarLegendBar');
    if (!mount || !legend) return;

    // Median tool wait (ms), docs/REAL_WORLD_EVAL.md. Columns follow the
    // six paired traces. The radar and the accessible table share these values.
    const zh = currentLang === 'zh';
    const axes = zh ? ['读 runtime.ts', '读 student-share.ts', '搜索 db', '列出 docs', '改读 README', '截断后再查']
                    : ['runtime.ts', 'student-share.ts', 'Search db', 'List docs', 'README', 'After truncation'];
    const series = [
      { key: 'shortSerial', name: zh ? '短窗 · 串行' : 'Short · serial', color: '#94A3B8', vals: [1.83, 1.77, 3.33, 1.79, 1.95, 3.21] },
      { key: 'shortPrefetch', name: zh ? '短窗 · 预取' : 'Short · prefetch', color: 'var(--chart-blue)', vals: [0.88, 0.88, 3.50, 1.48, 1.38, 4.37] },
      { key: 'longSerial', name: zh ? '长窗 · 串行' : 'Long · serial', color: '#F59E0B', vals: [2.39, 2.52, 2.93, 1.44, 1.80, 2.93] },
      { key: 'longPrefetch', name: zh ? '长窗 · 预取' : 'Long · prefetch', color: 'var(--emerald)', vals: [1.55, 1.66, 1.26, 1.25, 1.56, 3.48] },
    ];
    const headers = document.getElementById('latencyHeaders');
    const rows = document.getElementById('latencyRows');
    headers.innerHTML = `<tr><th scope="col">${zh ? '读取任务' : 'Read task'}</th>${series.map(s => `<th scope="col">${s.name}</th>`).join('')}</tr>`;
    rows.innerHTML = axes.map((label, i) => `
      <tr><th scope="row">${label}</th>${series.map((s, k) => {
        const slower = k % 2 === 1 && s.vals[i] > series[k - 1].vals[i];
        return `<td>${s.vals[i].toFixed(2)}${slower ? '<span class="badge badge-rose"> + ' + (s.vals[i] - series[k - 1].vals[i]).toFixed(2) + ' ms</span>' : ''}</td>`;
      }).join('')}</tr>`).join('');

    const W = Math.max(258, Math.min(450, mount.clientWidth));
    const H = 285;
    const cx = W / 2;
    const cy = H / 2 + 5;
    const R = Math.min(95, W * 0.24);

    let grid = '';
    [0.2, 0.4, 0.6, 0.8, 1.0].forEach((lv) => {
      const pts = axes.map((_, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / axes.length;
        return `${(cx + Math.cos(a) * R * lv).toFixed(1)},${(cy + Math.sin(a) * R * lv).toFixed(1)}`;
      }).join(' ');
      grid += `<polygon points="${pts}" fill="none" stroke="var(--chart-grid)" stroke-width="1"/>`;
    });

    axes.forEach((lbl, i) => {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / axes.length;
      const x2 = cx + Math.cos(a) * R;
      const y2 = cy + Math.sin(a) * R;
      const lx = cx + Math.cos(a) * (R + (W < 415 ? 8 : 22));
      const axisText = W < 415 ? ['runtime', 'student', 'db', 'docs', 'README', zh ? '截断' : 'Truncated'][i] : lbl;
      const ly = cy + Math.sin(a) * (R + 16);
      const anchor = Math.abs(Math.cos(a)) < 0.2 ? 'middle' : (Math.cos(a) > 0 ? 'start' : 'end');
      grid += `
        <line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1"/>
        <text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" fill="var(--text-secondary)" font-size="11" font-weight="600">${axisText}</text>
      `;
    });

    let polys = '';
    series.forEach((s) => {
      if (!activeRadarSeries.has(s.key)) return;
      const pts = s.vals.map((v, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / axes.length;
        const r = (v / 5) * R;
        return `${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`;
      }).join(' ');
      const primary = s.key.endsWith('Prefetch');
      polys += `<polygon points="${pts}" fill="${s.color}" fill-opacity="${primary ? 0.22 : 0.08}" stroke="${s.color}" stroke-width="${primary ? 2.5 : 1.5}"/>`;
    });

    mount.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${I18N[currentLang].c2_title}">${grid}${polys}</svg>`;

    legend.innerHTML = series.map((s) => `
      <button type="button" class="radar-toggle ${activeRadarSeries.has(s.key) ? '' : 'off'}" aria-pressed="${activeRadarSeries.has(s.key)}" data-rkey="${s.key}">
        <span class="swatch" style="background:${s.color};"></span>
        <span>${s.name}</span>
      </button>
    `).join('');

    legend.querySelectorAll('[data-rkey]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.getAttribute('data-rkey');
        if (activeRadarSeries.has(k)) activeRadarSeries.delete(k);
        else activeRadarSeries.add(k);
        renderLatencyRadar();
        enter(mount);
        legend.querySelector(`[data-rkey="${k}"]`)?.focus({preventScroll: true});
      });
    });
  }

  function renderScalingCurve() {
    const mount = document.getElementById('scalingChartMount');
    const badge = document.getElementById('scalingSummaryBadge');
    const thinkSlider = document.getElementById('sliderThinkSec');
    const benefitSlider = document.getElementById('sliderBenefit');
    const valThink = document.getElementById('valThinkSec');
    const valBenefit = document.getElementById('valBenefit');
    if (!mount) return;

    const thinkSec = Number(thinkSlider?.value || 3.5);
    const hitShare = Number(benefitSlider?.value || 80);
    if (valThink) valThink.textContent = thinkSec.toFixed(1) + ' s';
    if (valBenefit) valBenefit.textContent = hitShare + '%';

    // Hypothetical task time. Only successful overlap changes tool wait.
    const perTurnSerialMs = thinkSec * 1000 + 504.62;
    const perTurnFsMs = perTurnSerialMs - (504.62 - 56.15) * hitShare / 100;
    const turns = Array.from({ length: 25 }, (_, i) => i + 1);
    const serialCum = turns.map((t) => (t * perTurnSerialMs) / 1000);
    const fsCum = turns.map((t) => (t * perTurnFsMs) / 1000);
    const saved25 = serialCum[24] - fsCum[24];
    const pctSaved = ((saved25 / serialCum[24]) * 100).toFixed(1);

    if (badge) {
      badge.textContent = currentLang === 'zh'
        ? `预计 25 轮共节省 ${saved25.toFixed(2)}s  · ${pctSaved}%`
        : `25 turns · estimated savings ${saved25.toFixed(2)}s  · ${pctSaved}%`;
    }

    const W = Math.max(258, Math.min(1080, mount.clientWidth));
    const narrow = W < 640;
    const H = 260;
    const padL = 56;
    const padR = 26;
    const padT = narrow ? 48 : 26;
    const padB = 42;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const maxY = Math.max(2, Math.ceil(serialCum[24] * 1.1));

    let grid = '';
    for (let k = 0; k <= 4; k++) {
      const val = (maxY * k) / 4;
      const y = padT + plotH - (val / maxY) * plotH;
      grid += `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--chart-grid)" stroke-width="1"/>
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="var(--chart-axis)" font-size="10" font-family="JetBrains Mono, monospace">${val.toFixed(1)}s</text>
      `;
    }

    const toXY = (arr) => arr.map((v, idx) => ({
      x: padL + (idx / 24) * plotW,
      y: padT + plotH - (v / maxY) * plotH,
      v
    }));

    const pSer = toXY(serialCum);
    const pFs = toXY(fsCum);
    const dPath = (pts) => pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const savedArea = `${dPath(pSer)} ${pFs.slice().reverse().map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')} Z`;

    let xTicks = '';
    (narrow ? [1, 7, 13, 19, 25] : [1, 5, 10, 15, 20, 25]).forEach((t) => {
      const x = padL + ((t - 1) / 24) * plotW;
      xTicks += `<text x="${x.toFixed(1)}" y="${padT + plotH + 22}" text-anchor="middle" fill="var(--text-secondary)" font-size="10" font-family="JetBrains Mono, monospace">${narrow ? "T" : "Turn "}${t}</text>`;
    });

    mount.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="25-Turn Cumulative Latency Scaling">
      <defs>
        <linearGradient id="fsSavedGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--chart-blue)" stop-opacity="0.24"/>
          <stop offset="100%" stop-color="var(--emerald)" stop-opacity="0.05"/>
        </linearGradient>
      </defs>
      <circle cx="${padL}" cy="12" r="4.5" fill="var(--chart-serial)"/><text x="${padL + 10}" y="16" fill="var(--text-secondary)" font-size="10.5">${currentLang === "zh" ? "串行" : "Serial"} (${serialCum[24].toFixed(2)}s)</text>
      <circle cx="${padL + (narrow ? 0 : 210)}" cy="${narrow ? 32 : 12}" r="4.5" fill="var(--chart-blue)"/><text x="${padL + (narrow ? 10 : 220)}" y="${narrow ? 36 : 16}" fill="var(--text-secondary)" font-size="10.5">foreshadow (${fsCum[24].toFixed(2)}s)</text>
      ${grid}
      <path d="${savedArea}" fill="url(#fsSavedGrad)"/>
      <path d="${dPath(pSer)}" fill="none" stroke="var(--chart-serial)" stroke-width="2.2" stroke-dasharray="6 4"/>
      <path d="${dPath(pFs)}" fill="none" stroke="var(--chart-blue)" stroke-width="2.8"/>
      ${xTicks}
    </svg>`;
  }

  /* -------------------- Section 5 & 6: Algebra Inspector & Agent Configs -------------------- */
  function renderAlgebraInspector() {
    const box = document.getElementById('algebraDetailBox');
    if (!box) return;
    enter(box);
    document.querySelectorAll('[data-alg-op]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.algOp === activeAlgebraOp)));
    const spec = ALGEBRA_SPECS[activeAlgebraOp] || ALGEBRA_SPECS.read;
    box.innerHTML = `
      <div>
        <div class="badge badge-cobalt" style="margin-bottom:8px;">FORMAL CONTAINMENT PREDICATE</div>
        <h3 style="margin:4px 0 10px;font-size:1.08rem;">${currentLang === 'zh' ? spec.titleZh : spec.titleEn}</h3>
        <div class="mini-visual mono" style="font-size:0.74rem;color:var(--cobalt-bright);margin-bottom:10px;">${spec.invariant}</div>
        <p style="margin:0;color:var(--text-secondary);font-size:0.88rem;line-height:1.65;">${currentLang === 'zh' ? spec.descZh : spec.descEn}</p>
      </div>
      <div class="mini-visual">
        <pre class="mono" style="margin:0;font-size:0.76rem;line-height:1.58;overflow-x:auto;color:var(--text-primary);">${spec.code.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>
      </div>
    `;
  }

  function renderConfigHub() {
    const block = document.getElementById('cfgCodeBlock');
    if (block) {
      block.textContent = AGENT_CONFIGS[activeCfgKey] || AGENT_CONFIGS.direct;
      enter(block.parentElement);
      byId('copyCfgBtn').textContent = I18N[currentLang].btn_copy;
    }
  }

  const byId = id => document.getElementById(id);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function enter(element) {
    if (!element || reduced.matches) return;
    element.getAnimations().filter(a => a.id === 'lab-entrance').forEach(a => a.cancel());
    element.animate([{ opacity: .38, transform: 'translateY(6px)' }, { opacity: 1, transform: 'translateY(0)' }],
      { id: 'lab-entrance', duration: 320, easing: 'cubic-bezier(.18,.74,.24,1)' });
  }
  function save(key, value) {
    try { localStorage.setItem('foreshadow.' + key, value); } catch { /* Optional preferences. */ }
  }
  function selected(buttons, active) {
    document.querySelectorAll(buttons).forEach((button, index) => {
      button.setAttribute('aria-pressed', String(index === active));
    });
  }

  // docs/REPOSITORIES.md · wall time per pass and total hits over four passes.
  const observed = {
    gap10: { time: [197.446, 189.472, 184.500, 192.836], hits: [0, 92, 136, 108] },
    burst: { time: [147.285, 167.215, 199.536, 199.239], hits: [0, 8, 12, 12] },
  };
  let gap = 'gap10', metric = 'time', mode = 2;
  function renderComparison() {
    const dict = I18N[currentLang];
    const data = observed[gap];
    const time = metric === 'time';
    const ceiling = time ? 240 : 160;
    const columns = Array.from(document.querySelectorAll('[data-mode]'));
    byId('metricTitle').textContent = time ? dict.time_title : dict.hits_title;
    document.querySelectorAll('.graph-grid i').forEach((line, i) => {
      line.textContent = String(ceiling - ceiling / 4 * i);
    });
    columns.forEach((column, i) => {
      const value = data[metric][i];
      column.style.setProperty('--height', (100 * value / ceiling) + '%');
      column.querySelector('.reading').textContent = time ? value.toFixed(2) : String(value);
      column.classList.toggle('empty', value === 0);
      column.setAttribute('aria-label', column.querySelector('.mode').textContent + ' · ' +
        (time ? value.toFixed(3) + ' ms' : value + ' / 392'));
    });
    selected('[data-mode]', mode);
    selected('[data-gap]', gap === 'burst' ? 0 : 1);
    selected('[data-metric]', time ? 0 : 1);
    const delta = data.time[mode] - data.time[0];
    const name = columns[mode].querySelector('.mode').textContent;
    const note = byId('comparisonNote');
    const description = currentLang === 'zh'
      ? (mode === 0 ? 'Off · 关闭预读，作为对照' : name + ' · 比关闭预读' + (delta > 0 ? '多等 ' : '少等 ') + Math.abs(delta).toFixed(3) + ' ms')
      : (mode === 0 ? 'Off · Baseline without read-ahead' : name + ' · ' + Math.abs(delta).toFixed(3) + ' ms ' + (delta > 0 ? 'slower' : 'faster') + ' than Off');
    const hits = currentLang === 'zh' ? name + ' · 命中 ' + data.hits[mode] + ' / 392 次' : name + ' · ' + data.hits[mode] + ' hits in 392 reads';
    note.replaceChildren();
    const detail = document.createElement('strong');
    detail.textContent = time ? description : hits;
    note.append(detail, document.createTextNode(time ? dict.time_method : dict.hits_method));
    enter(note);
  }

  function initComparison() {
    document.querySelectorAll('[data-mode],[data-gap],[data-metric]').forEach(button => {
      button.addEventListener('click', () => {
        if (button.dataset.mode) mode = Number(button.dataset.mode);
        if (button.dataset.gap) gap = button.dataset.gap;
        if (button.dataset.metric) metric = button.dataset.metric;
        renderComparison();
      });
    });
    const panes = document.querySelectorAll('.bento-card');
    function study(index) {
      selected('[data-study]', index);
      panes.forEach((p, i) => { p.hidden = index !== i; });
      enter(panes[index]);
    }
    document.querySelectorAll('[data-study]').forEach(btn => {
      btn.addEventListener('click', () => study(Number(btn.dataset.study)));
    });
    study(0);
    const menuButton = byId('menuLab');
    const open = state => {
      menuButton.setAttribute('aria-expanded', String(state));
      byId('labNav').classList.toggle('open', state);
    };
    menuButton.addEventListener('click', () => open(menuButton.getAttribute('aria-expanded') !== 'true'));
    document.addEventListener('click', event => { if (!event.target.closest('#menuLab')) open(false); });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && byId('labNav').classList.contains('open')) {
        open(false);
        menuButton.focus();
      }
    });
    const nav = [...document.querySelectorAll('#labNav a')];
    const anchors = nav.map(a => document.querySelector(a.hash));
    function scrollSpy() {
      const current = anchors.findLastIndex(section => section.getBoundingClientRect().top <= 135);
      nav.forEach((link, index) => {
        if (index === current) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    }
    window.addEventListener('scroll', scrollSpy, { passive: true });
    scrollSpy();
  }

  /* -------------------- Theme & Language Switching -------------------- */
  function applyTheme(theme) {
    currentTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    byId('themeToggleBtn').ariaLabel = currentLang === 'zh'
      ? (theme === 'dark' ? '切换浅色' : '切换深色')
      : (theme === 'dark' ? 'Use light theme' : 'Use dark theme');
    renderBenchmarkBarChart();
    renderLatencyRadar();
    renderScalingCurve();
  }

  function applyLanguage(lang) {
    currentLang = lang;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    const dict = I18N[lang] || I18N.en;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (k && k in dict) el.textContent = dict[k];
    });
    byId('langToggleBtn').textContent = lang === 'zh' ? 'EN' : '中';
    byId('langToggleBtn').ariaLabel = lang === 'zh' ? 'English' : '中文';
    byId('menuLab').ariaLabel = byId('labNav').ariaLabel = dict.lab_menu;
    byId('simPresetSelect').ariaLabel = lang === 'zh' ? '预设场景' : 'Trace preset';
    byId('liveTrieInput').ariaLabel = lang === 'zh' ? '查找文件或符号' : 'Find a file or symbol';
    byId('liveTrieInput').placeholder = lang === 'zh' ? '试试 jwt.ts 或 verifySignature' : 'Try jwt.ts or verifySignature';
    document.querySelectorAll('a[href^="./"]').forEach(link => {
      if (link.classList.contains('brand') || link.dataset.i18n === 'back') link.href = lang === 'en' ? './?lang=en' : './';
    });
    applyTheme(currentTheme);
    renderComparison();
    renderTrace();
    evaluateLiveTrie();
    renderMarkovMatrix();
    renderBlastTerminal();
    renderAlgebraInspector();
  }

  /* -------------------- Initialization -------------------- */
  document.addEventListener('DOMContentLoaded', () => {

    let chartFrame;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(chartFrame);
      chartFrame = requestAnimationFrame(() => {
        renderBenchmarkBarChart();
        renderLatencyRadar();
        renderScalingCurve();
      });
    });

    document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
      applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
      save('theme', currentTheme);
    });

    document.getElementById('langToggleBtn')?.addEventListener('click', () => {
      applyLanguage(currentLang === 'zh' ? 'en' : 'zh');
      save('lang', document.documentElement.lang);
      const url = new URL(location.href);
      url.searchParams.set('lang', currentLang);
      try { history.replaceState(null, '', url); } catch { /* File previews may be read-only. */ }
    });

    document.querySelectorAll('[data-copy-id]').forEach((btn) => {
      let reset;
      btn.addEventListener('click', async () => {
        const target = document.getElementById(btn.dataset.copyId);
        if (!target) return;
        clearTimeout(reset);
        try {
          await navigator.clipboard.writeText(target.textContent.trim());
          btn.textContent = currentLang === 'zh' ? '已复制 ✓' : 'Copied ✓';
        } catch {
          const selection = window.getSelection();
          selection?.selectAllChildren(target);
          btn.textContent = currentLang === 'zh' ? '手动复制' : 'Copy manually';
        }
        reset = setTimeout(() => { btn.textContent = I18N[currentLang].btn_copy; }, 1400);
      });
    });

    document.getElementById('liveTrieInput')?.addEventListener('input', evaluateLiveTrie);
    document.querySelectorAll('[data-trie-sample]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const inp = document.getElementById('liveTrieInput');
        if (inp) {
          inp.value = chip.getAttribute('data-trie-sample') || '';
          evaluateLiveTrie();
        }
      });
    });

    document.querySelectorAll('[data-markov-state]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeMarkovState = btn.getAttribute('data-markov-state') || 'grep_search';
        document.querySelectorAll('[data-markov-state]').forEach((b) => b.classList.toggle('active', b === btn));
        renderMarkovMatrix();
      });
    });

    document.getElementById('playTraceBtn')?.addEventListener('click', playTraceSimulation);
    byId('resetTraceBtn').addEventListener('click', resetTrace);
    byId('simPresetSelect').addEventListener('change', resetTrace);

    document.querySelectorAll('[data-blast-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeBlastTab = btn.getAttribute('data-blast-tab') || 'destructive';
        renderBlastTerminal();
        enter(byId('blastDiffPre'));
      });
    });

    document.getElementById('commitShadowBtn')?.addEventListener('click', () => {
      const toast = document.getElementById('blastToast');
      const occConflict = document.getElementById('occConflictCheckbox')?.checked;
      if (!toast) return;
      toast.className = 'receipt-toast show';
      if (occConflict) {
        toast.style.background = 'var(--rose-soft)';
        toast.style.border = '1px solid var(--rose-border)';
        toast.style.color = 'var(--rose)';
        toast.textContent = currentLang === 'zh'
          ? '模拟冲突 · jwt.mjs 已被修改，取消写回。'
          : 'Simulated conflict · jwt.mjs changed, so the write was cancelled.';
      } else {
        toast.style.background = 'var(--emerald-soft)';
        toast.style.border = '1px solid var(--emerald-border)';
        toast.style.color = 'var(--emerald)';
        toast.textContent = currentLang === 'zh'
          ? '模拟成功 · 哈希校验通过，副本变更已应用到示例工作区。'
          : 'Simulation complete · The hashes matched and the sample workspace was updated.';
      }
    });

    document.getElementById('rollbackShadowBtn')?.addEventListener('click', () => {
      const toast = document.getElementById('blastToast');
      if (!toast) return;
      toast.className = 'receipt-toast show';
      toast.style.background = 'var(--cobalt-soft)';
      toast.style.border = '1px solid var(--cobalt-border)';
      toast.style.color = 'var(--cobalt-bright)';
      toast.textContent = currentLang === 'zh'
        ? '已丢弃示例副本，原工作区未变更。'
        : 'Sample copy discarded. The original workspace is unchanged.';
    });

    document.getElementById('sliderThinkSec')?.addEventListener('input', renderScalingCurve);
    document.getElementById('sliderBenefit')?.addEventListener('input', renderScalingCurve);

    document.querySelectorAll('[data-alg-op]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeAlgebraOp = btn.getAttribute('data-alg-op') || 'read';
        document.querySelectorAll('[data-alg-op]').forEach((b) => b.classList.toggle('active', b === btn));
        renderAlgebraInspector();
      });
    });

    document.querySelectorAll('[data-cfg-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeCfgKey = btn.getAttribute('data-cfg-key') || 'direct';
        document.querySelectorAll('[data-cfg-key]').forEach((b) => {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-pressed', String(b === btn));
        });
        renderConfigHub();
      });
    });

    renderConfigHub();
    initComparison();
    let lang = new URLSearchParams(location.search).get('lang');
    try { lang ||= localStorage.getItem('foreshadow.lang'); } catch { /* Optional preference. */ }
    applyLanguage(lang === 'en' ? 'en' : 'zh');
  });
})();
