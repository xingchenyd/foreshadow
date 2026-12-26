'use strict';

const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { DEFAULT_PREFETCH, validPrefetch, directArgs } = require('./prefetch.cjs');

const TOOLS = ['read_file', 'list_dir', 'grep_search'];
const SOURCES = ['direct_execution', 'swan_completed_hit', 'swan_inflight_coalesced'];
const NOTICE = '当前会话不批准额外权限，Codex 的请求已拒绝。';
const HINT = 'Prefer the foreshadow MCP tools read_file, list_dir and grep_search for inspecting project files. Use narrow line ranges for large files and reuse prior results when unchanged. Follow the user’s instructions and project rules.';
const validCount = n => Number.isSafeInteger(n) && n >= 0;

// Probe the official Windows sandbox on an empty directory. Managed policy
// still applies. The override only lives for this app-server process.
async function supportsMxc(binary, cwd) {
  try {
    const { stdout } = await promisify(execFile)(binary, [
      '-c','windows.sandbox=mxc','sandbox','--include-managed-config',
      '--permission-profile',':workspace','--','cmd.exe','/d','/c','echo','MXC_OK',
    ], { cwd, timeout: 6500, windowsHide: true, maxBuffer: 65536 });
    return stdout.trim() === 'MXC_OK';
  } catch { return false; }
}
const denied = {
  'item/commandExecution/requestApproval': { decision: 'decline' },
  'item/fileChange/requestApproval': { decision: 'decline' },
  'item/permissions/requestApproval': { permissions: {}, scope: 'turn' },
  'mcpServer/elicitation/request': { action: 'decline' },
  'item/tool/requestUserInput': { answers: {} },
  execCommandApproval: { decision: 'abort' },
  applyPatchApproval: { decision: 'abort' },
};

function publicError(method, error) {
  // Never forward server stderr, raw RPC details, history or provider payloads.
  const info = error?.codexErrorInfo;
  if (info === 'usageLimitExceeded' || info === 'rateLimitExceeded') return '已达到 Codex 用量或速率限制。';
  if (info === 'contextWindowExceeded') return '会话上下文已满，请开始新会话。';
  if (info === 'unauthorized' || info === 'notLoggedIn') return '请先在官方 Codex CLI 登录，再重新连接。';
  const code = Number.isInteger(error?.code) ? ' (' + error.code + ')' : '';
  return 'Codex 未能完成 ' + method + code + '。请检查官方客户端的登录、模型权限和工作区设置。';
}

function visiblePath(cwd, name) {
  if (typeof name !== 'string' || !name) return '.';
  const rel = path.relative(cwd, path.resolve(cwd, name));
  if (path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep)) return '工作区外';
  return (rel || '.').replaceAll('\\', '/').replace(/[\x00-\x1f]/g, '').slice(0, 240);
}

// Finder and Start Menu launches can have a different PATH. Both network paths
// and the Windows package lookup must stay off Electron's event loop.
async function findCodex(env=process.env,execute=promisify(execFile)) {
  const win = process.platform === 'win32';
  const usable = async file => {
    if(!file||!path.isAbsolute(file))return false;
    try {
      if(!win)await fs.promises.access(file,fs.constants.X_OK);
      return (await fs.promises.stat(file)).isFile();
    }catch{return false;}
  };
  if (env.FORESHADOW_CODEX_PATH) {
    if (await usable(env.FORESHADOW_CODEX_PATH)) return env.FORESHADOW_CODEX_PATH;
    throw new Error('请检查 FORESHADOW_CODEX_PATH 指定的程序路径。');
  }
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir,win ? 'codex.exe' : 'codex');
    if (await usable(candidate)) return candidate;
  }
  if(process.platform==='darwin')for(const apps of ['/Applications',path.join(os.homedir(),'Applications')]){
    const candidate=path.join(apps,'Codex.app','Contents','Resources','codex');
    if(await usable(candidate))return candidate;
  }
  if (win) {
    // Desktop shortcuts may not inherit the extra PATH entry of the Codex terminal.
    const powershell = path.join(env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    try {
      const {stdout} = await execute(powershell, ['-NoProfile','-NonInteractive','-Command',
        '(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'],
        {encoding:'utf8', windowsHide:true,timeout:6000});
      const root=stdout.trim();
      const candidate = path.join(root,'app','resources','codex.exe');
      if (await usable(candidate)) return candidate;
    } catch { /* The Microsoft Store app is optional. */ }
  }
  throw new Error('未找到 Codex。请安装官方客户端，或设置 FORESHADOW_CODEX_PATH 后重新启动。');
}

