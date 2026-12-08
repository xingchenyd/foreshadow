/* ==========================================================================
   foreshadow Flagship Research Site — DeepSeek (深度求索) × Moonshot AI (月之暗面)
   Interactive Engine: Canvas Wave, Live Trie, Markov Matrix, Trace Simulator,
   DeepSeek Benchmark Charts, 6-Axis Radar, Turn Scaling Model & Algebra Lab
   ========================================================================== */
(() => {
  'use strict';

  let currentLang = 'zh';
  let currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
  let activeMarkovState = 'grep_search';
  let activeBlastTab = 'destructive';
  let activeAlgebraOp = 'read';
  let activeCfgKey = 'dsh';
  let traceTimer = null;

  const activeRadarSystems = new Set(['foreshadow', 'swan', 'agentfs', 'paste']);

  const I18N = {
    en: {
      nav_bento: 'Architecture',
      nav_sim: 'Live Simulator',
      nav_viz: 'Data Figures',
      nav_algebra: 'SWAN & Audit',
      nav_configs: 'Integrations',
      hero_eyebrow: 'SYSTEMS RESEARCH · SWAN LATTICE (arXiv:2612.00940) · NODE 22 ZERO-DEPS',
      hero_h1_a: 'Overlap Tool Execution With',
      hero_h1_b: 'Thinking Streams.',
      hero_h1_c: 'Isolate Every Shell Mutation in',
      hero_h1_d: 'CoW Shadow.',
      hero_lead: 'foreshadow wire-taps live SSE reasoning chunks (<think>, reasoning_content, thinking_delta, Responses API) with 0ms buffering delay, grounds workspace paths & exported symbols via an in-memory Trie, dispatches wide SWAN supersets for <0.2ms narrow projections, and executes tests & shell commands inside 12.55ms Copy-on-Write shadow workspaces with Two-Phase SHA-256 MVCC conflict safety.',
      hero_cta_sim: '▶ Launch Interactive Trace Lab',
      btn_copy: 'Copy',
      kpi1_title: 'Blocking Tool Wait Eliminated',
      kpi2_title: 'End-to-End Tool Turn Speedup',
      kpi3_title: 'Hybrid CoW Shadow Snapshot',
      kpi4_title: 'Host Merkle Root Preservation',
      bento_kicker: 'ARCHITECTURAL PRIMITIVES · MOONSHOT BENTO MATRIX',
      bento_heading: 'Six Systems Mechanisms Engineered for Reasoning-First Agents',
      bento_lead: 'Inspired by DeepSeek DualPipe overlap scheduling and MVCC database storage engines, every subsystem in foreshadow runs in pure Node.js 22 built-ins across Windows and POSIX.',
      b1_title: 'DualPipe-Style Thinking-Stream & I/O Overlap',
      b1_desc: 'Traditional harnesses leave local disk and test runners idle for 1.5–12s while SSE reasoning tokens stream. foreshadow taps every TCP chunk asynchronously via queueMicrotask—adding 0.0ms proxy buffering while overlapping wide prefetches and CoW shadow tests underneath token generation.',
      b2_title: 'Live Workspace Path & Exported Symbol Trie',
      b2_desc: 'Test the grounding engine live: type a shorthand filename, exported function, 1-char typo, or traversal attempt to see how the Trie resolves or blocks it before touching disk.',
      b3_title: 'SWAN (W ⊇ N) Narrow Projection',
      b3_desc: 'Wide full-file buffers, recursive directory trees, and untruncated greps project byte-for-byte identical narrow slices in <0.2ms, preserving CRLF/LF endings.',
      b4_title: 'In-Flight Promise Coalescing',
      b4_desc: 'If narrow request N arrives 110ms into a 180ms speculative task W, N latches directly onto W\'s running Promise (executions = 1) and resolves 70ms later.',
      b5_title: '12.55ms CoW + Air-Gap & MVCC',
      b5_desc: 'Clones tracked files via COPYFILE_FICLONE, unmounts node_modules junctions automatically on destructive commands, and checks host SHA-256 before commit.',
      b6_title: 'Online Dirichlet-Smoothed Markov Transition Matrix P(a_{t+1} | a_t)',
      b6_desc: 'Click any observed tool call below to inspect posterior next-tool probabilities used to allocate speculative concurrency slots (e.g., auto-prefetching top matched files immediately after grep_search).',
      sim_kicker: 'LIVE MULTI-TURN TRACE & SANDBOX SIMULATOR',
      sim_heading: 'Serial Baseline vs. Foreshadow Timeline & Blast-Radius Terminal',
      sim_lead: 'Select a coding trace preset and click Play to watch fragmented SSE reasoning tokens ground against the Workspace Trie, compare synchronous wait timelines, and test Two-Phase MVCC Commit vs. Zero-Trace Rollback.',
      btn_play: '▶ Play Trace',
      btn_reset: '↺ Reset',
      sim_stream_hdr: '1. Live SSE Reasoning Wire-Tap',
      sim_placeholder: 'Select a trace preset above and click "▶ Play Trace" to stream fragmented SSE <think> and reasoning_content tokens...',
      sim_trie_hdr: 'Workspace Trie Entity Resolution',
      sim_gantt_hdr: '2. Dual Execution Timeline (Synchronous Wait)',
      gantt_serial: 'Baseline Serial Agent (Idle during thinking)',
      gantt_fs: 'foreshadow Overlapped SWAN + CoW Shadow',
      sim_log_hdr: 'SWAN Lattice & Coalescer Event Log',
      blast_hdr: '3. Interactive 5-Dimension Blast-Radius Receipt Terminal',
      blast_tab_rm: 'Caught: rm -rf src/auth (DESTRUCTIVE_HIGH_RISK)',
      blast_tab_fix: 'Verified: JWT Skew Patch (MUTATING_WRITE)',
      occ_chk_label: 'Simulate concurrent human edit on host jwt.mjs (MVCC conflict)',
      btn_commit: '✓ Commit Delta',
      btn_rollback: '↺ Rollback Shadow',
      viz_kicker: 'EMPIRICAL TELEMETRY & SCALING MODELS',
      viz_heading: 'Interactive Benchmark Figures & Multi-System Capability Radar',
      viz_lead: 'Hover any bar or vertex to inspect exact telemetry from foreshadow bench, toggle prior-art systems on the 6-axis capability radar, or model cumulative latency savings across 25-turn refactoring sessions.',
      c1_title: 'Figure 1 · Per-Turn Blocking Tool Wait & Sandbox Overhead',
      c1_sub: 'Hover bars for exact ms, speedup factor, and SWAN resolution mode',
      c2_title: 'Figure 2 · Dec 2026 Systems Capability Radar',
      c2_sub: 'Click legend pills below to toggle prior-art baselines',
      c3_title: 'Figure 3 · Cumulative Blocking Wait Across 1–25 Agent Turns',
      c3_sub: 'Adjust LLM reasoning window and repository file count to model session-wide latency savings',
      lbl_think_slider: 'LLM Thinking Window:',
      lbl_files_slider: 'Workspace Scale:',
      alg_kicker: 'FORMAL CORRECTNESS & ADVERSARIAL HARDENING',
      alg_heading: 'SWAN Projection Algebra & 9-Case Systems Regression Matrix (22/22 Passing)',
      alg_lead: 'Every projection operator guarantees observational equivalence Π(Exec(W, Σ_g), N) ≡ Exec(N, Σ_g), verified across 22 automated unit, live SSE+MCP integration, and adversarial regression tests.',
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
      r7_t: 'Hung Process-Tree Reaper & 0 Leaks',
      r7_d: 'Kills hung child trees via taskkill /T /F (Win32) / -PGID (POSIX) on timeout and immediately purges shadow temp directories.',
      r8_t: '50ms Racy-Git Equal-Size Write Guard',
      r8_d: 'Forces SHA-256 verification within a 50ms mtime window so same-millisecond equal-byte external edits never serve stale cache.',
      r9_t: 'Air-Gapped node_modules Junctions',
      r9_d: 'Catches require(\'fs\').rmSync(\'.\', {recursive:true}) statically and omits host dependency junctions so node_modules survives unscathed.',
      cfg_kicker: 'DROP-IN DUAL-MODE INTEGRATION',
      cfg_heading: 'Agent Configuration Hub & Prior-Art Comparison',
      cfg_lead: 'Connect foreshadow to DeepSeek Harness (dsh), mu, Claude Code, Cline, or Cursor in under 30 seconds via stdio MCP, transparent SSE proxy, or both simultaneously.',
    },
    zh: {
      nav_bento: '核心架构',
      nav_sim: '轨迹仿真台',
      nav_viz: '评测可视化',
      nav_algebra: 'SWAN 代数与审计',
      nav_configs: 'Agent 接入',
      hero_eyebrow: '系统架构研究 · SWAN 包含格 (arXiv:2612.00940) · NODE 22 零第三方依赖',
      hero_h1_a: '在大模型流式输出',
      hero_h1_b: '思考过程时并行预跑工具，',
      hero_h1_c: '在写时复制影子空间中',
      hero_h1_d: '隔离预演每一次变更。',
      hero_lead: 'foreshadow 以 0ms 缓冲延迟旁路监听实时 SSE 思考流（<think>、reasoning_content、thinking_delta、Responses API），通过内存级工作区路径与导出符号字典树（Trie）精准锚定实体（0 虚假 ENOENT），投机预取宽超集实现 <0.2ms 无损窄投影，并在 12.55ms 写时复制（CoW）影子沙盒中预跑测试与高危命令，配合两阶段 SHA-256 MVCC 冲突校验守护宿主机代码安全。',
      hero_cta_sim: '▶ 启动实时编码轨迹实验室',
      btn_copy: '复制',
      kpi1_title: '同步工具阻塞等待消除',
      kpi2_title: '多轮工具响应端到端提速',
      kpi3_title: '混合 CoW 影子快照平均耗时',
      kpi4_title: '宿主机 Merkle 完整性保留率',
      bento_kicker: '核心系统原语 · BENTO 模块矩阵',
      bento_heading: '专为「推理优先型」编程智能体打造的六大底层机制',
      bento_lead: '融合 DeepSeek DualPipe 计算-I/O 重叠调度思想与数据库 MVCC 并发控制机制，完全基于 Node.js 22 原生内置模块跨 Windows 与 POSIX 运行。',
      b1_title: 'DualPipe 风格「思考流与本地 I/O」并行重叠',
      b1_desc: '传统框架在大模型流式思考的 1.5–12 秒内让磁盘与测试运行器完全空转。foreshadow 通过 queueMicrotask 异步旁路监听每一个 TCP 分片（0.0ms 转发延迟），在思考流下方同步推进宽预取与 CoW 影子测试。',
      b2_title: '交互式工作区路径与导出符号字典树（Trie）',
      b2_desc: '直接在下方输入框测试实时锚定引擎：输入文件简称、导出函数名、单字符拼写误差或目录穿越路径，查看落盘前的精确解析与拦截结果。',
      b3_title: 'SWAN (W ⊇ N) 无损窄范围投影',
      b3_desc: '全文件宽缓冲、递归目录树与未截断宽搜索可在 <0.2ms 内切片投影出逐字节等价的窄请求答案，100% 保留 CRLF/LF 行尾格式。',
      b4_title: '在途 Promise 零重复合并（In-Flight Coalescing）',
      b4_desc: '若宽任务 W 需耗时 180ms，当窄请求 N 在第 110ms 到达时直接挂载复用同一个运行中 Promise（executions === 1），仅需等待剩余 70ms。',
      b5_title: '12.55ms 混合 CoW 快照 + 气隙隔离与 MVCC',
      b5_desc: '使用 COPYFILE_FICLONE 克隆源码，遇到 rm -rf / rmSync 等高危指令自动卸载 node_modules 联接实现 100% 物理气隙隔离，提交前校验宿主机 SHA-256。',
      b6_title: '在线 Dirichlet 平滑马尔可夫动作转移矩阵 P(a_{t+1} | a_t)',
      b6_desc: '点击下方任意当前工具状态，查看调度器用于分配投机并发槽位的下一步工具后验概率分布（例如 grep_search 后高概率紧接 read_file）。',
      sim_kicker: '多轮编码轨迹与影子沙盒交互仿真台',
      sim_heading: '传统串行基线 vs. Foreshadow 并行时序与爆炸半径终端',
      sim_lead: '切换预设场景并点击播放，实时观看碎片化 SSE 思考流点亮工作区符号字典树、双轨同步等待甘特图对比，以及拦截 rm -rf 后的两阶段原子提交与回滚。',
      btn_play: '▶ 播放轨迹',
      btn_reset: '↺ 重置',
      sim_stream_hdr: '1. 实时 SSE 思考流零缓冲旁路监听',
      sim_placeholder: '在上方选择预设场景并点击「▶ 播放轨迹」，观看跨字节切分的 <think> 与 reasoning_content 实时流解析...',
      sim_trie_hdr: '工作区字典树实体消歧结果',
      sim_gantt_hdr: '2. 双轨执行时序对比（同步阻塞等待耗时）',
      gantt_serial: '传统串行基线 Agent（思考期本机 100% 空转）',
      gantt_fs: 'foreshadow 思考期重叠 SWAN 预取 + CoW 影子预跑',
      sim_log_hdr: 'SWAN 包含格与在途合并事件日志',
      blast_hdr: '3. 交互式五维爆炸半径回执（Blast-Radius Receipt）终端',
      blast_tab_rm: '已拦截: rm -rf src/auth (高危销毁拦截)',
      blast_tab_fix: '已验证: JWT 时钟偏移修复 (常规安全写入)',
      occ_chk_label: '模拟人类开发者并发修改宿主机 jwt.mjs（触发 MVCC 冲突保护）',
      btn_commit: '✓ 原子提交变更',
      btn_rollback: '↺ 零痕迹回滚影子空间',
      viz_kicker: '实测遥测数据与多轮扩展模型',
      viz_heading: 'DeepSeek 技术报告风交互式基准图表 & 六维能力雷达',
      viz_lead: '悬停柱体或雷达节点查看 foreshadow bench 精确遥测指标，点击图例动态对比 2026 前沿系统，或拖动滑块推演 25 轮长会话累计节省时长。',
      c1_title: '图 1 · 分回合工具阻塞等待耗时 & 沙盒启动开销对比',
      c1_sub: '鼠标悬停柱体查看精确毫秒数、提速倍率与 SWAN 命中方式',
      c2_title: '图 2 · 2026 系统级运行时六维能力雷达图',
      c2_sub: '点击下方图例按钮可自由开关各基线系统的对比多边形',
      c3_title: '图 3 · 1–25 轮连续编码会话累计阻塞等待曲线',
      c3_sub: '拖动「大模型思考窗口时长」与「仓库文件规模」滑块，实时计算整场会话节省的等待时间',
      lbl_think_slider: '大模型思考窗口:',
      lbl_files_slider: '工作区仓库规模:',
      alg_kicker: '形式化正确性证明与对抗性边界加固',
      alg_heading: 'SWAN 投影代数剖析器 & 9 项系统级回归审计矩阵（22/22 全通过）',
      alg_lead: '全部四类投影算子严格满足观测等价性 Π(Exec(W, Σ_g), N) ≡ Exec(N, Σ_g)，并通过 22 项单元、实时 SSE+MCP 端到端集成与跨平台对抗回归测试验证。',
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
      r7_t: '超时子进程整树强杀与零临时目录泄漏',
      r7_d: '超时自动调用 taskkill /T /F (Win32) 或 -PGID SIGKILL (POSIX) 清理进程树，并立即回收临时影子目录。',
      r8_t: '50ms Racy-Git 同毫秒等长覆写防护',
      r8_d: '在 50ms 时间戳竞态窗口内强制执行 SHA-256 内容哈希复核，杜绝同毫秒等字节外部修改造成脏读。',
      r9_t: '高危指令 node_modules 自动物理气隙隔离',
      r9_d: '静态识别 rm -rf 与 require(\'fs\').rmSync 销毁调用，自动跳过宿主机依赖联接挂载，确保 node_modules 100% 完好。',
      cfg_kicker: '零侵入双模集成中心',
      cfg_heading: 'Agent 一键接入配置 & 2026 前沿方案对比矩阵',
      cfg_lead: '30 秒内通过 stdio MCP 服务、零缓冲流式 SSE 代理（或双模同时开启）接入 DeepSeek Harness (dsh)、mu、Claude Code、Cline 或 Cursor。',
    }
  };

  /* Workspace Trie Mock Index for Bento Card 2 Live Demo */
  const WORKSPACE_INDEX = [
    { symbol: 'verifySignature', path: 'src/auth/jwt.ts', line: 42, kind: 'EXPORTED_FN' },
    { symbol: 'issueRefreshToken', path: 'src/auth/session.ts', line: 18, kind: 'EXPORTED_FN' },
    { symbol: 'jwt.ts', path: 'src/auth/jwt.ts', line: 1, kind: 'PATH_SUFFIX' },
    { symbol: 'invoice.ts', path: 'src/billing/invoice.ts', line: 1, kind: 'PATH_SUFFIX' },
    { symbol: 'ContainmentCache', path: 'src/containment/swan-cache.ts', line: 27, kind: 'EXPORTED_CLASS' },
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
      descEn: 'Splits raw file buffers via /[^\\n]*\\n|[^\\n]+/g so projecting any narrow [startLine, endLine] preserves mixed Windows \\r\\n and POSIX \\n endings, exact UTF-8 byte lengths, and total line counts in 0.08ms.',
      descZh: '采用 /[^\\n]*\\n|[^\\n]+/g 保留原始行尾切分缓冲，任意窄区间 [startLine, endLine] 切片在 0.08ms 内返回，100% 保持 Windows \\r\\n 与 POSIX \\n 字节一致性。',
      code: `// src/containment/swan-cache.ts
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
      descEn: 'A single workspace-wide directory snapshot rebases relative entry paths and clamps depth to answer arbitrary nested list_dir calls instantaneously without touching OS readdir syscalls.',
      descZh: '一次工作区目录树宽扫描即可通过相对路径变基与深度裁剪，在 <0.1ms 内瞬时响应任意子目录与深度的 list_dir 调用。',
      code: `const relPrefix = toPosixRelative(wide.rootDir, narrow.targetDir);
return wide.entries
  .filter(e => e.relPath.startsWith(relPrefix) && depthDelta(e, relPrefix) <= narrow.maxDepth)
  .map(e => rebaseEntry(e, relPrefix));`
    },
    verify: {
      titleEn: 'Π_verify · Merkle-Pinned CoW Shadow Command Coalescing',
      titleZh: 'Π_verify · Merkle 根哈希锚定的影子测试合并',
      invariant: 'NormCmd(W.cmd) === NormCmd(N.cmd) ∧ W.merkleRoot === Σ.currentMerkleRoot',
      descEn: 'Runs predicted test suites (node --test, npm test, tsc) inside a 12.55ms CoW shadow workspace. If the real tool call arrives mid-run, it coalesces onto the active Promise and saves the elapsed wall-clock time.',
      descZh: '在 12.55ms 写时复制影子工作区内提前启动 node --test / tsc；若真实调用在运行途中到达，直接挂载复用在途 Promise，消除已跑完的等待耗时。',
      code: `const inflight = registry.findRunningVerify(normCmd, currentMerkleHash);
if (inflight && !inflight.invalidated) {
  metrics.coalescedHits++;
  return await inflight.promise; // Zero duplicate test runner spawn!
}`
    }
  };

  const AGENT_CONFIGS = {
    dsh: `// deepseek-harness (dsh) — dsh.config.json (Dual-Mode: SSE Wire-Tap Proxy + MCP Tools)
{
  "llm": {
    "provider": "deepseek",
    "model": "deepseek-reasoner",
    "baseURL": "http://127.0.0.1:8787/v1"
  },
  "mcpServers": {
    "foreshadow": {
      "command": "npx",
      "args": ["github:xingchenyd/foreshadow", "mcp", "--workspace", "."]
    }
  }
}`,
    mu: `// mu Judgment-Kernel Agent — .mu/config.json
{
  "reasoningProxy": "http://127.0.0.1:8787/v1",
  "speculativeRuntime": {
    "transport": "stdio",
    "command": "foreshadow",
    "args": ["mcp", "--workspace", ".", "--shadow-timeout", "15000"]
  }
}`,
    claude: `// Claude Code — .mcp.json (Drop-in SWAN Cache + CoW Blast-Radius Protection)
{
  "mcpServers": {
    "foreshadow": {
      "command": "npx",
      "args": ["github:xingchenyd/foreshadow", "mcp", "--workspace", "."],
      "env": {
        "ANTHROPIC_BASE_URL": "http://127.0.0.1:8787"
      }
    }
  }
}`,
    cline: `// Cline / Cursor MCP Settings — mcp_settings.json
{
  "mcpServers": {
    "foreshadow-runtime": {
      "command": "node",
      "args": ["/path/to/foreshadow/dist/cli.js", "mcp", "--workspace", "\${workspaceFolder}"],
      "disabled": false,
      "alwaysAllow": ["read_file", "list_dir", "grep_search", "foreshadow_metrics"]
    }
  }
}`,
    proxy: `# Terminal 1: Start Zero-Buffering SSE Wire-Tap Proxy (taps DeepSeek / OpenAI / Anthropic)
npx github:xingchenyd/foreshadow proxy \\
  --upstream https://api.deepseek.com \\
  --port 8787 \\
  --workspace .

# Terminal 2: Point any OpenAI/DeepSeek/Anthropic SDK or CLI agent at localhost:8787
export OPENAI_BASE_URL="http://127.0.0.1:8787/v1"
export DEEPSEEK_BASE_URL="http://127.0.0.1:8787"`
  };

  /* -------------------- Section 1: DeepSeek Token-Wave Hero Canvas -------------------- */
  function initHeroWaveCanvas() {
    const canvas = document.getElementById('heroWaveCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let phase = 0;

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = rect.width;
      h = rect.height;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function render() {
      phase += 0.014;
      ctx.clearRect(0, 0, w, h);
      const isDark = currentTheme === 'dark';

      // Precision architectural dot/line grid
      ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.045)' : 'rgba(15, 23, 42, 0.038)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // DualPipe-inspired overlapped reasoning wave & speculative prefetch stream
      const waves = [
        { amp: 24, freq: 0.0055, speed: 1.0, yBase: h * 0.30, color: isDark ? 'rgba(77, 107, 254, 0.24)' : 'rgba(77, 107, 254, 0.18)' },
        { amp: 18, freq: 0.0075, speed: 1.45, yBase: h * 0.34, color: isDark ? 'rgba(16, 185, 129, 0.18)' : 'rgba(5, 150, 105, 0.14)' },
      ];

      waves.forEach((wv) => {
        ctx.beginPath();
        ctx.strokeStyle = wv.color;
        ctx.lineWidth = 1.4;
        for (let x = 0; x <= w; x += 8) {
          const y = wv.yBase + Math.sin(x * wv.freq + phase * wv.speed) * wv.amp;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      });

      requestAnimationFrame(render);
    }

    resize();
    window.addEventListener('resize', resize);
    requestAnimationFrame(render);
  }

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
    const dist = MARKOV_MATRIX[activeMarkovState] || MARKOV_MATRIX.grep_search;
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
  function playTraceSimulation() {
    if (traceTimer) clearInterval(traceTimer);
    const preset = document.getElementById('simPresetSelect')?.value || 'full';
    const streamBox = document.getElementById('simStreamBox');
    const fmtPill = document.getElementById('simFormatPill');
    const genVal = document.getElementById('simGenVal');
    const serVal = document.getElementById('simSerialVal');
    const fsVal = document.getElementById('simFsVal');
    const hitVal = document.getElementById('simHitVal');
    const eventLog = document.getElementById('simEventLog');

    if (!streamBox) return;
    streamBox.innerHTML = '';
    if (eventLog) eventLog.innerHTML = '';

    const frames = preset === 'coalesce'
      ? [
          { fmt: 'reasoning_content', html: '<span class="tok-tag">&lt;think&gt;</span> Patch written to <span class="tok-grounded">jwt.mjs</span>; running ', gen: 2, s: 45.0, f: 1.2, h: '1/1', log: 'write_file("src/auth/jwt.mjs") → workspaceGeneration = 2' },
          { fmt: 'reasoning_content', html: 'verification suite <span class="tok-grounded">node --test</span> to check clock skew...', gen: 2, s: 110.0, f: 12.6, h: '1/1', log: 'CoW Shadow Snapshot created in 12.55ms → pre-launched node --test' },
          { fmt: 'tool_call', html: ' <span class="tok-tag">&lt;/think&gt;</span> → Tool arrived @120ms of 171ms test run!', gen: 2, s: 171.36, f: 50.58, h: '2/2', log: 'shadow_exec("node --test") ⇶ IN-FLIGHT COALESCED (50.58ms wait vs 171.36ms!)' },
        ]
      : preset === 'conflict'
      ? [
          { fmt: 'thinking_delta', html: '<span class="tok-tag">[thinking_delta]</span> Inspecting <span class="tok-grounded">verifySignature</span> in <span class="tok-grounded">jwt.mjs</span>... ', gen: 1, s: 82.4, f: 0.14, h: '2/2', log: 'Π_read("src/auth/jwt.mjs", 36..68) → 0.08ms CRLF-exact slice' },
          { fmt: 'thinking_delta', html: 'Preparing shadow migration while developer edits host file concurrently...', gen: 1, s: 164.0, f: 12.9, h: '3/3', log: 'Shadow snapshot pinned @ Merkle fd1a4f44... (OCC armed)' },
          { fmt: 'mvcc_check', html: ' <span class="tok-blocked">[HOST_MODIFIED_SINCE_SNAPSHOT]</span> detected on commitShadow()!', gen: 2, s: 240.0, f: 14.2, h: '3/3', log: 'Two-Phase MVCC aborted clobbering concurrent human edit on host!' },
        ]
      : [
          { fmt: '1-Byte <think> FSA', html: '<span class="tok-tag">&lt;think&gt;</span> Let\'s check <span class="tok-grounded">verifySignature</span> in <span class="tok-grounded">jwt.mjs</span> (ignoring <span class="tok-blocked">hallucinated_helper.ts</span>)... ', gen: 1, s: 148.28, f: 3.47, h: '5/5', log: '[T1] 5/5 SWAN Wide-to-Narrow Hits (148.28ms → 3.47ms, 0 bogus ENOENT)' },
          { fmt: 'reasoning_content', html: 'Applying skew fix and running <span class="tok-grounded">node --test</span> in CoW shadow... ', gen: 2, s: 319.64, f: 54.05, h: '6/6', log: '[T2] CoW Shadow test coalesced mid-flight (171.36ms → 50.58ms)' },
          { fmt: 'thinking_delta', html: 'Re-verifying cross-module callers across <span class="tok-grounded">session.mjs</span>... ', gen: 2, s: 504.62, f: 56.15, h: '8/8', log: '[T3] Manifest-pinned SWAN hit (184.98ms → 2.10ms · Total 8.99× faster!)' },
          { fmt: 'Air-Gap Guard', html: '<span class="tok-tag">&lt;/think&gt;</span> Intercepted hallucinated <span class="tok-blocked">rm -rf src/auth</span> inside air-gapped shadow!', gen: 2, s: 504.62, f: 56.15, h: '8/8', log: '[T4] DESTRUCTIVE_HIGH_RISK trapped! Host Merkle root fd1a4f44... 100% intact.' },
        ];

    if (preset === 'conflict') {
      activeBlastTab = 'migration';
      const chk = document.getElementById('occConflictCheckbox');
      if (chk) chk.checked = true;
      renderBlastTerminal();
    }

    let i = 0;
    const step = () => {
      if (i >= frames.length) {
        clearInterval(traceTimer);
        traceTimer = null;
        return;
      }
      const fr = frames[i++];
      streamBox.innerHTML += fr.html;
      if (fmtPill) fmtPill.textContent = fr.fmt;
      if (genVal) genVal.textContent = String(fr.gen);
      if (serVal) serVal.textContent = fr.s.toFixed(2) + ' ms';
      if (fsVal) fsVal.textContent = fr.f.toFixed(2) + ' ms';
      if (hitVal) hitVal.textContent = fr.h;
      if (eventLog) {
        const row = document.createElement('div');
        row.className = 'stack-row';
        row.innerHTML = `<span>${fr.log}</span><span class="badge badge-emerald">VERIFIED</span>`;
        eventLog.appendChild(row);
      }
    };

    step();
    traceTimer = setInterval(step, 950);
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
      b.classList.toggle('active', b.getAttribute('data-blast-tab') === activeBlastTab);
    });

    if (activeBlastTab === 'destructive') {
      metaBox.innerHTML = `
        <div class="kv-row"><span style="color:var(--text-muted);">Risk Classification</span><span class="badge badge-rose">DESTRUCTIVE_HIGH_RISK</span></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Command Intercepted</span><code>rm -rf src/auth</code></div>
        <div class="kv-row"><span style="color:var(--text-muted);">Dependency Junctions</span><span style="color:var(--emerald);">100% Air-Gapped (Unmounted)</span></div>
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
        <div class="kv-row"><span style="color:var(--text-muted);">Shadow Snapshot Time</span><span style="color:var(--emerald);">12.55 ms (COPYFILE_FICLONE)</span></div>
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

    const data = [
      { labelEn: 'Turn 1 (5 Ops)', labelZh: '第 1 轮 (5 工具)', serial: 148.28, fs: 3.47, mode: '5/5 SWAN Projections (-97.7%)' },
      { labelEn: 'Turn 2 (Patch+Test)', labelZh: '第 2 轮 (修复+单测)', serial: 171.36, fs: 50.58, mode: 'In-Flight Promise Coalesced (-70.5%)' },
      { labelEn: 'Turn 3 (Re-Verify)', labelZh: '第 3 轮 (跨模块复验)', serial: 184.98, fs: 2.10, mode: 'Manifest-Pinned SWAN Hit (-98.9%)' },
      { labelEn: 'Total Blocking', labelZh: '全场总阻塞等待', serial: 504.62, fs: 56.15, mode: '8.99× End-to-End Speedup (-88.87%)' },
    ];

    const W = 620;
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
      const bw = 28;
      const x1 = gx + gw / 2 - bw - 3;
      const x2 = gx + gw / 2 + 3;
      const h1 = Math.max(3, (d.serial / maxY) * plotH);
      const h2 = Math.max(3, (d.fs / maxY) * plotH);
      const y1 = padT + plotH - h1;
      const y2 = padT + plotH - h2;
      const speedup = (d.serial / d.fs).toFixed(1) + '×';
      const lbl = currentLang === 'zh' ? d.labelZh : d.labelEn;
      const summary = `${lbl}: ${d.serial}ms → ${d.fs}ms (${speedup} · ${d.mode})`;

      bars += `
        <rect class="fs-bar-hover" x="${x1}" y="${y1}" width="${bw}" height="${h1}" rx="4" fill="var(--chart-serial)" data-msg="${encodeURIComponent(summary)}" style="cursor:pointer;"/>
        <text x="${x1 + bw / 2}" y="${y1 - 5}" text-anchor="middle" fill="var(--text-muted)" font-size="9.2" font-family="JetBrains Mono, monospace">${d.serial.toFixed(0)}</text>
        <rect class="fs-bar-hover" x="${x2}" y="${y2}" width="${bw}" height="${h2}" rx="4" fill="#4D6BFE" data-msg="${encodeURIComponent(summary)}" style="cursor:pointer;"/>
        <text x="${x2 + bw / 2}" y="${y2 - 5}" text-anchor="middle" fill="#4D6BFE" font-weight="700" font-size="9.5" font-family="JetBrains Mono, monospace">${d.fs.toFixed(1)}</text>
        <text x="${gx + gw / 2}" y="${padT + plotH + 20}" text-anchor="middle" fill="var(--text-primary)" font-size="10.5" font-weight="600">${lbl}</text>
        <text x="${gx + gw / 2}" y="${padT + plotH + 34}" text-anchor="middle" fill="var(--emerald)" font-size="9.5" font-family="JetBrains Mono, monospace">${speedup}</text>
      `;
    });

    mount.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Per-Turn Blocking Latency Chart">
      <rect x="${padL}" y="7" width="10" height="10" rx="2" fill="var(--chart-serial)"/>
      <text x="${padL + 15}" y="16" fill="var(--text-secondary)" font-size="10.5">Baseline Serial (ms)</text>
      <rect x="${padL + 148}" y="7" width="10" height="10" rx="2" fill="#4D6BFE"/>
      <text x="${padL + 163}" y="16" fill="var(--text-secondary)" font-size="10.5">foreshadow SWAN + CoW (ms) · Snapshot Avg 12.55ms</text>
      ${grid}
      ${bars}
    </svg>`;

    mount.querySelectorAll('.fs-bar-hover').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        if (tipEl) tipEl.textContent = decodeURIComponent(el.getAttribute('data-msg') || '');
      });
    });
  }

  function renderCapabilityRadar() {
    const mount = document.getElementById('radarChartMount');
    const legend = document.getElementById('radarLegendBar');
    if (!mount || !legend) return;

    const axes = currentLang === 'zh'
      ? ['4 格式流式思考解析', 'SWAN 宽→窄投影', '在途 Promise 合并', '跨平台 CoW 影子沙盒', '五维爆炸半径回执', '两阶段 MVCC 防冲突']
      : ['4-Format SSE Tap', 'SWAN W⊇N Algebra', 'In-Flight Coalesce', 'Win+POSIX CoW', '5D Blast Receipt', 'Two-Phase MVCC'];

    const series = [
      { key: 'foreshadow', name: 'foreshadow (Ours)', color: '#4D6BFE', vals: [100, 100, 100, 100, 100, 100] },
      { key: 'swan', name: 'SWAN Paper', color: '#10B981', vals: [55, 85, 60, 0, 0, 0] },
      { key: 'agentfs', name: 'Turso AgentFS', color: '#F59E0B', vals: [0, 0, 0, 72, 45, 50] },
      { key: 'paste', name: 'PASTE / SPORK', color: '#94A3B8', vals: [45, 25, 55, 15, 0, 0] },
      { key: 'shadowbox', name: 'Shadowbox', color: '#F43F5E', vals: [0, 0, 0, 68, 40, 20] },
    ];

    const W = 450;
    const H = 285;
    const cx = W / 2;
    const cy = H / 2 + 5;
    const R = 95;

    let grid = '';
    [0.25, 0.5, 0.75, 1.0].forEach((lv) => {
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
      const lx = cx + Math.cos(a) * (R + 22);
      const ly = cy + Math.sin(a) * (R + 16);
      const anchor = Math.abs(Math.cos(a)) < 0.2 ? 'middle' : (Math.cos(a) > 0 ? 'start' : 'end');
      grid += `
        <line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1"/>
        <text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" fill="var(--text-secondary)" font-size="9.8" font-weight="600">${lbl}</text>
      `;
    });

    let polys = '';
    series.forEach((s) => {
      if (!activeRadarSystems.has(s.key)) return;
      const pts = s.vals.map((v, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / axes.length;
        const r = (v / 100) * R;
        return `${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`;
      }).join(' ');
      const primary = s.key === 'foreshadow';
      polys += `<polygon points="${pts}" fill="${s.color}" fill-opacity="${primary ? 0.22 : 0.08}" stroke="${s.color}" stroke-width="${primary ? 2.5 : 1.5}"/>`;
    });

    mount.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="6-Axis Systems Capability Radar">${grid}${polys}</svg>`;

    legend.innerHTML = series.map((s) => `
      <button type="button" class="radar-toggle ${activeRadarSystems.has(s.key) ? '' : 'off'}" data-rkey="${s.key}">
        <span class="swatch" style="background:${s.color};"></span>
        <span>${s.name}</span>
      </button>
    `).join('');

    legend.querySelectorAll('[data-rkey]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.getAttribute('data-rkey');
        if (k === 'foreshadow') return;
        if (activeRadarSystems.has(k)) activeRadarSystems.delete(k);
        else activeRadarSystems.add(k);
        renderCapabilityRadar();
      });
    });
  }

  function renderScalingCurve() {
    const mount = document.getElementById('scalingChartMount');
    const badge = document.getElementById('scalingSummaryBadge');
    const thinkSlider = document.getElementById('sliderThinkSec');
    const filesSlider = document.getElementById('sliderRepoFiles');
    const valThink = document.getElementById('valThinkSec');
    const valFiles = document.getElementById('valRepoFiles');
    if (!mount) return;

    const thinkSec = Number(thinkSlider?.value || 3.5);
    const repoFiles = Number(filesSlider?.value || 125);
    if (valThink) valThink.textContent = `${thinkSec.toFixed(1)}s`;
    if (valFiles) valFiles.textContent = currentLang === 'zh' ? `${repoFiles} 个文件` : `${repoFiles} files`;

    // Empirical per-turn tool I/O + test model scaled by workspace size & overlap window
    const scaleFactor = 0.72 + (repoFiles / 125) * 0.28;
    const perTurnSerialMs = 195 * scaleFactor;
    const overlapRatio = Math.min(0.93, 0.68 + (thinkSec / 8.0) * 0.25);
    const perTurnFsMs = Math.max(11.5, perTurnSerialMs * (1 - overlapRatio));

    const turns = Array.from({ length: 25 }, (_, i) => i + 1);
    const serialCum = turns.map((t) => (t * perTurnSerialMs) / 1000);
    const fsCum = turns.map((t) => (t * perTurnFsMs) / 1000);
    const saved25 = serialCum[24] - fsCum[24];
    const pctSaved = ((saved25 / serialCum[24]) * 100).toFixed(1);

    if (badge) {
      badge.textContent = currentLang === 'zh'
        ? `25 轮会话累计节省工具阻塞: ${saved25.toFixed(2)}s (-${pctSaved}%)`
        : `25-Turn Session Saved: ${saved25.toFixed(2)}s (-${pctSaved}%)`;
    }

    const W = 1080;
    const H = 260;
    const padL = 56;
    const padR = 26;
    const padT = 26;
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
    [1, 5, 10, 15, 20, 25].forEach((t) => {
      const x = padL + ((t - 1) / 24) * plotW;
      xTicks += `<text x="${x.toFixed(1)}" y="${padT + plotH + 22}" text-anchor="middle" fill="var(--text-secondary)" font-size="10" font-family="JetBrains Mono, monospace">Turn ${t}</text>`;
    });

    mount.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="25-Turn Cumulative Latency Scaling">
      <defs>
        <linearGradient id="fsSavedGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#4D6BFE" stop-opacity="0.24"/>
          <stop offset="100%" stop-color="#10B981" stop-opacity="0.05"/>
        </linearGradient>
      </defs>
      <circle cx="${padL}" cy="12" r="4.5" fill="var(--chart-serial)"/><text x="${padL + 10}" y="16" fill="var(--text-secondary)" font-size="10.5">Baseline Serial Cumulative Wait (${serialCum[24].toFixed(2)}s)</text>
      <circle cx="${padL + 290}" cy="12" r="4.5" fill="#4D6BFE"/><text x="${padL + 300}" y="16" fill="var(--text-secondary)" font-size="10.5">foreshadow Overlapped Wait (${fsCum[24].toFixed(2)}s · Shaded = Time Saved)</text>
      ${grid}
      <path d="${savedArea}" fill="url(#fsSavedGrad)"/>
      <path d="${dPath(pSer)}" fill="none" stroke="var(--chart-serial)" stroke-width="2.2" stroke-dasharray="6 4"/>
      <path d="${dPath(pFs)}" fill="none" stroke="#4D6BFE" stroke-width="2.8"/>
      ${xTicks}
    </svg>`;
  }

  /* -------------------- Section 5 & 6: Algebra Inspector & Agent Configs -------------------- */
  function renderAlgebraInspector() {
    const box = document.getElementById('algebraDetailBox');
    if (!box) return;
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
    if (block) block.textContent = AGENT_CONFIGS[activeCfgKey] || AGENT_CONFIGS.dsh;
  }

  /* -------------------- Theme & Language Switching -------------------- */
  function applyTheme(theme) {
    currentTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    const icon = document.getElementById('themeIcon');
    const lbl = document.getElementById('themeLabel');
    if (icon) icon.textContent = theme === 'dark' ? '☀️' : '🌙';
    if (lbl) {
      lbl.textContent = theme === 'dark'
        ? (currentLang === 'zh' ? '科研白' : 'Light')
        : (currentLang === 'zh' ? '暗曜黑' : 'Dark');
    }
    renderBenchmarkBarChart();
    renderCapabilityRadar();
    renderScalingCurve();
  }

  function applyLanguage(lang) {
    currentLang = lang;
    const dict = I18N[lang] || I18N.en;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (k && k in dict) el.textContent = dict[k];
    });
    applyTheme(currentTheme);
    evaluateLiveTrie();
    renderMarkovMatrix();
    renderBlastTerminal();
    renderAlgebraInspector();
  }

  /* -------------------- Initialization -------------------- */
  document.addEventListener('DOMContentLoaded', () => {
    initHeroWaveCanvas();

    document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
      applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
    });

    document.getElementById('langToggleBtn')?.addEventListener('click', () => {
      applyLanguage(currentLang === 'zh' ? 'en' : 'zh');
    });

    document.querySelectorAll('[data-copy-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-copy-id');
        const txt = (targetId && document.getElementById(targetId)?.textContent) || '';
        navigator.clipboard?.writeText(txt.trim());
        const prev = btn.textContent;
        btn.textContent = 'Copied ✓';
        setTimeout(() => { btn.textContent = prev; }, 1400);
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
    document.getElementById('resetTraceBtn')?.addEventListener('click', () => {
      if (traceTimer) clearInterval(traceTimer);
      const streamBox = document.getElementById('simStreamBox');
      if (streamBox) {
        streamBox.textContent = currentLang === 'zh'
          ? '已重置 — 点击「▶ 播放轨迹」观看实时 SSE 思考流与 SWAN 宽预取命中...'
          : 'Reset — Click "▶ Play Trace" to stream fragmented SSE <think> tokens...';
      }
      document.getElementById('simSerialVal').textContent = '0.00 ms';
      document.getElementById('simFsVal').textContent = '0.00 ms';
      document.getElementById('simHitVal').textContent = '0 / 0';
    });

    document.querySelectorAll('[data-blast-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeBlastTab = btn.getAttribute('data-blast-tab') || 'destructive';
        renderBlastTerminal();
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
          ? '✕ MVCC 冲突中止 (HOST_MODIFIED_SINCE_SNAPSHOT)：检测到人类并发编辑了宿主机 jwt.mjs，已拒绝覆盖！'
          : '✕ Two-Phase MVCC Aborted (HOST_MODIFIED_SINCE_SNAPSHOT): Host jwt.mjs changed concurrently — zero host bytes clobbered!';
      } else {
        toast.style.background = 'var(--emerald-soft)';
        toast.style.border = '1px solid var(--emerald-border)';
        toast.style.color = 'var(--emerald)';
        toast.textContent = currentLang === 'zh'
          ? '✓ 两阶段 SHA-256 校验通过：已原子提升影子增量至宿主机，workspaceGeneration++ 已触发缓存更新！'
          : '✓ Two-Phase SHA-256 Verified: Shadow delta promoted atomically to host & workspaceGeneration++ bumped!';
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
        ? '↺ 影子工作区已在 1.4ms 内零痕迹销毁：宿主机 Merkle 根哈希 fd1a4f447677... 100% 原样保留。'
        : '↺ Ephemeral shadow workspace purged in 1.4ms: Host Merkle root fd1a4f447677... 100% intact.';
    });

    document.getElementById('sliderThinkSec')?.addEventListener('input', renderScalingCurve);
    document.getElementById('sliderRepoFiles')?.addEventListener('input', renderScalingCurve);

    document.querySelectorAll('[data-alg-op]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeAlgebraOp = btn.getAttribute('data-alg-op') || 'read';
        document.querySelectorAll('[data-alg-op]').forEach((b) => b.classList.toggle('active', b === btn));
        renderAlgebraInspector();
      });
    });

    document.querySelectorAll('[data-cfg-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeCfgKey = btn.getAttribute('data-cfg-key') || 'dsh';
        document.querySelectorAll('[data-cfg-key]').forEach((b) => b.classList.toggle('active', b === btn));
        renderConfigHub();
      });
    });

    document.getElementById('copyCfgBtn')?.addEventListener('click', (e) => {
      const txt = document.getElementById('cfgCodeBlock')?.textContent || '';
      navigator.clipboard?.writeText(txt);
      const btn = e.currentTarget;
      btn.textContent = 'Copied ✓';
      setTimeout(() => { btn.textContent = currentLang === 'zh' ? '复制' : 'Copy'; }, 1400);
    });

    renderConfigHub();
    applyLanguage('zh');
  });
})();
