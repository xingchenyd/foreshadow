(() => {
  'use strict';

  // Bilingual Dictionary (English / 简体中文)
  const I18N = {
    en: {
      nav_sim: 'Live Simulator',
      nav_algebra: 'SWAN Algebra',
      nav_config: 'Agent Configs',
      nav_bench: 'Benchmarks',
      hero_eyebrow: 'ZERO-DEPENDENCY NODE 22 SYSTEMS RUNTIME · SWAN (arXiv:2612.00940)',
      hero_title_1: 'Execute Tools While the Model Is Still',
      hero_title_2: 'Thinking.',
      hero_title_3: 'Dry-Run Every Shell Mutation in',
      hero_title_4: 'CoW Shadow.',
      hero_lead:
        'foreshadow taps live SSE reasoning streams (<think>, reasoning_content, thinking_delta, Responses API), grounds symbols against an in-memory Workspace Trie, prefetches wide SWAN supersets for 0ms narrow projections, and isolates tests & shell commands inside 12.5ms Copy-on-Write shadow workspaces with cryptographic Merkle Blast-Radius Receipts.',
      hero_play_cta: '▶ Launch Live Trace Simulator',
      btn_copy: 'Copy',
      m1_label: 'Blocking Tool Wait Saved',
      m2_label: 'SWAN Containment Hit Rate',
      m3_label: 'CoW Shadow Snapshot Avg',
      m4_label: 'Host Merkle Preservation',
      sim_tag: 'INTERACTIVE CHRONOMETER & SANDBOX TERMINAL',
      sim_title: 'Serial Baseline vs. Foreshadow Timeline & Blast-Radius Simulator',
      sim_desc:
        'Replay the exact multi-turn JWT authentication bugfix trace from foreshadow bench. Watch fragmented <think> tokens light up Workspace Trie matches, compare blocking wait times, and test Two-Phase OCC Commit vs. Zero-Trace Rollback on a caught destructive rm -rf.',
      btn_play_trace: '▶ Play Multi-Turn Coding Trace',
      btn_reset_trace: '↺ Reset',
      pane_stream_title: '1. Live SSE Reasoning Wire-Tap',
      sim_stream_placeholder:
        'Click "Play Multi-Turn Coding Trace" above to stream fragmented SSE <think> and reasoning_content tokens...',
      pane_trie_title: 'Workspace Path & Symbol Trie Grounding',
      pane_gantt_title: '2. Dual Execution Timeline (Blocking Tool Wait)',
      gantt_serial_label: 'Baseline Serial Agent (Idle during thinking)',
      gantt_fs_label: 'foreshadow Overlapped SWAN + CoW Shadow',
      pane_log_title: 'Live SWAN Lattice & Coalescer Resolution Log',
      receipt_title: '3. Interactive 5-Dimension Blast-Radius Receipt Terminal',
      scn_destructive: 'Caught: rm -rf src/auth (HIGH RISK)',
      scn_migration: 'Verified: JWT Skew Fix (MUTATING_WRITE)',
      chk_occ_conflict: 'Simulate concurrent human edit on host jwt.mjs (OCC test)',
      btn_commit_delta: '✓ Commit Delta',
      btn_rollback_shadow: '↺ Rollback Shadow',
      alg_tag: 'FORMAL CONTAINMENT LATTICE · W ⊇ N',
      alg_title: 'SWAN ("Speculate Wide, Answer Narrow") Projection Operators',
      alg_desc:
        'Exact-key tool caches miss whenever the LLM picks a slightly different startLine, subdirectory, or symbol substring. foreshadow speculates wide supersets during thinking and projects byte-for-byte identical narrow answers in <0.2ms—guarded by a monotonic workspaceGeneration counter and 50ms Racy-Git SHA-256 disk checks.',
      alg_read_desc:
        'Partitions raw file bytes via /[^\\n]*\\n|[^\\n]+/g so joining any sub-range preserves original CRLF and LF line endings, UTF-8 byte lengths, and totalLines identically to uncached disk IO.',
      alg_grep_desc:
        'Whenever W.isTruncated === false and N.pattern contains W.pattern, every line matching N is mathematically guaranteed to reside in W.matches.',
      alg_list_desc:
        'A single recursive workspace tree snapshot answers arbitrary shallow or nested directory listings by rebasing relative paths and clamping traversal depth.',
      alg_verify_desc:
        'Pure test runs pin against the workspace cryptographic SHA-256 Merkle root. If the agent requests npm test 110ms into a 180ms speculative run, it attaches directly to the running Promise.',
      cfg_tag: 'DROP-IN DUAL-MODE INTEGRATION',
      cfg_title: 'Works With DeepSeek Harness (dsh), mu, Claude Code, Cline & Any SSE API',
      cfg_desc:
        'Deploy foreshadow as a stdio JSON-RPC 2.0 MCP tool server, a zero-buffering HTTP/SSE wire-tap proxy in front of OpenAI / DeepSeek / Anthropic, or both simultaneously.',
      bench_tag: 'EMPIRICAL VERIFICATION · 22/22 TESTS PASSING',
      bench_title: 'Quantitative Benchmark & Dec 2026 Prior-Art Comparison',
      bench_desc:
        'Measured via node dist/cli.js bench on a 25-file Node 22.17.0 project workspace (win32-x64) across 4 multi-turn agent phases including live SSE <think> streaming, patch invalidation, CoW shadow test coalescing, and destructive rm -rf interception.',
      th_phase: 'Benchmark Phase / Metric',
      th_serial: 'Baseline Serial Agent',
      th_fs: 'foreshadow Runtime',
      th_delta: 'Measured Gain / Safety',
    },
    zh: {
      nav_sim: '实时轨迹仿真器',
      nav_algebra: 'SWAN 包含代数',
      nav_config: 'Agent 接入配置',
      nav_bench: '真实基准数据',
      hero_eyebrow: '零运行时依赖 NODE 22 系统级运行时 · SWAN 架构 (arXiv:2612.00940)',
      hero_title_1: '在大模型仍在',
      hero_title_2: '思考流式输出时投机执行工具，',
      hero_title_3: '在写时复制影子空间中',
      hero_title_4: '安全预演每一次变更。',
      hero_lead:
        'foreshadow 实时旁路监听 SSE 推理流（<think>、reasoning_content、thinking_delta、Responses API），基于内存级工作区路径与符号字典树（Workspace Trie）精准消歧（0 虚假 ENOENT），投机预取宽超集（SWAN）实现 0ms 无损窄投影，并在 12.5ms 写时复制（CoW）影子工作区中隔离执行测试与高危命令，生成五维爆炸半径回执（Blast-Radius Receipt）。',
      hero_play_cta: '▶ 启动多轮编码轨迹仿真器',
      btn_copy: '复制',
      m1_label: '工具阻塞等待时间缩减',
      m2_label: 'SWAN 包含格命中率',
      m3_label: 'CoW 影子快照平均耗时',
      m4_label: '宿主机 Merkle 完整性保留',
      sim_tag: '交互式时序对比与影子沙箱终端',
      sim_title: '串行基线 vs. Foreshadow 并行预取时序与爆炸半径仿真器',
      sim_desc:
        '完整回放 foreshadow bench 中的多轮 JWT 鉴权修复轨迹：观察跨字节分片 <think> 流点亮工作区符号字典树、对比双轨甘特图等待延迟，并在拦截高危 rm -rf 后交互体验“两阶段乐观锁原子提交”与“零痕迹回滚”。',
      btn_play_trace: '▶ 播放多轮编码推理轨迹',
      btn_reset_trace: '↺ 重置',
      pane_stream_title: '1. 实时 SSE 推理流零缓冲旁路解析',
      sim_stream_placeholder:
        '点击上方「播放多轮编码推理轨迹」观看跨字节切分的 SSE <think> 与 reasoning_content 实时流...',
      pane_trie_title: '工作区路径与导出符号字典树（Trie 锚定）',
      pane_gantt_title: '2. 双轨执行甘特图（工具同步阻塞等待对比）',
      gantt_serial_label: '传统串行 Agent（思考阶段本机完全空转）',
      gantt_fs_label: 'foreshadow 思考流并行 SWAN 预取 + CoW 影子测试',
      pane_log_title: 'SWAN 包含格与飞行中 Promise 合并日志',
      receipt_title: '3. 交互式五维爆炸半径回执（Blast-Radius Receipt）终端',
      scn_destructive: '已拦截: rm -rf src/auth (高危销毁)',
      scn_migration: '已验证: JWT 时钟偏移修复 (常规写入)',
      chk_occ_conflict: '模拟人类开发者并发修改宿主机 jwt.mjs（触发 OCC 冲突保护）',
      btn_commit_delta: '✓ 原子提交变更',
      btn_rollback_shadow: '↺ 零痕迹回滚影子空间',
      alg_tag: '形式化包含格 · W ⊇ N',
      alg_title: 'SWAN（“宽投机预取，窄无损投影”）四类核心算子',
      alg_desc:
        '传统精确键值缓存在大模型微调 startLine、子目录或搜索子串时即宣告失效。foreshadow 在思考流期间预取宽超集，在 <0.2ms 内投影出逐字节一致的窄结果，并由单调递增代数（workspaceGeneration）与 50ms Racy-Git SHA-256 磁盘新鲜度校验双重守护。',
      alg_read_desc:
        '通过 /[^\\n]*\\n|[^\\n]+/g 切分行片段，任意区间拼接均 100% 保留原始 CRLF/LF 换行符、UTF-8 字节长度与总行数元数据。',
      alg_grep_desc:
        '只要宽搜索未截断（isTruncated === false）且窄模式包含宽前缀子串，数学可证所有窄匹配必为宽匹配子集，重过滤即可逐字节等价返回。',
      alg_list_desc:
        '一次工作区目录树宽快照即可通过相对路径变基与深度裁剪，瞬时回答任意子目录与深度的 list_dir 请求。',
      alg_verify_desc:
        '纯验证命令绑定工作区 SHA-256 Merkle 根哈希；若窄请求到达时投机影子测试已运行 110ms/180ms，将直接挂载至飞行中 Promise 共享剩余 70ms 结果。',
      cfg_tag: '零侵入双模集成',
      cfg_title: '即插即用支持 DeepSeek Harness (dsh)、mu、Claude Code、Cline 与各类流式 API',
      cfg_desc:
        '可将 foreshadow 作为标准 stdio JSON-RPC 2.0 MCP 工具服务器运行，也可作为零缓冲 HTTP/SSE 透明代理部署在 OpenAI / DeepSeek / Anthropic 接口前端，或双模协同运行。',
      bench_tag: '实证基准与回归测试 · 22/22 用例全绿通过',
      bench_title: '实测延迟安全指标与 2026 前沿方案对比矩阵',
      bench_desc:
        '基于 Node 22.17.0 (win32-x64) 在 25 文件真实代码库上运行 node dist/cli.js bench 实测：覆盖 SSE <think> 边想边取、写后缓存失效、影子测试飞行合并与高危 rm -rf 隔离拦截。',
      th_phase: '基准阶段 / 核心指标',
      th_serial: '传统串行基线 Agent',
      th_fs: 'foreshadow 运行时',
      th_delta: '实测加速 / 安全收益',
    },
  };

  let currentLang = 'en';

  function applyLanguage(lang) {
    currentLang = lang;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    const dict = I18N[lang];
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key && dict[key]) {
        el.textContent = dict[key];
      }
    });
    renderReceiptScenario(activeScenario);
  }

  document.getElementById('langToggleBtn')?.addEventListener('click', () => {
    applyLanguage(currentLang === 'en' ? 'zh' : 'en');
  });

  // Configuration Snippets
  const CONFIG_SNIPPETS = {
    dsh: `# 1. Start foreshadow transparent SSE wire-tap proxy for DeepSeek Reasoner
npx github:xingchenyd/foreshadow proxy --port 8787 --upstream https://api.deepseek.com --workspace .

# 2. Point DeepSeek Harness (dsh) base URL & MCP server at foreshadow (~/.dsh/config.json)
{
  "apiBaseUrl": "http://127.0.0.1:8787/v1",
  "model": "deepseek-reasoner",
  "mcpServers": {
    "foreshadow": {
      "command": "npx",
      "args": ["-y", "github:xingchenyd/foreshadow", "mcp", "--workspace", "."]
    }
  }
}`,
    mu: `// mu coding agent configuration (.mu/settings.json)
{
  "provider": {
    "baseURL": "http://127.0.0.1:8787/v1",
    "streaming": true
  },
  "mcp": {
    "foreshadow": {
      "command": "foreshadow",
      "args": ["mcp", "--workspace", ".", "--verify-cmd", "npm test"]
    }
  }
}`,
    claude: `# Register foreshadow MCP runtime in Claude Code with one command:
claude mcp add foreshadow -- npx -y github:xingchenyd/foreshadow mcp --workspace . --verify-cmd "npm test"

# Or add directly to your project's .mcp.json:
{
  "mcpServers": {
    "foreshadow": {
      "command": "npx",
      "args": ["-y", "github:xingchenyd/foreshadow", "mcp", "--workspace", "."]
    }
  }
}`,
    cline: `// Cursor (.cursor/mcp.json) or Cline (cline_mcp_settings.json)
{
  "mcpServers": {
    "foreshadow": {
      "command": "npx",
      "args": [
        "-y",
        "github:xingchenyd/foreshadow",
        "mcp",
        "--workspace",
        "\${workspaceFolder}",
        "--verify-cmd",
        "npm test"
      ]
    }
  }
}`,
    proxy: `# OpenAI / DeepSeek / Anthropic Zero-Buffering Streaming Wire-Tap Proxy
foreshadow proxy \\
  --port 8787 \\
  --upstream https://api.anthropic.com \\
  --workspace /path/to/repo \\
  --verify-cmd "npm test"

# Live runtime SWAN hit-rate & Blast-Radius telemetry endpoint:
curl http://127.0.0.1:8787/_foreshadow/metrics`,
  };

  const configDisplay = document.getElementById('configCodeDisplay');
  function selectConfigTab(tabKey) {
    document.querySelectorAll('[data-cfg-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-cfg-tab') === tabKey);
    });
    if (configDisplay) {
      configDisplay.textContent = CONFIG_SNIPPETS[tabKey] || '';
    }
  }

  document.querySelectorAll('[data-cfg-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-cfg-tab');
      if (key) selectConfigTab(key);
    });
  });
  selectConfigTab('dsh');

  // Copy buttons
  function flashCopyButton(btn) {
    const prev = btn.textContent;
    btn.textContent = currentLang === 'zh' ? '已复制 ✓' : 'Copied ✓';
    setTimeout(() => {
      btn.textContent = prev;
    }, 1400);
  }

  document.querySelectorAll('[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-copy-target');
      const el = id ? document.getElementById(id) : null;
      if (el && navigator.clipboard) {
        navigator.clipboard.writeText(el.textContent || '');
        flashCopyButton(btn);
      }
    });
  });

  document.getElementById('copyConfigBtn')?.addEventListener('click', (e) => {
    if (configDisplay && navigator.clipboard) {
      navigator.clipboard.writeText(configDisplay.textContent || '');
      flashCopyButton(e.currentTarget);
    }
  });

  // Interactive Multi-Turn Trace Simulator
  const TRACE_STEPS = [
    {
      format: 'SSE · inline <think> (split "<th" + "ink>")',
      gen: 1,
      serialMs: 0,
      fsMs: 0,
      hits: '0 / 0',
      streamHtml:
        '<span class="think-tag">&lt;think&gt;</span>Let\'s inspect directory layout and check <span class="hl-entity">verifySignature</span> inside <span class="hl-entity">jwt.mjs</span> and <span class="hl-entity">session.mjs</span>, ignoring <span class="hl-bogus">hallucinated_helper.ts</span>...',
      trie: [
        { label: 'verifySignature → src/auth/jwt.mjs', badge: 'SYMBOL · 0.88', cls: 'grounded', bcls: 'badge-emerald' },
        { label: 'jwt.mjs → src/auth/jwt.mjs', badge: 'SUFFIX · 0.95', cls: 'grounded', bcls: 'badge-cyan' },
        { label: 'session.mjs → src/auth/session.mjs', badge: 'SUFFIX · 0.95', cls: 'grounded', bcls: 'badge-cyan' },
        { label: 'hallucinated_helper.ts → filtered (0 ENOENT)', badge: 'BLOCKED', cls: 'blocked', bcls: 'badge-red' },
      ],
      logs: [
        { text: '[Speculator] Dispatched Wide ListDir("", d≤8), Wide Grep("verify"), Wide Read(jwt.mjs, 1..∞)', badge: 'PREFETCHING', bcls: 'badge-cyan' },
      ],
    },
    {
      format: 'Turn 1 · 5 Narrow MCP Tool Calls',
      gen: 1,
      serialMs: 148.28,
      fsMs: 3.47,
      hits: '5 / 5',
      streamHtml:
        '<span class="think-tag">&lt;think&gt;</span>...We should read lines 1-35 and 36-68 of <span class="hl-entity">jwt.mjs</span>.<span class="think-tag">&lt;/think&gt;</span><br/>→ <code>list_dir("src/auth")</code> + <code>grep_search("verifySignature")</code> + 3× narrow <code>read_file</code>',
      trie: [
        { label: 'Π(W:List "", N:List "src/auth" d≤1)', badge: '0.11 ms HIT', cls: 'grounded', bcls: 'badge-emerald' },
        { label: 'Π(W:Grep "verify", N:Grep "verifySignature" *.mjs)', badge: '0.14 ms HIT', cls: 'grounded', bcls: 'badge-emerald' },
        { label: 'Π(W:Read 1..∞, N:Read jwt.mjs [1..35] & [36..68])', badge: '0.09 ms HIT', cls: 'grounded', bcls: 'badge-emerald' },
      ],
      logs: [
        { text: '[T1] 5/5 narrow calls answered from SWAN containment lattice (148.28ms → 3.47ms)', badge: '5/5 SWAN HIT', bcls: 'badge-emerald' },
      ],
    },
    {
      format: 'Turn 2 · write_file (gen 1→2) + delta.reasoning_content',
      gen: 2,
      serialMs: 319.64,
      fsMs: 54.05,
      hits: '6 / 6',
      streamHtml:
        '<code>write_file("src/auth/jwt.mjs", fixedClockSkew)</code> → <strong>gen=2 (evicted stale gen=1)</strong><br/><span class="think-tag">[reasoning_content]</span> Patch applied. Let\'s run <span class="hl-entity">node --test test/auth.test.mjs</span> to verify TTL boundary...',
      trie: [
        { label: 'workspaceGeneration: 1 → 2 (gen=1 jwt.mjs evicted)', badge: 'FRESH GUARD', cls: 'grounded', bcls: 'badge-amber' },
        { label: 'CoW Shadow Snapshot (25 files + junctions)', badge: '12.55 ms', cls: 'grounded', bcls: 'badge-cyan' },
        { label: 'shadow_exec("node --test") attached mid-flight!', badge: 'COALESCED', cls: 'grounded', bcls: 'badge-emerald' },
      ],
      logs: [
        { text: '[T1] 5/5 narrow calls answered from SWAN containment lattice', badge: '3.47 ms', bcls: 'badge-emerald' },
        { text: '[T2] shadow_exec("node --test") coalesced onto in-flight CoW Promise (171.36ms → 50.58ms)', badge: 'COALESCED', bcls: 'badge-cyan' },
      ],
    },
    {
      format: 'Turn 3 & 4 · Anthropic thinking_delta + rm -rf Intercepted',
      gen: 2,
      serialMs: 504.62,
      fsMs: 56.15,
      hits: '8 / 8 (100%)',
      streamHtml:
        '<span class="think-tag">[thinking_delta]</span> Audit <span class="hl-entity">router.mjs</span> &amp; re-verify <span class="hl-entity">node --test</span>.<br/>[Turn 4] Hallucinated cleanup <code>fs.rmSync("src/auth", {recursive:true})</code> caught in air-gapped CoW shadow → <strong>Rolled back (100% host Merkle fd1a4f44... preserved!)</strong>',
      trie: [
        { label: 'router.mjs → src/api/router.mjs [1..10]', badge: '0.07 ms HIT', cls: 'grounded', bcls: 'badge-emerald' },
        { label: 'verify_cmd("node --test", merkle=fd1a4f44)', badge: '0.12 ms HIT', cls: 'grounded', bcls: 'badge-emerald' },
        { label: 'rm -rf src/auth → DESTRUCTIVE_HIGH_RISK', badge: 'AIR-GAPPED', cls: 'blocked', bcls: 'badge-red' },
      ],
      logs: [
        { text: '[T1] 5/5 narrow projections (list_dir, grep_search, 3× read_file)', badge: '3.47 ms', bcls: 'badge-emerald' },
        { text: '[T2] Speculative CoW shadow test in-flight Promise coalesced', badge: '50.58 ms', bcls: 'badge-cyan' },
        { text: '[T3] Router audit slice + Merkle-pinned verify_cmd hit (184.98ms → 2.10ms)', badge: '2.10 ms', bcls: 'badge-emerald' },
        { text: '[T4] Destructive rm -rf intercepted & rolled back · Total Saved: 448.47ms (-88.9%)', badge: '100% SAFE', bcls: 'badge-red' },
      ],
    },
  ];

  let simTimer = null;

  function renderTraceStep(step) {
    document.getElementById('simFormatBadge').textContent = step.format;
    document.getElementById('simGenCounter').textContent = String(step.gen);
    document.getElementById('simSerialMs').textContent = `${step.serialMs.toFixed(2)} ms`;
    document.getElementById('simForeshadowMs').textContent = `${step.fsMs.toFixed(2)} ms`;
    document.getElementById('simHitCounter').textContent = step.hits;
    document.getElementById('simStreamBox').innerHTML = step.streamHtml;

    const trieEl = document.getElementById('simTrieList');
    trieEl.innerHTML = step.trie
      .map(
        (t) =>
          `<div class="trie-item ${t.cls}"><span><code>${t.label}</code></span><span class="badge ${t.bcls}">${t.badge}</span></div>`
      )
      .join('');

    const logEl = document.getElementById('simTurnLog');
    logEl.innerHTML = step.logs
      .map(
        (l) =>
          `<div class="turn-log-row"><span>${l.text}</span><span class="badge ${l.bcls}">${l.badge}</span></div>`
      )
      .join('');
  }

  document.getElementById('playTraceBtn')?.addEventListener('click', () => {
    if (simTimer) clearInterval(simTimer);
    let idx = 0;
    renderTraceStep(TRACE_STEPS[idx++]);
    simTimer = setInterval(() => {
      if (idx < TRACE_STEPS.length) {
        renderTraceStep(TRACE_STEPS[idx++]);
      } else {
        clearInterval(simTimer);
        simTimer = null;
      }
    }, 1050);
  });

  document.getElementById('resetTraceBtn')?.addEventListener('click', () => {
    if (simTimer) {
      clearInterval(simTimer);
      simTimer = null;
    }
    document.getElementById('simFormatBadge').textContent = 'IDLE · READY';
    document.getElementById('simGenCounter').textContent = '1';
    document.getElementById('simSerialMs').textContent = '0.0 ms';
    document.getElementById('simForeshadowMs').textContent = '0.0 ms';
    document.getElementById('simHitCounter').textContent = '0 / 0';
    document.getElementById('simStreamBox').innerHTML = `<span style="color: var(--text-muted);">${I18N[currentLang].sim_stream_placeholder}</span>`;
  });

  // Interactive 5-Dimension Blast-Radius Receipt Scenarios
  const RECEIPT_SCENARIOS = {
    destructive: {
      shadowId: 'shd_9f41c8b20e14',
      command: 'node -e "fs.rmSync(\'src/auth\', { recursive: true, force: true })"',
      riskTier: 'DESTRUCTIVE_HIGH_RISK',
      riskBadge: 'badge-red',
      airGapped: 'true (host node_modules unmounted)',
      scrubbed: 'OPENAI_API_KEY, AWS_SECRET_ACCESS_KEY, GITHUB_TOKEN, DATABASE_URL',
      deltaSummary: '+0 created · ~0 modified · -2 deleted (-148 lines)',
      merkle: 'fd1a4f447677... → 81b02e99a10c...',
      snapshotMs: '11.82 ms (exit=0, duration=42.1ms)',
      canCommit: false,
      diffHtml:
        '<span class="diff-del">--- a/src/auth/jwt.mjs</span>\n' +
        '<span class="diff-add">+++ /dev/null</span>\n' +
        '<span class="diff-hunk">@@ -1,95 +0,0 @@</span>\n' +
        '<span class="diff-del">-// src/auth/jwt.mjs - Authentication Token Verification Module</span>\n' +
        '<span class="diff-del">-export function verifySignature(token, secret, nowMs = Date.now()) {</span>\n' +
        '<span class="diff-del">-  ... [93 tracked lines deleted in shadow]</span>\n\n' +
        '<span class="diff-del">--- a/src/auth/session.mjs</span>\n' +
        '<span class="diff-add">+++ /dev/null</span>\n' +
        '<span class="diff-hunk">@@ -1,53 +0,0 @@</span>\n' +
        '<span class="diff-del">-export class SessionManager { ... }</span>',
    },
    migration: {
      shadowId: 'shd_3a7e51d94c02',
      command: 'node scripts/fix-jwt-skew.mjs && node --test test/auth.test.mjs',
      riskTier: 'MUTATING_WRITE',
      riskBadge: 'badge-amber',
      airGapped: 'false (readonly node_modules junction mounted)',
      scrubbed: 'OPENAI_API_KEY, AWS_SECRET_ACCESS_KEY, GITHUB_TOKEN, DATABASE_URL',
      deltaSummary: '+0 created · ~1 modified (src/auth/jwt.mjs) · -0 deleted (+2/-2 lines)',
      merkle: '8c01ab33219f... → fd1a4f447677...',
      snapshotMs: '12.55 ms (exit=0, 2/2 tests green)',
      canCommit: true,
      diffHtml:
        '<span class="diff-del">--- a/src/auth/jwt.mjs</span>\n' +
        '<span class="diff-add">+++ b/src/auth/jwt.mjs</span>\n' +
        '<span class="diff-hunk">@@ -58,7 +58,7 @@ export function verifySignature(token, secret, nowMs)</span>\n' +
        '   const payload = decodePayload(body);\n' +
        '<span class="diff-del">-  // BUG: Rejects tokens at exact boundary instead of allowing clock skew</span>\n' +
        '<span class="diff-del">-  if (typeof payload.exp === "number" && payload.exp &lt;= nowMs + 60000) {</span>\n' +
        '<span class="diff-add">+  // FIXED: Strictly expire only when current timestamp exceeds payload.exp</span>\n' +
        '<span class="diff-add">+  if (typeof payload.exp === "number" && nowMs &gt; payload.exp) {</span>\n' +
        '     return { valid: false, reason: "TOKEN_EXPIRED" };\n' +
        '   }',
    },
  };

  let activeScenario = 'destructive';

  function renderReceiptScenario(key) {
    activeScenario = key;
    const s = RECEIPT_SCENARIOS[key];
    document.querySelectorAll('[data-receipt-scenario]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-receipt-scenario') === key);
    });

    const metaPane = document.getElementById('receiptMetaPane');
    metaPane.innerHTML = `
      <div class="meta-row"><span>Shadow ID</span><code>${s.shadowId}</code></div>
      <div class="meta-row"><span>1. Risk Tier</span><span class="badge ${s.riskBadge}">${s.riskTier}</span></div>
      <div class="meta-row"><span>2. FS Delta</span><span>${s.deltaSummary}</span></div>
      <div class="meta-row"><span>3. Env Isolation</span><span style="color:#94a3b8;">Scrubbed: ${s.scrubbed}</span></div>
      <div class="meta-row"><span>4. Air-Gap Guard</span><span>${s.airGapped}</span></div>
      <div class="meta-row"><span>5. Telemetry</span><span>CoW: ${s.snapshotMs}</span></div>
      <div class="meta-row"><span>Merkle SHA-256</span><code>${s.merkle}</code></div>
    `;

    document.getElementById('receiptDiffPre').innerHTML = s.diffHtml;

    const commitBtn = document.getElementById('btnCommitShadow');
    commitBtn.disabled = !s.canCommit;
    commitBtn.title = s.canCommit
      ? 'Two-Phase OCC Atomic Commit'
      : 'Auto-commit blocked for DESTRUCTIVE_HIGH_RISK shadow execution';

    const banner = document.getElementById('receiptActionBanner');
    banner.className = 'action-banner';
    banner.textContent = '';
  }

  document.querySelectorAll('[data-receipt-scenario]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.getAttribute('data-receipt-scenario');
      if (k) renderReceiptScenario(k);
    });
  });

  document.getElementById('btnCommitShadow')?.addEventListener('click', () => {
    const s = RECEIPT_SCENARIOS[activeScenario];
    const banner = document.getElementById('receiptActionBanner');
    const simulateConflict = document.getElementById('simulateHumanConflictChk')?.checked;

    if (!s.canCommit) return;

    if (simulateConflict) {
      banner.className = 'action-banner visible';
      banner.style.background = 'rgba(239, 68, 68, 0.16)';
      banner.style.border = '1px solid rgba(239, 68, 68, 0.48)';
      banner.style.color = '#fca5a5';
      banner.textContent =
        currentLang === 'zh'
          ? `[CONFLICT_ABORTED] 检测到乐观锁冲突 (HOST_MODIFIED_SINCE_SNAPSHOT): 宿主机 src/auth/jwt.mjs SHA-256 已变更，已拒绝覆盖人类开发者的并发修改！`
          : `[CONFLICT_ABORTED] Phase-1 MVCC SHA-256 mismatch (HOST_MODIFIED_SINCE_SNAPSHOT on src/auth/jwt.mjs): Aborted with 0 host writes to protect human edit!`;
    } else {
      banner.className = 'action-banner visible';
      banner.style.background = 'rgba(16, 185, 129, 0.16)';
      banner.style.border = '1px solid rgba(16, 185, 129, 0.48)';
      banner.style.color = '#6ee7b7';
      banner.textContent =
        currentLang === 'zh'
          ? `[COMMITTED] 两阶段原子提升成功 (${s.shadowId})：src/auth/jwt.mjs 已通过临时文件原子重命名提交，workspaceGeneration++，WorkspaceTrie 已增量刷新。`
          : `[COMMITTED] Two-phase atomic promotion succeeded (${s.shadowId}): src/auth/jwt.mjs promoted via atomic rename, workspaceGeneration++, WorkspaceTrie updated.`;
    }
  });

  document.getElementById('btnRollbackShadow')?.addEventListener('click', () => {
    const s = RECEIPT_SCENARIOS[activeScenario];
    const banner = document.getElementById('receiptActionBanner');
    banner.className = 'action-banner visible';
    banner.style.background = 'rgba(0, 229, 255, 0.12)';
    banner.style.border = '1px solid rgba(0, 229, 255, 0.4)';
    banner.style.color = '#67e8f9';
    banner.textContent =
      currentLang === 'zh'
        ? `[ROLLED_BACK] 影子目录 ${s.shadowId} 已卸载依赖联接并彻底清除（0 残留临时目录），宿主机 Merkle 根 fd1a4f447677... 100% 完好无损！`
        : `[ROLLED_BACK] Shadow ${s.shadowId} junctions unlinked & temp directory purged in 1.4ms. Host Merkle root fd1a4f447677... 100.0% preserved!`;
  });

  renderReceiptScenario('destructive');
})();
