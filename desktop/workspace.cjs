'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { runDemo } = require('./demo.cjs');
const { beginReview } = require('./review.cjs');

const MAX_TASKS = 40;
const MAX_MESSAGES = 240;
const MAX_TEXT = 200000;
const disconnected = () => ({ ready:false, auth:'', models:[], version:'', error:'' });

function loadHistory(file) {
  if (!fs.existsSync(file)) return {cwd:'',tasks:[]};
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(data.tasks) || data.tasks.some(t => !t.id || !Array.isArray(t.messages))) {
    throw new Error('本地记录格式不正确。');
  }
  for (const task of data.tasks) {
    if (task.status === 'running') task.status = 'interrupted';
    for (const m of task.messages) if (m.status === 'running') m.status = 'error';
  }
  return {cwd: typeof data.cwd === 'string' ? data.cwd : '', tasks:data.tasks.slice(0,MAX_TASKS)};
}

function shortError(error, secret) {
  let message = String(error?.message || error || '操作未完成。');
  if (secret) message = message.replaceAll(secret, '[已隐藏]');
  return message.slice(0, 680);
}

class Workspace {
  constructor({ historyFile, runtimeDir, update, createCodex, createApi, validateApi, demo=runDemo }) {
    this.file = historyFile;
    this.runtimeDir = runtimeDir;
    this.update = update;
    this.createCodex = createCodex;
    this.createApi = createApi;
    this.validateApi = validateApi;
    this.runDemo = demo;
    this.history = loadHistory(historyFile);
    this.connection = {...disconnected(),checking:true};
    this.api = null;
    this.codex = null;
    this.remote = null;
    this.activeId = null;
    this.liveId = null;
    this.pending = null;
    this.review = null;
    this.resolving = null;
    this.connecting = null;
    this.closed = false;
  }

  get current() { return this.history.tasks.find(t => t.id === this.activeId); }
  get reviewPending() {
    return this.review?.snapshot.state().files.some(f => f.status === 'pending') ? this.review.taskId : null;
  }
  getState() {
    const t = this.current;
    return {
      cwd: t?.provider === 'local' ? this.history.cwd : t?.cwd || this.history.cwd,
      busy: Boolean(this.pending),
      resolving: Boolean(this.resolving),
      reviewPending: this.reviewPending,
      review: t && this.review?.taskId === t.id ? this.review.snapshot.state() : null,
      connection: this.connection,
      api: {ready:Boolean(this.api), endpoint:this.api?.endpoint || '', model:this.api?.model || ''},
      sessions: this.history.tasks.map(({messages,usage,...info}) => info),
      activeId: t?.id || null,
      messages:t?.messages || [],
      usage:t?.usage || null,
      canContinue:Boolean(t && this.liveId === t.id && t.provider !== 'local')
    };
  }

  notify() {
    if (!this.closed) this.update(this.getState());
  }

  save() {
    const target = this.file + '.tmp';
    fs.mkdirSync(path.dirname(this.file), {recursive:true});
    fs.writeFileSync(target, JSON.stringify(this.history), {encoding:'utf8', mode:0o600});
    fs.renameSync(target, this.file);
  }

  idle() {
    if (this.resolving) throw new Error('正在处理文件，请稍候。');
    if (this.closed || this.pending) throw new Error('请先停止当前任务。');
  }