class CodexSession {
  constructor({ codexPath, nodePath, cliPath, nodeEnv = process.versions.electron ? {ELECTRON_RUN_AS_NODE:'1'} : {}, emit = () => {},
    spawnImpl = spawn, probeWindows = process.platform === 'win32' ? supportsMxc : null,
    requestTimeout = 45_000, turnTimeout = 600_000 }) {
    if (![codexPath, nodePath, cliPath].every(p => typeof p === 'string' && path.isAbsolute(p))) {
      throw new Error('Codex、Node 和 Foreshadow 需要绝对路径。');
    }
    if (!nodeEnv || typeof nodeEnv !== 'object' || Array.isArray(nodeEnv) ||
        !Object.values(nodeEnv).every(v => typeof v === 'string')) throw new Error('无效的 MCP 启动环境。');
    Object.assign(this, { codexPath, nodePath, cliPath, nodeEnv: { ...nodeEnv }, emit,
      spawnImpl, probeWindows, requestTimeout, turnTimeout });
    this.pending = new Map();
    this.seq = 0;
    this.closed = false;
    this.ready = false;
    this.starting = false;
    this.active = null;
    this.threadId = null;
  }

  async connect() {
    if (this.closed || this.child) throw new Error('请新建一个 Codex 连接。');
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foreshadow-agent-'));
    try {
      const args = ['app-server', '--listen', 'stdio://'];
      if (this.probeWindows && await this.probeWindows(this.codexPath, this.dir)) {
        args.unshift('-c', 'windows.sandbox=mxc');
      }
      if (this.closed) throw new Error('Codex 连接已关闭。');
      const child = this.child = this.spawnImpl(this.codexPath, args, {
        cwd: this.dir, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      });
      this.exited = new Promise(resolve => child.once('close', resolve));
      child.on('error', () => this._fatal('无法启动官方 Codex CLI。'));
      child.on('exit', () => this._fatal('Codex 服务意外退出，请重新连接。'));
      child.stdin.on('error', () => this._fatal('Codex 输入连接已断开。'));
      child.stdout.on('error', () => this._fatal('Codex 输出连接已断开。'));
      this.lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      this.lines.on('line', line => {
        let frame;
        try { frame = JSON.parse(line); } catch { return; }
        if (!frame || typeof frame !== 'object' || this.closed) return;
        try { this._frame(frame); }
        catch { this._fatal('Codex 返回了无法处理的消息，连接已关闭。'); }
      });
      this.lines.on('close', () => this._fatal('Codex 服务已断开，请重新连接。'));
      const init = await this._rpc('initialize', {
        clientInfo: { name: 'foreshadow_agent', title: 'Foreshadow Agent', version: require('./package.json').version },
        capabilities: { experimentalApi: true },
      });
      this._write({ method: 'initialized', params: {} });
      const version = /\/(\d+\.\d+\.\d+[\w.-]*)/.exec(init?.userAgent ?? '')?.[1] ?? '';
      const auth = (await this._rpc('account/read', { refreshToken: false }))?.account?.type;
      const known = ['chatgpt', 'apiKey', 'amazonBedrock', 'gcp'].includes(auth);
      const models = [];
      if (known) {
        try {
          const list = await this._rpc('model/list', { includeHidden: false, limit: 100 });
          for (const option of list?.data ?? []) {
            const id = option?.model || option?.id;
            if (option?.hidden || typeof id !== 'string' || !id || models.some(m => m.id === id)) continue;
            const efforts=Array.isArray(option.supportedReasoningEfforts)
              ? option.supportedReasoningEfforts.map(e=>e?.reasoningEffort)
                .filter(e=>['none','minimal','low','medium','high','xhigh','max','ultra','persistent'].includes(e)) : [];
            models.push({ id, name: typeof option.displayName === 'string' ? option.displayName : id,
              ...(efforts.length?{efforts}:{} )});
          }
        } catch (err) {
          if (this.closed) throw err;
          this.emit({ type: 'notice', text: '暂时无法获取模型列表，可以使用 Codex 默认模型。' });
        }
      }
      // Older app-servers accept dynamic functions but may reject a
      // namespace for deferred tools. Only use the tested wire shape.
      const [major,minor]=version.split('.').map(Number);
      this.lazyTables=major>0||major===0&&minor>=178;
      this.ready = known;
      this.catalog=models;
      return { ready: known, auth: known ? auth : '', models, version };
    } catch (err) {
      await this.close();
      throw err;
    }
  }

