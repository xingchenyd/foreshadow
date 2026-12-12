'use strict';

(() => {
  const bridge = window.foreshadow;
  const $ = id => document.getElementById(id);
  const ranked = strategy => strategy === 'adaptive' || strategy === 'smart';
  const review = createReviewPanel({ $, el, icon, bridge, invoke, warn });
  const panels = createWorkspacePanels({ $, bridge, el, icon, folder, warn, errorText, chooseProject });
  const extensions = createExtensions({
    $, bridge, el, icon, invoke, panels, review, ranked, showSettingsError, settingsForTask: () => active || settings, setStrategy
  });
  const prompt = $('prompt');
  const model = $('model');
  const mode = $('mode');
  const prefetch = $('prefetch');
  const stream = $('stream');
  const messages = $('messages');
  const examples = () => ({
    overview: t('请从入口文件开始，梳理这个项目的目录结构、核心模块和本地启动方式，给出对应的文件路径。'),
    flow: t('请从一个主要入口追踪到实际实现，说明沿途的函数调用、数据变化，并列出关键文件和行号。'),
    review: t('请审查当前工作区的改动，按严重程度说明可能的回归、复现条件和缺少的测试。先不要修改文件。')
  });
  const sources = () => ({
    swan_completed_hit: t('缓存命中'),
    swan_inflight_coalesced: t('复用进行中读取'),
    direct_execution: t('直接执行')
  });
  const defaults = { provider: 'codex', model: '', mode: 'read-only', prefetch: 'adaptive', taskType: 'auto', gitHistory: false };
  let state = null;
  let active = null;
  let pending = false;
  let stopping = false;
  let following = true;
  let previousMessages = [];
  let deleteId = null;
  const drafts = new Map();
  let settings = { ...defaults };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const use = document.createElementNS(ns, 'use');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }

  function folder(cwd) {
    return cwd?.split(/[\\/]/).filter(Boolean).at(-1) || cwd || t('选择项目');
  }

  function errorText(error) {
    return String(error?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  }

  function warn(message = '') {
    $('warningText').textContent = message;
    $('warning').hidden = !message;
    updateScroll();
  }

  function showSettingsError(message = '') {
    $('settingsError').textContent = message;
    $('settingsError').hidden = !message;
    if (message) $('settingsError').scrollIntoView({ block: 'nearest' });
  }

  function locked() {
    return !state || state.busy || state.resolving || pending;
  }

  // Most operations acknowledge through onState. Guard rapid clicks until
  // the invocation settles, while keeping Stop available throughout a run.
  async function invoke(action, after, allowNavigation = false) {
    if (locked() && !(allowNavigation && state && !state.resolving && !pending)) return;
    warn();
    showSettingsError();
    pending = true;
    controls();
    try {
      await action();
      after?.();
    } catch (err) {
      if ($('review').open) review.error(errorText(err));
      else if ($('settings').open) showSettingsError(errorText(err));
      else warn(errorText(err));
    } finally {
      pending = false;
      controls();
    }
  }

  function navigate(action, after) {
    return invoke(action, () => {
      panels.tasks();
      if (window.innerWidth < 1100) panels.close();
      after?.();
    }, true);
  }

  function focusPrompt() {
    if (!prompt.disabled && !document.querySelector('dialog[open]')) prompt.focus({ preventScroll: true });
  }

  function openSettings(focusApi = false) {
    if (!state) return;
    $('apiForm').reset();
    extensions.settingsOpen();
    showSettingsError();
    $('settings').showModal();
    if (focusApi) $('endpoint').focus();
  }

  function connection() {
    const { api, connection: c } = state;
    const auth = c.auth === 'chatgpt' ? 'ChatGPT' : c.auth === 'apiKey' ? 'API Key' : c.auth;
    const codex = c.checking ? t('检测中…') : c.ready ? [auth, c.version].filter(Boolean).join(' · ') || t('已连接') : t('未连接');
    const other = api.ready && ((active || settings).provider === 'api' || !c.ready);
    $('connectionDot').classList.toggle('online', c.ready || api.ready);
    $('connectionName').textContent = other ? t('模型 API') : 'Codex';
    $('connectionState').textContent = other ? api.model : codex;
    $('connections').title = t('模型连接与设置');
    $('accountStatus').textContent = c.checking ? t('正在检测 Codex 登录状态…')
      : c.ready ? t('已连接 · ') + codex : t('未连接。请在 Codex 中登录后重新检测。');
    $('accountError').hidden = !!c.checking || !c.error;
    $('accountError').textContent = c.error || '';
    $('clearApi').hidden = $('apiSummary').hidden = !api.ready;
    $('apiSummary').textContent = api.ready ? [api.protocol, api.model, api.endpoint].join(' · ') : '';
  }

  function renderHistory() {
    const items = document.createDocumentFragment();
    if (!state.sessions.length) {
      const empty = el('p', 'empty-history');
      empty.append(icon('archive'), t('还没有任务记录'));
      items.append(empty);
    }
    for (const item of state.sessions) {
      const row = el('div', 'task');
      const open = el('button', 'session');
      open.disabled = locked();
      if (item.id === state.activeId) open.setAttribute('aria-current', 'page');
      const title = item.provider === 'local' ? t(item.title) : item.title;
      open.title = [title, item.cwd].filter(Boolean).join('\n');
      const time = new Date(item.updatedAt);
      const today = time.toDateString() === new Date().toDateString();
      const date = today ? time.toLocaleTimeString(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' })
        : time.toLocaleDateString(document.documentElement.lang, { month: 'short', day: 'numeric' });
      row.classList.toggle('running', item.status === 'running');
      const status = { running: t('进行中'), draft: t('已恢复'), interrupted: t('已停止'), error: t('出错') }[item.status] || date;
      const name = item.checkpoint ? t('检查点') : item.provider === 'local' ? t('本地验证') : folder(item.cwd);
      open.append(el('span', 'ellipsis', title), el('span', 'task-meta ellipsis', name + ' · ' + status));
      open.addEventListener('click', () => {
        if (active?.id !== item.id) navigate(() => bridge.openTask(item.id));
        else if (window.innerWidth < 1100) panels.close();
      });
      const remove = el('button', 'icon-button delete');
      remove.setAttribute('aria-label', t('删除记录 ') + item.title);
      remove.title = t('删除记录');
      remove.disabled = locked();
      remove.hidden = item.status === 'running';
      remove.append(icon('trash'));
      remove.addEventListener('click', () => {
        deleteId = item.id;
        $('deleteName').textContent = item.title;
        $('deleteReview').hidden = item.id !== review.pendingTask();
        $('remove').showModal();
      });
      row.append(open, remove);
      items.append(row);
    }
    $('history').replaceChildren(items);
  }

  // The renderer never interprets model output as HTML. Only these local,
  // non-interactive formatting tokens and code blocks receive markup.
  function inline(parent, line) {
    const pattern = /\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*/g;
    let cursor = 0;
    for (const part of line.matchAll(pattern)) {
      parent.append(line.slice(cursor, part.index));
      parent.append(el(part[1] ? 'code' : 'strong', null, part[1] || part[2]));
      cursor = part.index + part[0].length;
    }
    parent.append(line.slice(cursor));
  }

  function codeBlock(language, text) {
    const box = el('div', 'code');
    const bar = el('header');
    const copy = el('button', 'text-button');
    const code = el('pre', null, text);
    const reset = () => copy.replaceChildren(icon('copy'), t('复制代码'));
    reset();
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(text);
        copy.replaceChildren(icon('check'), t('已复制'));
      } catch {
        window.getSelection()?.selectAllChildren(code);
        copy.textContent = t('请手动复制');
      }
      setTimeout(reset, 1400);
    });
    bar.append(el('span', 'ellipsis', language || t('代码')), copy);
    box.append(bar, code);
    return box;
  }

  function response(node, text) {
    const lines = text.split(/\r?\n/);
    let group;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fence = line.match(/^\s*\x60{3}(.*)$/);
      if (fence) {
        const start = ++i;
        while (i < lines.length && !/^\s*\x60{3}\s*$/.test(lines[i])) i++;
        node.append(codeBlock(fence[1].trim(), lines.slice(start, i).join('\n')));
        group = null;
      } else if (/^#{1,6}\s/.test(line)) {
        const title = el('h3');
        inline(title, line.replace(/^#+\s+/, ''));
        node.append(title);
        group = null;
      } else if (!line.trim()) {
        group = null;
      } else {
        const bullet = /^\s*[-*]\s+/.test(line);
        const tag = bullet ? 'ul' : 'p';
        if (group?.localName !== tag) {
          group = el(tag);
          node.append(group);
        }
        if (bullet) {
          const item = el('li');
          inline(item, line.replace(/^\s*[-*]\s+/, ''));
          group.append(item);
        } else {
          if (group.hasChildNodes()) group.append('\n');
          inline(group, line);
        }
      }
    }
  }

  function renderMessage(entry) {
    if (entry.role === 'tool') {
      const row = el('details', 'message tool');
      const label = el('summary');
      const source = Object.hasOwn(sources(), entry.source) ? sources()[entry.source] : entry.source;
      const failed = entry.status === 'error';
      row.classList.toggle('failed', failed);
      label.append(entry.status === 'running' ? el('span', 'spinner') : icon(failed ? 'warning' : 'check'));
      label.append(el('strong', 'ellipsis', entry.name), el('span', 'tool-detail ellipsis', entry.detail));
      if (source) label.append(el('span', source === t('直接执行') ? 'ellipsis' : 'tag', source));
      const duration = Number.isFinite(entry.waitMs) ? entry.waitMs.toFixed(1) + ' ms' : '';
      if (duration) label.append(el('span', 'duration', duration));
      const detail = [entry.name, entry.detail, entry.source, duration].filter(Boolean).join('\n');
      label.append(icon('down'));
      row.append(label);
      const explanation = new Map([
        ['swan_completed_hit', t('复用了已完成的本地结果，可能来自预读或先前的工具调用。')],
        ['swan_inflight_coalesced', t('复用了正在执行的同一操作，等待其完成。')],
        ['direct_execution', t('本次请求直接执行，未复用结果。')]
      ]).get(entry.source);
      if (explanation) {
        row.classList.toggle('reused', entry.source !== 'direct_execution');
        row.append(el('p', 'tool-note', explanation));
      }
      row.append(el('pre', null, detail));
      if (entry.prediction) row.append(extensions.prediction(entry.prediction));
      return row;
    }
    const role = ['user', 'assistant', 'error'].includes(entry.role) ? entry.role : 'notice';
    const node = el('div', 'message ' + role);
    const content = active?.provider === 'local' ? entry.text.split('\n').map(t).join('\n') : entry.text;
    if (role === 'assistant') response(node, content || '');
    else node.textContent = content;
    return node;
  }

  function updateScroll() {
    if (following) stream.scrollTop = stream.scrollHeight;
    $('latest').hidden = following || messages.hidden;
  }

  function renderMessages(changed) {
    const entries = state.messages;
    const welcome = !active && !entries.length && !state.busy;
    $('welcome').hidden = !welcome;
    messages.hidden = welcome;
    $('progress').hidden = !state.busy;
    if (changed) {
      previousMessages = [];
      messages.replaceChildren();
      following = true;
    }
    // Preserve expanded tools, selections and scroll position across deltas.
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const old = previousMessages[i];
      if (old && old.role === entry.role && (entry.role !== 'tool'
        ? entry.text === old.text
        : entry.id === old.id && entry.status === old.status && entry.source === old.source
          && entry.waitMs === old.waitMs && entry.detail === old.detail && entry.name === old.name &&
          JSON.stringify(entry.prediction) === JSON.stringify(old.prediction))) continue;
      const node = renderMessage(entry);
      const prev = messages.children[i];
      if (prev) {
        if (prev.open && entry.role === 'tool') node.open = true;
        prev.replaceWith(node);
      } else messages.append(node);
    }
    while (messages.childElementCount > entries.length) messages.lastElementChild.remove();
    previousMessages = entries;
  }

  function stats() {
    const tools = state.messages.filter(m => m.role === 'tool' && m.source);
    const completed = tools.filter(m => m.source === 'swan_completed_hit').length;
    const joined = tools.filter(m => m.source === 'swan_inflight_coalesced').length;
    const usage = state.usage;
    const context = state.context;
    const elapsed = state.elapsedMs ?? context?.elapsedMs;
    const number = value => Number.isFinite(value) ? value.toLocaleString('zh-CN') : t('未报告');
    const duration = Number.isFinite(elapsed) ? (elapsed >= 1000 ? (elapsed / 1000).toFixed(1) + ' s' : Math.round(elapsed) + ' ms') : t('未报告');
    $('stats').hidden = !tools.length && !usage && !context && !Number.isFinite(elapsed);
    const cards = [[t('本轮用时'), duration], [t('输入 Token'), number(usage?.input)], [t('输出 Token'), number(usage?.output)]];
    $('metricCards').replaceChildren(...cards.map(([label, value]) => {
      const card = el('div');
      card.append(el('span', null, label), el('strong', null, value));
      return card;
    }));
    $('metric').textContent = tools.length ? t('缓存复用 ') + (completed + joined) + '/' + tools.length : t('用量');
    $('stats').title = t('查看工具缓存与 Token 用量');
    const cells = [];
    for (const [name, value] of [
      [t('带来源的工具调用'), tools.length || null],
      [t('已完成缓存命中'), tools.length ? completed : null],
      [t('进行中读取复用'), tools.length ? joined : null],
      [t('本轮缓存输入 Token'), usage?.cached],
      ...(context ? [
        [t('模型请求次数'), context.requests], [t('请求正文总字节数'), context.payloadBytes], [t('单次正文字数峰值'), context.peakChars],
        [t('丢弃的历史记录'), context.historyDropped], [t('工具结果字符'), context.toolChars],
        [t('裁剪字符'), context.trimmedChars], [t('重复调用去重'), context.deduplicated], [t('工具结果复用'), context.cacheHits]
      ] : [])
    ]) cells.push(el('dt', null, name), el('dd', null, number(value)));
    $('usageNote').textContent = context ? t('字符、字节和重复调用数量仅描述本轮处理过程，无法直接换算为额度节省。') : '';
    $('counts').replaceChildren(...cells);
  }

  function renderModels(choice) {
    const selected = choice.provider === 'codex' ? 'codex:' + (choice.model || '') : choice.provider;
    const options = [new Option(t('Codex 默认模型'), 'codex:')];
    for (const item of state.connection.models) {
      if (item.id) options.push(new Option(item.name || item.id, 'codex:' + item.id));
    }
    if (state.api.ready || choice.provider === 'api') {
      options.push(new Option('API · ' + (choice.provider === 'api' ? choice.model : state.api.model), 'api'));
    }
    options.push(new Option(t('本地验证'), 'local'), new Option(t('设置其他模型 API…'), 'configure'));
    if (!options.some(option => option.value === selected)) options.push(new Option(choice.model, selected));
    if (options.length !== model.length || options.some((o, i) => o.value !== model[i].value || o.text !== model[i].text)) {
      model.replaceChildren(...options);
    }
    model.value = selected;
    $('modelPicker').title = $('modelText').textContent = model.selectedOptions[0].text;
    mode.value = choice.provider === 'codex' ? choice.mode : 'read-only';
    $('modeText').textContent = mode.selectedOptions[0].text;
    $('modePicker').classList.toggle('write', mode.value === 'workspace-write');
    prefetch.checked = choice.prefetch !== 'off';
  }

  function controls() {
    if (!state) return;
    const archived = !!active && !state.canContinue && !state.busy;
    const choice = active || settings;
    const local = choice.provider === 'local';
    const disabled = locked();
    const fixed = disabled || !!active;
    const missingProject = !local && !state.cwd;
    const navigating = !!state.resolving || pending;
    const count = state.activeCount ?? state.sessions.filter(s => s.status === 'running').length;
    $('activeCount').hidden = count === 0;
    $('activeCount').textContent = count;
    $('taskTab').title = count + t(' 个任务运行中，最多同时运行两个不同项目');
    for (const id of ['chooseProject', 'welcomeProject', 'project', 'newTask', 'resumeNew']) $(id).disabled = navigating;
    $('demo').disabled = disabled;
    $('resumeTask').hidden = !archived || local;
    $('resumeTask').disabled = disabled;
    $('resumeNotice').hidden = active?.status !== 'draft';
    $('reconnect').disabled = disabled || !!state.connection.checking;
    for (const button of document.querySelectorAll('#history button')) button.disabled = navigating;
    for (const input of $('apiForm').elements) if (!input.hasAttribute('data-close')) input.disabled = fixed;
    $('clearApi').disabled = fixed;
    $('settingsHint').hidden = !active;
    $('composer').hidden = archived;
    $('archived').hidden = !archived;
    $('archiveText').textContent = active?.checkpoint ? t('已载入检查点。') : local ? t('本地验证已结束。') : t('历史会话');
    $('keys').hidden = archived || local;
    $('keys').textContent = state.busy ? t('Esc 停止') : t('Enter 发送 · Shift + Enter 换行');
    model.disabled = fixed;
    mode.disabled = fixed || choice.provider !== 'codex';
    prefetch.disabled = fixed || local;
    prompt.disabled = disabled || local || archived;
    prompt.placeholder = state.busy ? t('正在处理任务，切换到其他任务后仍会在后台继续…') : local ? t('用两个临时文件验证预读效果，无需模型或项目。')
      : active ? t('继续当前任务…') : t('描述你的任务，或粘贴一段代码…');
    $('scope').textContent = active?.checkpoint ? t('本地检查点 · 仅查看差异不会修改文件') : local ? t('本地验证 · 不调用模型')
      : choice.provider === 'api' ? t('模型 API · 项目内容可能发送到所选地址')
      : choice.mode === 'workspace-write' ? t('改动直接写入项目。仅部分小文本改动可在本轮审查或撤销。')
      : t('Codex · 只读访问');
    $('scope').classList.toggle('write', choice.mode === 'workspace-write');
    review.sync(state, disabled);
    extensions.sync(state, disabled, fixed);
    $('progressText').textContent = stopping ? t('正在停止…') : t('正在处理…');
    const send = $('send');
    send.disabled = state.busy ? stopping : disabled || archived || (!local && !missingProject && !prompt.value.trim());
    send.classList.toggle('busy', state.busy);
    const label = state.busy ? t('停止任务 (Esc)') : local ? t('运行本地验证') : missingProject ? t('选择项目') : t('发送任务 (Enter)');
    send.title = label;
    send.setAttribute('aria-label', label);
    send.replaceChildren(icon(state.busy ? 'stop' : missingProject ? 'folder' : 'arrow'));
  }

  function render(next) {
    const before = state;
    state = next;
    active = state.sessions.find(item => item.id === state.activeId) || null;
    const changed = before?.activeId !== state.activeId;
    const key = view => view.activeId || 'draft:' + view.cwd;
    if (changed || (before && before.cwd !== state.cwd && before.cwd !== '')) {
      if (before && prompt.value) drafts.set(key(before), prompt.value);
      prompt.value = drafts.get(key(state)) || '';
      drafts.delete(key(state));
      stopping = false;
      warn();
    }
    if (before?.connection.checking && !state.connection.checking) warn();
    if (!state.busy) stopping = false;
    if (!state.api.ready && settings.provider === 'api') settings = { ...defaults };
    const name = folder(state.cwd);
    $('projectName').textContent = state.cwd ? name : t('选择本地项目');
    $('welcomeProject').title = $('chooseProject').title = $('project').title = state.cwd ? t('切换项目 · ') + state.cwd : t('打开文件夹 (Ctrl+O)');
    $('project').textContent = active?.provider === 'local' && !active.checkpoint ? t('示例项目') : name;
    $('demoLabel').textContent = active?.provider === 'local' && !active.checkpoint ? t('重新验证') : t('本地验证');
    $('title').title = $('title').textContent = (active?.provider === 'local' ? t(active.title) : active?.title) || t('新任务');
    const running = !active && state.sessions.some(s => s.status === 'running' && s.cwd === state.cwd);
    $('hint').textContent = $('projectName').textContent;
    $('projectBusy').hidden = !running;
    panels.sync(state);
    connection();
    if (changed || JSON.stringify(before?.sessions) !== JSON.stringify(state.sessions)) renderHistory();
    renderModels(active || settings);
    controls();
    renderMessages(changed);
    stats();
    updateScroll();
    if (!before || changed || (before.busy && !state.busy)) focusPrompt();
  }

  function newTask() {
    navigate(() => bridge.newTask(), () => {
      settings.mode = 'read-only';
      if (settings.provider === 'local') settings = { ...defaults };
      renderModels(settings);
      connection();
      requestAnimationFrame(focusPrompt);
    });
  }

  function chooseProject() {
    const cwd = state.cwd;
    navigate(() => bridge.chooseProject(), () => {
      if (state.cwd !== cwd) {
        settings.mode = 'read-only';
        renderModels(active || settings);
      }
      requestAnimationFrame(focusPrompt);
    });
  }

  async function stop() {
    if (!state?.busy || stopping) return;
    stopping = true;
    controls();
    try {
      await bridge.stop();
    } catch (error) {
      warn(errorText(error));
      stopping = false;
      controls();
    }
  }

  function demo() {
    review.beforeRun(() => invoke(() => bridge.demo()));
  }

  function send() {
    if (state?.busy) return stop();
    if (locked() || (active && !state.canContinue)) return;
    const { provider, model, mode, prefetch, taskType = 'auto', gitHistory = false } = active || settings;
    if (provider === 'local') return demo();
    if (!state.cwd) return chooseProject();
    const text = prompt.value.trim();
    if (!text) return focusPrompt();
    if (provider === 'codex' && state.connection.checking) return warn(t('正在检测 Codex 登录状态，请稍后发送。'));
    if (provider === 'codex' && !state.connection.ready) return openSettings();
    if (provider === 'api' && !state.api.ready) return openSettings(true);
    review.beforeRun(() => {
      const original = prompt.value;
      prompt.value = '';
      invoke(async () => {
        try {
          await bridge.run({ text, provider, model, mode, prefetch, taskType, gitHistory: ranked(prefetch) && gitHistory });
        } catch (error) {
          if (!prompt.value) prompt.value = original;
          throw error;
        }
      }).finally(focusPrompt);
    });
  }

  $('newTask').onclick = $('resumeNew').onclick = newTask;
  $('welcomeProject').onclick = $('chooseProject').onclick = $('project').onclick = chooseProject;
  $('send').onclick = send;
  $('demo').onclick = demo;
  $('dismiss').onclick = () => warn();
  $('stats').onclick = () => $('metrics').showModal();
  $('confirmDelete').onclick = () => {
    const id = deleteId;
    $('remove').close();
    invoke(() => bridge.deleteTask(id), () => drafts.delete(id), true);
  };

  $('sidebarToggle').onclick = () => {
    $('sidebar').hidden = !$('sidebar').hidden;
    $('sidebarToggle').setAttribute('aria-expanded', String(!$('sidebar').hidden));
    updateScroll();
  };
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => btn.closest('dialog').close());
  });
  $('connections').onclick = () => openSettings();
  $('reconnect').onclick = () => invoke(() => bridge.reconnect());
  $('clearApi').onclick = () => invoke(() => bridge.clearApi(), () => $('apiForm').reset());
  $('settings').addEventListener('close', () => $('apiForm').reset());
  $('apiForm').onsubmit = event => {
    event.preventDefault();
    if (active || locked()) return;
    const endpoint = $('endpoint').value.trim();
    const apiModel = $('apiModel').value.trim();
    const apiKey = $('apiKey').value.trim();
    $('apiKey').value = '';
    const local = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(endpoint);
    if (!apiModel) return showSettingsError(t('请填写模型名称。'));
    if (!local && !apiKey) return showSettingsError(t('请填写密钥。仅 localhost 和 127.0.0.1 允许留空。'));
    // The main process validates the entire endpoint and credentials.
    const protocol = $('protocol').value;
    const contextBudget = Number($('contextBudget').value);
    invoke(() => bridge.configureApi({ endpoint, model: apiModel, apiKey, protocol, contextBudget }), () => {
      settings = { ...settings, provider: 'api', model: apiModel, mode: 'read-only' };
      renderModels(settings);
      connection();
      $('settings').close();
      requestAnimationFrame(focusPrompt);
    });
  };

  function setModel(value) {
    if (value === 'configure') {
      renderModels(settings);
      return openSettings(true);
    }
    const provider = value.startsWith('codex:') ? 'codex' : value;
    settings = {
      ...settings, provider, mode: 'read-only',
      model: provider === 'codex' ? value.slice(6) : provider === 'api' ? state.api.model : ''
    };
    if (provider === 'local') {
      if (prompt.value) drafts.set(null, prompt.value);
      prompt.value = '';
    } else if (!prompt.value && drafts.has(null)) {
      prompt.value = drafts.get(null);
      drafts.delete(null);
    }
    renderModels(settings);
    connection();
    controls();
  }
  model.onchange = () => setModel(model.value);
  mode.onchange = () => {
    settings.mode = mode.value;
    renderModels(settings);
    controls();
  };
  let lastStrategy = defaults.prefetch;
  function setStrategy(strategy, taskType, gitHistory) {
    if (active || locked()) return;
    if (strategy !== 'off') lastStrategy = strategy;
    settings = { ...settings, prefetch: strategy, taskType, gitHistory };
    renderModels(settings);
    controls();
  }
  prefetch.onchange = () => setStrategy(prefetch.checked ? lastStrategy : 'off', settings.taskType, settings.gitHistory);
  document.querySelectorAll('[data-example]').forEach(button => {
    button.onclick = () => {
      if (locked() || active) return;
      if (settings.provider === 'local') setModel('codex:');
      prompt.value = examples()[button.dataset.example];
      controls();
      focusPrompt();
      prompt.select();
    };
  });

  stream.onscroll = () => {
    following = stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 60;
    $('latest').hidden = following || messages.hidden;
  };
  $('latest').onclick = () => {
    following = true;
    updateScroll();
  };
  new ResizeObserver(updateScroll).observe(stream);
  prompt.oninput = () => {
    if (state && !locked()) $('send').disabled = !!state.cwd && !prompt.value.trim();
  };
  prompt.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      if (!event.repeat && !state?.busy) send();
    }
  };
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.repeat || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') {
      if (panels.isOpen()) panels.close();
      else if (state?.busy) stop();
      else warn();
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const command = { n: newTask, o: chooseProject, b: () => $('sidebarToggle').click(), '`': () => $('toggleTerminal').click() }[event.key.toLowerCase()];
    if (command) {
      event.preventDefault();
      command();
    }
  });

  async function start() {
    try {
      const unsubscribe = bridge.onState(render);
      window.addEventListener('pagehide', () => unsubscribe(), { once: true });
      const first = await bridge.getState();
      if (!state) render(first);
    } catch (error) {
      warn(t('无法加载桌面服务。') + errorText(error));
      $('connectionState').textContent = t('服务不可用');
    }
  }
  document.addEventListener('ui-language-changed', () => {
    if (!state) return;
    panels.translate();
    extensions.translate();
    renderHistory();
    previousMessages = [];
    render(state);
  });
  start();
})();