  async reconnect() {
    this.idle();
    if (this.connecting) return this.connecting;
    this.connecting = this.connect().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async connect() {
    const old = this.codex;
    this.codex = null;
    if (this.history.tasks.find(t => t.id === this.liveId)?.provider === 'codex') this.liveId = null;
    this.connection = {...disconnected(),checking:true};
    this.notify();
    try {
      await old?.close();
      if (this.closed) return;
      const host = this.createCodex(event => {
        if (host === this.codex) this.event('codex', event);
      });
      this.codex = host;
      const result = await host.connect();
      if (host !== this.codex || this.closed) return;
      const {ready, auth, version, models} = result;
      this.connection = {ready,auth,version,models:models || [],
        error: ready ? '' : '请先在官方 Codex 中登录，然后重新检测。'};
    } catch (e) {
      this.connection = {...disconnected(),error:shortError(e)};
    }
    this.notify();
  }

  async selectProject(directory) {
    this.idle();
    const real = fs.realpathSync(directory);
    if (!fs.statSync(real).isDirectory()) throw new Error('请选取项目目录。');
    this.history.cwd = real;
    this.activeId = null;
    this.save();
    this.notify();
  }

  newTask() {
    this.idle();
    this.activeId = null;
    this.notify();
  }

  openTask(id) {
    this.idle();
    if (!this.history.tasks.some(t => t.id === id)) throw new Error('任务不存在。');
    this.activeId = id;
    this.notify();
  }

  deleteTask(id) {
    this.idle();
    this.history.tasks = this.history.tasks.filter(t => t.id !== id);
    if (this.activeId === id) this.activeId = null;
    if (this.liveId === id) this.liveId = null;
    if (this.review?.taskId === id) this.review = null;
    this.save();
    this.notify();
  }

  async resolveChange({id,action} = {}) {
    this.idle();
    const review = this.review;
    if (!review || review.taskId !== this.current?.id || typeof id !== 'string' ||
        !['keep','undo'].includes(action)) throw new Error('本轮审查已结束，或操作无效。');
    const file = review.snapshot.state().files.find(f => f.id === id && f.status === 'pending');
    if (!file || (action === 'undo' && !file.canUndo)) throw new Error('无法对当前文件执行此操作。');
    this.resolving = Promise.resolve().then(() => review.snapshot.resolve(id,action));
    this.notify();
    try {
      await this.resolving;
    } finally {
      this.resolving = null;
      this.notify();
    }
  }

  async configureApi(config) {
    this.idle();
    const valid = config ? this.validateApi(config) : null;
    if (this.history.tasks.find(t=>t.id===this.liveId)?.provider === 'api') this.liveId = null;
    this.api = valid;
    const previous = this.remote;
    this.remote = null;
    await previous?.close();
    if (this.current?.provider === 'api') this.activeId = null;
    this.notify();
  }

  event(provider, e) {
    if (this.closed) return;
    if (e.type === 'fatal' && provider === 'codex') {
      this.connection = {...disconnected(), error:shortError(e.text)};
      if (this.history.tasks.find(t => t.id === this.liveId)?.provider === 'codex') this.liveId = null;
      this.notify();
    }
    const job = this.pending;
    if (!job || provider !== job.task.provider || job.cancelled) return;
    const task = job.task;
    const hide = text => this.api?.apiKey ? String(text).replaceAll(this.api.apiKey,'[已隐藏]') : String(text);
    if (e.type === 'delta') {
      const text = hide(e.text);
      let last = task.messages.at(-1);
      if (last?.role !== 'assistant') {
        last = {role:'assistant',text:''};
        task.messages.push(last);
      }
      last.text = hide(last.text + text).slice(0, MAX_TEXT);
      job.streamed = true;
    } else if (e.type === 'tool') {
      const id = job.key + ':' + e.id;
      const existing = task.messages.find(m => m.role === 'tool' && m.id === id);
      const info = {role:'tool',id,name:hide(e.name).slice(0,128), detail:hide(e.detail || '').slice(0,350),
        status:e.status,source:e.source,waitMs:e.waitMs};
      if (existing) Object.assign(existing,info);
      else task.messages.push(info);
    } else if (e.type === 'usage') {
      task.usage ??= {};
      for (const field of ['input','output','cached']) {
        if (Number.isSafeInteger(e[field]) && e[field] >= 0) task.usage[field] = (task.usage[field] || 0) + e[field];
      }
    } else if (e.type === 'notice' || e.type === 'fatal') {
      task.messages.push({role:e.type === 'notice' ? 'notice' : 'error',text:hide(e.text).slice(0,1200)});
    }
    this.notify();
  }

  makeTask(options, title) {
    const task = { ...options, id:randomUUID(), title:title.replace(/\s+/g,' ').slice(0,62),
      messages:[], updatedAt:Date.now(), status:'running', usage:null };
    this.history.tasks.unshift(task);
    this.history.tasks.length = Math.min(MAX_TASKS,this.history.tasks.length);
    this.activeId = task.id;
    return task;
  }

  run(request) {
    this.idle();
    const resume = this.current;
    if (resume && resume.id !== this.liveId) throw new Error('这是历史记录。请新建任务。');
    const { provider, mode, model, prefetch } = resume || request;
    const text = typeof request.text === 'string' ? request.text.trim() : '';
    if (!text || text.length > 64000) throw new Error('请输入 1 至 64,000 个字符。');
    if (provider === 'api' && text.length > 12000) throw new Error('兼容 API 每条消息最多 12,000 个字符。');
    if (this.api?.apiKey && text.includes(this.api.apiKey)) throw new Error('消息中包含已配置的 API 密钥，请删除后再发送。');
    const cwd = resume?.cwd || this.history.cwd;
    if (!cwd || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error('请先选择本地项目。');
    if (!['codex','api'].includes(provider) || !['balanced','off'].includes(prefetch) ||
        !['read-only','workspace-write'].includes(mode)) throw new Error('任务配置不受支持。');
    if (provider === 'codex') {
      if (!this.connection.ready || !this.codex) throw new Error('请先连接官方 Codex。');
      if (!resume && model && !this.connection.models.some(m => m.id === model)) throw new Error('模型不可用。');
    } else if (!this.api || mode !== 'read-only') {
      throw new Error('其他模型 API 需要先完成配置，且只支持只读任务。');
    }
    const options = {cwd,provider,mode,prefetch,model:provider === 'api' ? this.api.model : model || ''};
    const task = resume || this.makeTask(options, text);
    task.messages.push({role:'user',text});
    this.begin(task, !resume, text);
  }

  demo() {
    this.idle();
    const t = this.makeTask({cwd:'',provider:'local',model:'',mode:'read-only',prefetch:'balanced'},'本地预读验证');
    t.messages.push({role:'user',text:'验证读取 cart.ts 后，首次请求 price.ts 能否命中预读缓存。'});
    this.begin(t, true, '');
  }

  begin(task, fresh, text) {
    this.review = null;
    if (fresh) this.liveId = null;
    task.updatedAt = Date.now();
    task.status = 'running';
    task.usage = null;
    const job = {key:randomUUID(),task,cancelled:false,streamed:false,signal:new AbortController()};
    this.pending = job;
    this.notify();
    job.done = this.execute(job, fresh, text);
  }

  async execute(job, fresh, text) {
    const task = job.task;
    const emit = e => { if (this.pending === job) this.event(task.provider,e); };
    try {
      if (fresh && this.remote) {
        const previous = this.remote;
        this.remote = null;
        await previous.close();
      }
      job.signal.signal.throwIfAborted();
      let result;
      if (task.provider === 'local') {
        result = await this.runDemo(this.runtimeDir,emit,job.signal.signal);
      } else {
        if (fresh && task.provider === 'api') {
          const session = this.createApi(this.api, event => {
            if (this.remote === session) this.event('api',event);
          });
          this.remote = session;
        }
        const engine = job.engine = task.provider === 'api' ? this.remote : this.codex;
        if (fresh) {
          const {cwd,model,mode,prefetch} = task;
          const started = await engine.start({cwd,model,mode,prefetch});
          job.signal.signal.throwIfAborted();
          if (started?.model) task.model = started.model;
          this.liveId = task.id;
          this.notify();
        }
        if (task.mode === 'workspace-write' && task.provider === 'codex') {
          try {
            job.snapshot = await beginReview(task.cwd);
          } catch {
            throw new Error('无法建立本轮文件快照，尚未发送写入任务。请检查项目目录或切换为只读。');
          }
          job.signal.signal.throwIfAborted();
        }
        result = await engine.send(text);
      }
      task.status = job.cancelled || result.status === 'interrupted' ? 'interrupted' : 'completed';
      if (result.text && !job.streamed && !job.cancelled) emit({type:'delta',text:result.text});
    } catch (e) {
      task.status = job.cancelled ? 'interrupted' : 'error';
      const message = shortError(e,this.api?.apiKey);
      if (!job.cancelled && task.messages.at(-1)?.text !== message) task.messages.push({role:'error',text:message});
    } finally {
      if (task.status === 'interrupted') task.messages.push({role:'notice',text:'任务已停止。'});
      // A failed or interrupted turn may still have changed the working tree.
      // Neither the diff nor the file backups belong in the persistent history.
      if (job.snapshot && !this.closed) {
        try {
          const {files} = await job.snapshot.finish();
          this.review = {taskId:task.id,snapshot:job.snapshot};
          if (files.length) task.messages.push({role:'notice',text:'本轮期间检测到 ' + files.length + ' 个文件有改动。'});
        } catch {
          task.messages.push({role:'error',text:'未能比较本轮前后的文件。请手动检查项目改动。'});
        }
      }
      for (const m of task.messages) if (m.status === 'running') m.status = 'error';
      if (task.messages.length > MAX_MESSAGES) task.messages = task.messages.slice(-MAX_MESSAGES);
      task.updatedAt = Date.now();
      this.pending = null;
      try { this.save(); }
      catch { task.messages.push({role:'error',text:'本地任务记录保存失败，请检查磁盘空间和目录权限。'}); }
      this.notify();
    }
  }

  async stop() {
    const job = this.pending;
    if (!job || job.cancelled) return;
    job.cancelled = true;
    job.signal.abort();
    await job.engine?.stop();
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    const job = this.pending;
    const stop = this.stop();
    await Promise.allSettled([stop, this.remote?.close(), this.codex?.close(), job?.done, this.resolving]);
    this.review = null;
    this.api = this.remote = this.codex = null;
  }
}
module.exports = { Workspace };