  async start({ cwd, model = '', effort = '', mode = 'read-only', prefetch = DEFAULT_PREFETCH, taskType = 'auto', gitHistory = false, servers = [], habits, taskPaths, tabular=false }) {
    if (!this.ready || this.closed) throw new Error('请先登录并连接 Codex。');
    if (this.starting || this.active) throw new Error('当前会话仍在运行。');
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error('请选择有效的项目目录。');
    }
    if (!['read-only', 'workspace-write'].includes(mode) || !validPrefetch(prefetch, taskType, gitHistory) ||
        typeof model !== 'string') throw new Error('无效的会话设置。');
    if(effort&&!this.catalog?.find(m=>m.id===model)?.efforts?.includes(effort))
      throw new Error('该模型未报告所选推理强度。请重新检测模型。');
    this.starting = true;
    let id;
    try {
      if (mode === 'workspace-write' && this.probeWindows) {
        const readiness = await this._rpc('windowsSandbox/readiness');
        if (readiness?.status !== 'ready') {
          throw new Error('Windows 沙箱尚未就绪。请在官方 Codex 中完成沙箱安装或更新，或改用只读模式。');
        }
      }
      if (this.threadId) {
        const previous = this.threadId;
        this.threadId = null;
        await this._rpc('thread/unsubscribe', { threadId: previous });
      }
      const extras = Object.fromEntries(servers.filter(s => s.enabled).map(s => [s.name, {
        command:s.command, args:s.args, enabled:true, required:false, startup_timeout_sec:12
      }]));
      const table=require('./table-tool.cjs').spec;
      const lazy=!tabular&&this.lazyTables;
      const tableTools=tabular?[table]:lazy?[{type:'namespace',name:'foreshadow_tables',description:'Read-only attachment tables',
        tools:[{...table,deferLoading:true}]}]:[];
      const result = await this._rpc('thread/start', {
        cwd, ephemeral: true, sandbox: mode, approvalPolicy: 'never',
        ...(model.trim() ? { model: model.trim() } : {}),
        developerInstructions: HINT,
        dynamicTools: [require('./deliverables.cjs').materialTool,require('./browser.cjs').browserTool,...tableTools],
        // This client only needs local project tools. Limit pre-approval to the
        // three read-only operations of the bundled direct server in this thread.
        config: { ...(effort?{model_reasoning_effort:effort}:{}), features: { apps: false, plugins: false }, mcp_servers: { ...extras, foreshadow: {
          command: this.nodePath,
          args: directArgs(this.cliPath, cwd, prefetch, taskType, gitHistory),
          env: { ...this.nodeEnv, ...(habits?{FORESHADOW_HABITS:habits}:{}),
            ...(prefetch==='adaptive'&&taskPaths?.length?{FORESHADOW_SOURCE_HINTS:JSON.stringify(taskPaths)}:{}) }, enabled: true, required: true, startup_timeout_sec: 20,
          enabled_tools: [...TOOLS],
          tools: Object.fromEntries(TOOLS.map(name => [name, { approval_mode: 'approve' }])),
        } } },
      });
      id = result?.thread?.id;
      if (!id) throw new Error('Codex 没有返回会话标识。');
      if(effort && (result.reasoningEffort!==effort || result.model!==model))
        throw new Error('Codex 未确认所选模型与推理强度，已停止发送。');
      this.effort=effort;
      const expected = mode === 'read-only' ? 'readOnly' : 'workspaceWrite';
      if (result.sandbox?.type !== expected || result.sandbox.networkAccess || result.approvalPolicy !== 'never') {
        throw new Error('Codex 未应用所选工作区权限。请核对官方沙箱设置，或改用只读模式。');
      }
      const status = await this._rpc('mcpServerStatus/list', { threadId: id, serverName: 'foreshadow' });
      const server = status?.data?.find(entry => entry.name === 'foreshadow');
      const tools = Object.keys(server?.tools ?? {});
      if (server?.httpUrl || tools.length !== TOOLS.length || !TOOLS.every(t => tools.includes(t))) {
        throw new Error('Foreshadow 本地只读工具未就绪，请检查 Node 和工具安装。');
      }
      this.tablesAvailable=!!tableTools.length;
      this.tableNamespace=lazy?'foreshadow_tables':null;
      this.threadId = id;
      this.cwd = cwd;
      this.mode = mode;
      this.lastTotal = null;
      return { model: result.model || model, mode, tools: [...TOOLS], ...(effort?{effort:result.reasoningEffort}:{}) };
    } catch (err) {
      if (id && !this.closed) await this._rpc('thread/unsubscribe', { threadId: id }, 3000).catch(() => {});
      throw err;
    } finally {
      this.starting = false;
    }
  }

  async send(text,{pictures=[],readMaterial,queryTable,finalOnly=false,browsePage}={}) {
    if (!this.threadId || this.closed || this.starting) throw new Error('请先打开项目会话。');
    if (this.active) throw new Error('上一轮仍在运行。');
    if (typeof text !== 'string' || !text.trim()) throw new Error('请输入消息。');
    const sandboxPolicy = this.mode === 'workspace-write'
      ? { type: 'workspaceWrite', writableRoots: [this.cwd], networkAccess: false, excludeSlashTmp: true, excludeTmpdirEnvVar: true }
      : { type: 'readOnly', networkAccess: false };
    return new Promise((resolve, reject) => {
      const active = this.active = {
        resolve, reject, pending: [], messages: new Map(), text: '',readMaterial,queryTable,finalOnly,browsePage,
        timer: setTimeout(() => this._fatal('Codex 回合超时，连接已关闭。'), this.turnTimeout),
      };
      this._rpc('turn/start', {
        threadId: this.threadId, cwd: this.cwd, input: [{ type: 'text', text },...pictures.map(url=>({type:'image',url}))], approvalPolicy: 'never', sandboxPolicy,
        serviceTierForTurn: 'default', ...(this.effort?{effort:this.effort}:{}),
      }).then(({ turn }) => {
        if (this.active !== active) return;
        if (!turn?.id) return this._fatal('Codex 没有返回回合标识。');
        active.id = turn.id;
        for (const event of active.pending.splice(0)) this._event(event);
        if (this.active !== active) return;
        if (turn.status && turn.status !== 'inProgress') this._complete(turn);
        else if (active.cancel) void this.stop();
        else this.emit({type:'steer-ready'});
      }).catch(error => {
        if (this.active === active) this._finish(error);
      });
    });
  }

  get canSteer() {
    return Boolean(this.active?.id && !this.active.cancel && !this.closed && this.threadId && !this.noSteering);
  }

  async steer(text) {
    if (!this.canSteer || typeof text!=='string' || !text.trim() || text.length>12000) {
      throw new Error('Codex 当前无法接收补充指示。');
    }
    // The official app-server checks the turn precondition atomically.
    // Never retry an ambiguous acknowledgement against a newer turn.
    const expectedTurnId = this.active.id;
    const reply = await this._rpc('turn/steer', {
      threadId: this.threadId, expectedTurnId, input: [{type:'text', text, text_elements:[]}]
    }, Math.min(this.requestTimeout, 10000));
    if (reply?.turnId!==expectedTurnId) throw new Error('Codex 未确认本轮指示。');
  }

  async stop() {
    const active = this.active;
    if (!active || this.closed) return;
    active.cancel = true;
    if (!active.id || active.interrupting) return;
    active.interrupting = true;
    try {
      await this._rpc('turn/interrupt', { threadId: this.threadId, turnId: active.id }, 5000);
      if (this.active === active) {
        clearTimeout(active.timer);
        active.timer = setTimeout(() => this._fatal('Codex 未确认停止，连接已关闭。'), 10_000);
      }
    } catch {
      if (this.active === active) this._fatal('Codex 未能停止当前回合，连接已关闭。');
    }
  }

  _write(frame) {
    if (this.closed || !this.child?.stdin.writable) throw new Error('Codex 连接不可用。');
    this.child.stdin.write(JSON.stringify(frame) + '\n');
  }

  _rpc(method, params, timeout = this.requestTimeout) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const message = 'Codex 请求超时 (' + method + ')。';
        reject(new Error(message));
        if (method !== 'model/list' && method !== 'thread/unsubscribe' && method !== 'turn/steer') this._fatal(message);
      }, timeout);
      this.pending.set(id, { method, timer, resolve, reject });
      try { this._write({ id, method, params }); }
      catch (err) { this.pending.delete(id); clearTimeout(timer); reject(err); }
    });
  }

  _frame(frame) {
    if (frame.method && frame.id != null) {
      if(frame.method==='item/tool/call' && frame.params?.tool==='browse_page'){
        const p=frame.params, job=this.active;
        const current=()=>job?.id && job.id===p.turnId && p.threadId===this.threadId && !job.cancel && job===this.active;
        const respond=(success,text)=>{
          if(this.closed)return;
          if(!current())success=false;
          if(current())this.emit({type:'tool',id:p.callId,name:'browse_page',detail:'Browser',status:success?'done':'error'});
          this._write({id:frame.id,result:{success,contentItems:[{type:'inputText',text:success?String(text).slice(0,9000):'Page not shared or no longer available. Stop browsing.'}]}});
        };
        if(!current()||!job.browsePage){respond(false);return;}
        this.emit({type:'tool',id:p.callId,name:'browse_page',detail:'Browser',status:'running'});
        Promise.resolve().then(()=>job.browsePage(p.arguments)).then(text=>respond(true,text),()=>respond(false)).catch(()=>{});
        return;
      }
      if(frame.method==='item/tool/call'&&frame.params?.tool==='query_table'){
        const p=frame.params,job=this.active;
        let success=false,text='No table is available on this turn.';
        if(this.tablesAvailable&&(p.namespace??null)===this.tableNamespace&&job?.queryTable&&job.id&&
          job.id===p.turnId&&p.threadId===this.threadId&&!job.cancel){
          try{text=job.queryTable(p.arguments);success=true;}
          catch(e){text=require('./table-tool.cjs').failure(e);}
          this.emit({type:'tool',id:p.callId,name:'query_table',detail:success?p.arguments.id+' · '+p.arguments.action:'',
            status:success?'done':'error'});
        }
        this._write({id:frame.id,result:{success,contentItems:[{type:'inputText',text}]}});
        return;
      }
      if(frame.method==='item/tool/call' && frame.params?.tool==='read_material') {
        const p=frame.params;
        const job=this.active;
        let success=false, text='Material unavailable for this turn.';
        if(job?.readMaterial && job.id && job.id===p.turnId && p.threadId===this.threadId && !job.cancel){
          try {text=job.readMaterial(p.arguments); success=true;} catch {text='Invalid material id, range, or read budget.';}
          this.emit({type:'tool',id:p.callId,name:'read_material',detail:success?p.arguments.id+' · '+(p.arguments.offset||0):'',status:success?'done':'error'});
        }
        this._write({id:frame.id,result:{success,contentItems:[{type:'inputText',text}]}});
        return;
      }
      const result = Object.hasOwn(denied, frame.method) ? denied[frame.method] : null;
      this._write(result ? { id: frame.id, result } : {
        id: frame.id, error: { code: -32601, message: 'Interactive request not supported' },
      });
      if (this.active && frame.params?.threadId === this.threadId) this.emit({ type: 'notice', text: NOTICE });
    } else if (frame.method) {
      this._event(frame);
    } else {
      const waiter = this.pending.get(frame.id);
      if (!waiter) return;
      this.pending.delete(frame.id);
      clearTimeout(waiter.timer);
      if (waiter.method==='turn/steer' && frame.error?.code===-32601) this.noSteering=true;
      if (frame.error) waiter.reject(new Error(publicError(waiter.method, frame.error)));
      else waiter.resolve(frame.result);
    }
  }

  _event({ method, params: p }) {
    const turn = this.active;
    if (!turn || p?.threadId !== this.threadId) return;
    if (!['item/started','item/completed','item/agentMessage/delta','thread/tokenUsage/updated','turn/completed','turn/plan/updated','error'].includes(method)) return;
    if (method.startsWith('item/') && p.item &&
        !['agentMessage', 'mcpToolCall', 'commandExecution', 'fileChange'].includes(p.item.type)) return;
    if (!turn.id) {
      // The CLI can emit notifications before the response to turn/start.
      if (turn.pending.length < 1024) turn.pending.push({ method, params: p });
      return;
    }
    if ((method === 'turn/completed' ? p.turn?.id : p.turnId) !== turn.id) return;
    if (method === 'turn/completed') return this._complete(p.turn);
    if (method==='turn/plan/updated' && Array.isArray(p.plan)) return this.emit({type:'plan',steps:p.plan});
    if (method === 'thread/tokenUsage/updated') return this._usage(p.tokenUsage);
    if (method === 'error') {
      if (p.willRetry) this.emit({ type: 'notice', text: 'Codex 正在重试。' });
      else turn.error = new Error(publicError('turn', p.error));
      return;
    }
    if (method === 'item/agentMessage/delta') return this._message(p.itemId, p.delta, false);
    const item = p.item;
    if (!item) return;
    if (item.type === 'agentMessage') {
      if (method === 'item/completed') this._message(item.id, item.text, true);
    } else {
      this._tool(item, method === 'item/started');
    }
  }

  _message(id, text, complete) {
    if (!id || typeof text !== 'string' || !text) return;
    const messages = this.active.messages;
    const prior = messages.get(id) ?? '';
    const suffix = complete ? (text.startsWith(prior) ? text.slice(prior.length) : '') : text;
    const separator = !messages.has(id) && messages.size ? '\n\n' : '';
    if (!suffix) return;
    messages.set(id, prior + suffix);
    const chunk = separator + suffix;
    this.active.text += chunk;
    this.emit({ type: 'delta', text: chunk });
  }

  _tool(item, running) {
    const event = {
      type: 'tool', id: item.id,
      status: running ? 'running' : item.error || item.result?.isError===true || ['failed', 'declined'].includes(item.status) ? 'error' : 'done',
    };
    if (item.type === 'mcpToolCall' && item.server === 'foreshadow' && TOOLS.includes(item.tool)) {
      event.name = item.tool;
      event.detail = visiblePath(this.cwd, item.arguments?.path);
      if(!running&&item.result?.content?.length)
        Object.defineProperty(event,'resultKey',{value:require('./execution.cjs').resultKey(item.arguments,item.result.content)});
      const meta = item.result?.structuredContent;
      if (SOURCES.includes(meta?.source)) event.source = meta.source;
      if (meta?.prediction) event.prediction = meta.prediction;
      if (Number.isFinite(meta?.waitMs) && meta.waitMs >= 0) event.waitMs = meta.waitMs;
    } else if (item.type === 'commandExecution') {
      event.name = 'command';
      event.detail = validCount(item.exitCode) ? '退出码 ' + item.exitCode : '本地命令';
    } else if (item.type === 'fileChange') {
      event.name = 'fileChange';
      event.detail = visiblePath(this.cwd, item.changes?.[0]?.path);
    } else {
      event.name = 'mcp';
      event.detail = '其他 MCP 工具';
    }
    this.emit(event);
  }

  _usage(usage) {
    // Official app-server totals are cumulative across calls and turns in one thread.
    // Emit adjacent differences so the renderer can add events from all providers.
    const now = usage?.total;
    if (!validCount(now?.inputTokens) || !validCount(now?.outputTokens)) return;
    const prev = this.lastTotal;
    const current = {
      inputTokens: now.inputTokens,
      outputTokens: now.outputTokens,
      cachedInputTokens: validCount(now.cachedInputTokens) ? now.cachedInputTokens : undefined,
    };
    if (prev && Object.keys(current).every(key => current[key] === prev[key])) return;
    const reset = prev && (current.inputTokens < prev.inputTokens || current.outputTokens < prev.outputTokens);
    this.lastTotal = current;
    const delta = key => {
      if (!prev) return current[key];
      if (reset) return validCount(usage.last?.[key]) ? usage.last[key] : current[key];
      return validCount(prev[key]) ? current[key] - prev[key] : undefined;
    };
    const event = { type: 'usage', input: delta('inputTokens'), output: delta('outputTokens') };
    const cached = delta('cachedInputTokens');
    if (validCount(current.cachedInputTokens) && validCount(cached) && cached <= event.input) event.cached = cached;
    this.emit(event);
  }

  _complete(turn) {
    if (turn.status === 'failed') return this._finish(this.active.error ?? new Error(publicError('turn', turn.error)));
    if (!['completed', 'interrupted'].includes(turn.status)) return this._finish(new Error('未知的 Codex 回合状态。'));
    for (const item of turn.items ?? []) {
      if (item.type === 'agentMessage') this._message(item.id, item.text, true);
    }
    this._finish(null, turn.status);
  }

  _finish(error, status) {
    const state = this.active;
    if (!state) return;
    this.active = null;
    clearTimeout(state.timer);
    if (error) state.reject(error);
    else state.resolve({ text: state.text, status, ...(state.finalOnly?{finalText:[...state.messages.values()].at(-1)}:{}) });
  }

  _fatal(text) {
    if (this.closed) return;
    this._finish(new Error(text));
    void this.close();
    this.emit({ type: 'fatal', text });
  }

  close() {
    if (this.closed) return this.closing;
    if (this.active?.id && !this.active.interrupting && this.child?.stdin.writable) {
      this._write({ id: ++this.seq, method: 'turn/interrupt', params: { threadId: this.threadId, turnId: this.active.id } });
    }
    this.closed = true;
    this.ready = false;
    this._finish(null, 'interrupted');
    for (const { timer, reject } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error('Codex 连接已关闭。'));
    }
    this.pending.clear();
    this.closing = (async () => {
      if (this.child) {
        this.child.stdin.end();
        const kill = setTimeout(() => this.child.kill(), 2500);
        await this.exited;
        clearTimeout(kill);
        this.lines.close();
      }
      if (this.dir) await fs.promises.rmdir(this.dir).catch(() => {});
    })();
    return this.closing;
  }
}

module.exports = { CodexSession, findCodex };
