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
  const selectedEfforts = new Map();
  const mode = $('mode');
  const prefetch = $('prefetch');
  const stream = $('stream');
  const messages = $('messages');
  const examples = () => ({
    report: t('根据所附材料撰写一份报告。先概括结论，再列出关键证据、待核实信息和下一步建议。注明材料来源，不补造数据。'),
    analysis: t('分析所附数据，先检查字段、缺失值和异常值，再列出关键指标、计算过程和结论。'),
    app: t('请开发一个能直接使用的应用。先梳理需求，再创建页面和交互，完成后验证核心功能并说明怎么使用。我的需求是 '),
    slides: t('请将材料整理成一份汇报幻灯片。提炼主要结论、关键数据和行动建议，每页围绕一个主题。'),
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
  const messageNodes=[];
  const groupReads=readGroups({el,icon});
  const reading=readingPositions(stream,messageNodes);
  let deleteId = null;
  const drafts = new Map();
  const collapsed = new Set();
  async function migratePins() {
    try {
      const ids = JSON.parse(localStorage.getItem('foreshadow.pinned') || '[]');
      if (!Array.isArray(ids) || !ids.length) return;
      await bridge.organizeTask({action:'migrate',ids:ids.filter(id => typeof id === 'string').slice(0,40)});
      localStorage.removeItem('foreshadow.pinned');
    } catch { /* Keep legacy pins for the next launch if the write failed. */ }
  }
  let editingTitle = null;
  let settings = { ...defaults };
  const draftKey = view => view.activeId || 'draft:' + view.cwd;
  const tasks=createTaskTools({$,el,icon,bridge,panels,warn,errorText,prompt,draftKey,controls,focusPrompt});
  const browserDesk=createBrowserDesk({$,el,icon,bridge,warn,errorText,tasks,controls});
  const branches=createBranches({el,icon,bridge,warn,errorText,focusPrompt,
    editRequest:(id,entry)=>{
      // An IPC acknowledgement can arrive just before or after the new
      // active task. Never insert a recovered prompt into the parent.
      tasks.restoreFormat(id,entry.format);
      if(state.activeId!==id){
        if(!drafts.has(id))drafts.set(id,entry.text);
      }else if(!prompt.value){
        prompt.value=entry.text;
        prompt.dispatchEvent(new Event('input',{bubbles:true}));
        controls();
      }
    },
    openTask:id=>navigate(()=>bridge.openTask(id))});
  $('resumeTask').onclick=branches.restore;
  const jobs=createJobPanel({$,el,icon,bridge,warn,errorText,prompt,getChoice:()=>active||settings,
    getInput:()=>({...tasks.collect().data,loading:tasks.loading(),browserTicket:browserDesk.ticket(),anticipate:anticipation.enabled()}),openTask:id=>navigate(()=>bridge.openTask(id))});
  const harness=createHarness({$,el,icon,bridge,warn,errorText,focusPrompt});
  const anticipation=createAnticipation({$,el,icon,bridge,warn,getFiles:()=>tasks.collect().data.materials});
  const followUps=createFollowUps({$,el,icon,prompt,bridge,invoke,focusPrompt,warn,
    kept:()=>tasks.kept(),predict:()=>anticipation.enabled(),extras:()=>{
      const {data}=tasks.collect();
      return tasks.loading() || !!(data.materials.length!==tasks.kept().length || data.format || browserDesk.ticket() || harness.useNotes());
    }});
  const quick = createQuickAccess({ $, el, icon, bridge, prompt, panels, examples, chooseProject,
    openProject, errorText, openTask: (id,hit) => navigate(() => bridge.openTask(id),()=>{
      if(!hit||id!==state.activeId)return;
      const target=state.messages[hit.index];
      // A live conversation can rotate its first few messages during navigation.
      const at=target?.role===hit.role&&target.text?.toLowerCase().includes(hit.phrase.toLowerCase())
        ?hit.index:state.messages.findLastIndex(m=>m.role===hit.role&&m.text?.toLowerCase().includes(hit.phrase.toLowerCase()));
      chat.locate(hit.phrase,messageNodes[at]);
    }) });
  const trail = createReadTrail({ $, el, icon, openFile: panels.preview, reference: path => quick.reference(path) });
  const chat = createChatTools({ $, el, icon, prompt, panels, warn, pause: () => { reading.stop(); following=false; } });

  const answers=createAnswers({el,codeBlock,preview:panels.preview,browse:browserDesk.suggest,updated:updateScroll});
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

  function warn(message = '', capacity = false) {
    $('warning').toggleAttribute('data-capacity', capacity === true);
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
      if ($('followEditor').open) {
        $('followIssue').textContent=t(errorText(err));
        $('followIssue').hidden=false;
      }
      else if ($('review').open) review.error(errorText(err));
      else if ($('settings').open) showSettingsError(errorText(err));
      else warn(t(errorText(err)));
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
    const google=state.google||{};
    const g=(active||settings).provider==='agy';
    const other = api.ready && ((active || settings).provider === 'api' || !c.ready);
    $('connectionDot').classList.toggle('online', g?!!google.ready:c.ready || api.ready);
    $('connectionName').textContent = g?'Antigravity':other ? t('模型 API') : 'Codex';
    $('connectionState').textContent = g?(google.ready?(active||settings).model:t('未连接')):other ? api.model : codex;
    $('googleStatus').textContent=google.checking?t('检测中…'):google.ready?
      google.models.length+' · '+t('已列出模型，实际可用性以发送结果为准。'):t(google.error)||t('在官方 agy 完成 Google 登录后，点此检测可用模型。');
    $('googleStatus').classList.toggle('problem',!!google.error);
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
    const groups = new Map();
    const en = document.documentElement.lang === 'en';
    for (const item of [...state.sessions].sort((a,b) => Number(b.status === 'running') - Number(a.status === 'running')
      || Number(!!b.bookmarked) - Number(!!a.bookmarked) || b.updatedAt-a.updatedAt)) {
      const group = item.cwd || '';
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(item);
    }
    for (const [group, entries] of groups) {
      const container = el('section','task-group');
      const head = el('div','group-head');
      const toggle = el('button','group-title');
      const project = entries.find(s => s.cwd && s.provider !== 'local');
      const name = group ? folder(group) : t('本地验证');
      toggle.title = group || name;
      toggle.append(icon('down'),icon(group?'folder':'play'),el('span','ellipsis',name),el('small','',String(entries.length)));
      const tasks = el('div','group-rows');
      const expand = visible => {
        tasks.hidden = !visible;
        toggle.setAttribute('aria-expanded',String(visible));
      };
      expand(!collapsed.has(group));
      toggle.onclick = () => {
        if (tasks.hidden) collapsed.delete(group); else collapsed.add(group);
        expand(!tasks.hidden);
      };
      head.append(toggle);
      if (project) {
        const add = el('button','icon-button project-new');
        add.append(icon('plus'));
        add.title = (en?'New task in ':'在此项目新建任务 · ') + name;
        add.setAttribute('aria-label',add.title);
        add.onclick = () => {collapsed.delete(group); expand(true);openProject(project.id);};
        head.append(add);
      }
      container.append(head,tasks);
      items.append(container);
      for (const item of entries) tasks.append(historyRow(item,en));
    }
    $('history').replaceChildren(items);
  }

  function historyRow(item,en) {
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
      const status = { running: t('进行中'), draft: item.branchOf?(en?'Draft':'草稿'):t('已恢复'), interrupted: t('已停止'), error: t('出错') }[item.status] ||
        (item.continuable&&item.id!==active?.id?(en?'Ready to continue':'可继续'):date);
      const meta = [item.checkpoint ? t('检查点') : item.provider === 'local' ? '' : item.provider === 'agy' ? 'Antigravity' : item.provider === 'api' ? item.model : 'Codex',
        ...(item.branchOf?[en?'Branch':'分支']:[]),item.unsavedReview?(en?'Review changes':'待审查'):status, item.queued ? item.queued+(en?' queued':' 条追问') : '', drafts.has(item.id) ? (en?'Draft':'草稿') : ''].filter(Boolean).join(' · ');
      open.append(el('span', 'ellipsis', title), el('span', 'task-meta ellipsis',meta));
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
        $('deleteReview').hidden = !item.unsavedReview;
        $('remove').showModal();
      });
      const pin = el('button','icon-button pin-task');
      const isPinned = !!item.bookmarked;
      pin.setAttribute('aria-pressed',String(isPinned));
      pin.title = isPinned ? (en?'Unpin task':'取消置顶') : (en?'Pin task':'置顶任务');
      pin.setAttribute('aria-label',pin.title+' '+title);
      pin.append(icon('bookmark'));
      pin.onclick = () => invoke(() => bridge.organizeTask({action:'pin',id:item.id,value:!isPinned}),undefined,true);
      row.append(open,pin,remove);
      return row;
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

  function renderMessage(entry,index) {
    if(entry.role==='reference')return branches.reference(entry,active);
    if(entry.role==='omitted'){
      const en=document.documentElement.lang==='en';
      return el('div','message notice',en?'Local history limit · '+entry.count+' older entries omitted':
        '本地记录已达上限 · 已省略较早的 '+entry.count+' 条记录');
    }
    if(entry.role==='plan' && Array.isArray(entry.steps)){
      const card=el('details','message work-plan');
      const done=entry.steps.filter(item=>item.status==='completed').length;
      card.open=done!==entry.steps.length;
      card.append(el('summary','',(document.documentElement.lang==='en'?'Plan':'执行计划')+' · '+done+' / '+entry.steps.length));
      for(const item of entry.steps){
        const line=el('div',item.status);
        line.append(el('span','',item.status==='completed'?'✓':item.status==='inProgress'?'●':'○'),item.step);
        card.append(line);
      }
      return card;
    }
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
    const content = active?.provider === 'local' ? entry.text.split('\n').map(t).join('\n')
      : role==='error'?t(entry.text):entry.text;
    if(role==='assistant'&&entry.partial){
      node.classList.add('answer-pending');
      node.textContent=content;
      return node;
    }
    if (role === 'assistant') answers.set(node,content||'',state.cwd);
    else node.textContent = content;
    if (content && (role === 'assistant' || role === 'user')) chat.decorate(node,role,role==='assistant'?()=>answers.text(node):content);
    if (role==='user' && entry.steered) node.prepend(el('span','steered-label',t('本轮补充')));
    tasks.decorate(node,entry,index);
    branches.decorate(node,entry,index,active);
    return node;
  }

  function updateScroll() {
    if (following) stream.scrollTop = stream.scrollHeight;
    else reading.adjust(answers.rendering);
    $('latest').hidden = following || messages.hidden;
  }

  function renderMessages(changed, from=0) {
    const entries = state.messages;
    const welcome = !active && !entries.length && !state.busy;
    $('welcome').hidden = !welcome;
    messages.hidden = welcome;
    $('progress').hidden = !state.busy;
    showTime();
    if (changed) {
      previousMessages = [];
      messageNodes.length=0;
      messages.replaceChildren();
      following = true;
    }
    // Preserve expanded tools, selections and scroll position across deltas.
    for (let i = from; i < entries.length; i++) {
      const entry = entries[i];
      const old = previousMessages[i];
      if (old && old.role === entry.role && (entry.role !== 'tool'
        ? entry.text === old.text && entry.partial===old.partial && entry.count===old.count && entry.steered===old.steered &&
          entry.format===old.format && JSON.stringify(entry.attachments)===JSON.stringify(old.attachments)
        : entry.id === old.id && entry.status === old.status && entry.source === old.source
          && entry.waitMs === old.waitMs && entry.detail === old.detail && entry.name === old.name &&
          JSON.stringify(entry.prediction) === JSON.stringify(old.prediction))) continue;
      const prev = messageNodes[i];
      if(prev&&entry.role==='assistant'&&old?.role==='assistant'&&old.text&&entry.partial===old.partial&&
         entry.text.startsWith(old.text)&&active?.provider!=='local'){
        if(entry.partial)prev.firstChild.appendData(entry.text.slice(old.text.length));
        else answers.set(prev,entry.text,state.cwd);
        continue;
      }
      const node = renderMessage(entry,i);
      messageNodes[i]=node;
      if (prev) {
        if (prev.open && entry.role === 'tool') node.open = true;
        prev.replaceWith(node);
      }
    }
    messageNodes.length=entries.length;
    if(!from)groupReads(messages,entries,messageNodes,changed);
    previousMessages = entries;
  }

  function stats() {
    const tools = state.messages.filter(m => m.role === 'tool' && ['direct_execution','swan_completed_hit','swan_inflight_coalesced'].includes(m.source));
    const completed = tools.filter(m => m.source === 'swan_completed_hit').length;
    const joined = tools.filter(m => m.source === 'swan_inflight_coalesced').length;
    const usage = state.usage;
    const context = state.context;
    const elapsed = state.elapsedMs ?? context?.elapsedMs;
    const number = value => Number.isFinite(value) ? value.toLocaleString('zh-CN') : t('未报告');
    const duration = Number.isFinite(elapsed) ? (elapsed >= 1000 ? (elapsed / 1000).toFixed(1) + ' s' : Math.round(elapsed) + ' ms') : t('未报告');
    $('stats').hidden = !tools.length && !usage && !context && !Number.isFinite(elapsed) && !state.meter;
    if ($('metrics').open) renderMeter({$,el},state,active);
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
      ...(tools.length?[[t('带来源的工具调用'), tools.length],
      [t('已完成缓存命中'), completed],
      [t('进行中读取复用'), joined],
      [t('预测命中，不含普通缓存'),tools.filter(m=>m.prediction&&m.source!=='direct_execution').length]]:[]),
      [t('本轮缓存输入 Token'), usage?.cached],
      ...(active?.provider==='codex'&&Number.isFinite(usage?.cached)&&usage.input>=usage.cached?[
        [t('本轮非缓存输入 Token'),usage.input-usage.cached]
      ]:[]),
      ...(Number.isFinite(state.standardCredits)&&!state.cacheCost?.turn?[[t('本轮折算积分'),state.standardCredits]]:[]),
      ...(active?.provider==='agy'?[
        [t('已记录模型回复步骤'),usage?.responses],[t('思考 Token'),usage?.thinking],[t('服务报告总 Token'),usage?.total]
      ]:[]),
      ...(context ? [
        [t('模型请求次数'), context.requests], [t('请求正文总字节数'), context.payloadBytes], [t('单次正文字数峰值'), context.peakChars],
        ...(Number.isFinite(context.schemaBytes)?[[t('工具定义累计字节数'),context.schemaBytes]]:[]),
        ...(context.parallelReads?[[t('并行读取文件次数'),context.parallelReads]]:[]),
        ...(context.failedReadGroups?[[t('整组读取失败次数'),context.failedReadGroups]]:[]),
        ...(context.recovered?[[t('工具恢复次数'),context.recovered]]:[]),
        ...(Number.isFinite(context.historyPairs)?[
          [t('活跃问答对'),context.historyPairs],[t('可恢复问答对'),context.archivedPairs],
          [t('已移除问答对'),context.historyEvicted],[t('按需恢复字符'),context.recalledChars],
          ...(context.predictedMessages?[[document.documentElement.lang==='en'?'Earlier excerpts':'预选历史消息',context.predictedMessages],
            [document.documentElement.lang==='en'?'Excerpt characters':'预选历史字符',context.predictedChars]]:[]),
          [t('临时材料与指令字符'),context.ephemeralChars]
        ]:[[t('丢弃的历史记录'),context.historyDropped]]), [t('工具结果字符'), context.toolChars],
        [t('裁剪字符'), context.trimmedChars], [t('重复调用去重'), context.deduplicated], [t('工具结果复用'), context.cacheHits]
      ] : [])
    ]) cells.push(el('dt', null, name), el('dd', null, number(value)));
    $('usageNote').textContent = Number.isFinite(state.standardCredits)?t('按 Astra Standard 每百万普通输入、缓存读取和输出 200 / 10 / 1,000 积分估算。实际额度以服务商为准。'):active?.provider==='agy'?t('回复步骤不等于模型请求数。缓存和思考用量按 agy 原样展示，不重复累计。'):context ? t('字符、字节和重复调用数量仅描述本轮处理过程，无法直接换算为额度节省。') : '';
    $('counts').replaceChildren(...cells);
  }

  function renderModels(choice) {
    const selected = ['codex','agy'].includes(choice.provider) ? choice.provider+':' + (choice.model || '') : choice.provider;
    const options = [new Option(t('Codex 默认模型'), 'codex:')];
    for (const item of state.connection.models) {
      if (item.id) options.push(new Option(item.name || item.id, 'codex:' + item.id));
    }
    if(state.google?.ready){
      for(const item of state.google.models)options.push(new Option('AGY · '+item.name,'agy:'+item.id));
    } else options.push(new Option(t('检测 Antigravity…'),'detectGoogle'));
    if (state.api.ready || choice.provider === 'api') {
      options.push(new Option('API · ' + (choice.provider === 'api' ? choice.model : state.api.model), 'api'));
    }
    options.push(new Option(t('本地验证'), 'local'), new Option(t('设置其他模型 API…'), 'configure'));
    if (!options.some(option => option.value === selected)) options.push(new Option(choice.model, selected));
    if (options.length !== model.length || options.some((o, i) => o.value !== model[i].value || o.text !== model[i].text)) {
      model.replaceChildren(...options);
    }
    model.value = selected;
    const allowed=choice.provider==='codex'?state.connection.models.find(m=>m.id===choice.model)?.efforts||[]:[];
    const effort=$('effort'),names={xhigh:t('极高'),high:t('高'),medium:t('中'),low:t('低')};
    const levels=[new Option(t('模型默认'),''),...allowed.map(k=>new Option(names[k]&&names[k].toLowerCase()!==k?names[k]+' · '+k:k,k))];
    const inline=$('quickEffort');
    if(levels.length!==effort.length||levels.some((o,i)=>o.text!==effort[i].text||o.value!==effort[i].value)){
      effort.replaceChildren(...levels);
      inline.replaceChildren(...levels.map(o=>new Option(o.text,o.value)));
    }
    inline.value=effort.value=choice.effort||'';
    $('levelChoice').hidden=!allowed.length||!!active;
    $('levelText').textContent=choice.effort?names[choice.effort]||choice.effort:t('推理');
    $('levelChoice').title=t('推理强度')+' · '+(inline.selectedOptions[0]?.text||t('模型默认'));
    $('effortRow').hidden=!allowed.length;
    $('effortHelp').hidden=!!allowed.length||choice.provider!=='codex';
    $('modelPicker').title = $('modelText').textContent = model.selectedOptions[0].text+(active&&choice.provider==='codex'&&choice.effort?' · '+(names[choice.effort]||choice.effort):'');
    mode.value = choice.provider === 'local' ? 'read-only' : choice.mode;
    $('modeText').textContent = mode.selectedOptions[0].text;
    $('modePicker').classList.toggle('write', mode.value === 'workspace-write');
    prefetch.checked = choice.prefetch !== 'off';
  }

  let draftState='';
  function trackDrafts(){
    const keys=new Set(tasks.unsent());
    if(prompt.value.trim())keys.add(draftKey(state));
    for(const [id,text] of drafts)if(text.trim())keys.add(id);
    const ids=state.sessions.filter(t=>keys.has(t.id)).map(t=>t.id);
    const mark={ids,dirty:keys.size>0,english:document.documentElement.lang==='en'};
    const signature=JSON.stringify(mark);
    if(signature===draftState)return;
    draftState=signature;
    bridge.draftStatus(mark).catch(()=>{if(draftState===signature)draftState='';});
  }

  const full=()=>!state?.busy&&state?.activeCount>=2;
  const busyHint=()=>t('已有两项任务运行，可先写草稿或打开任务队列');

  // Show elapsed time for the active turn, including a task that was
  // allowed to run in the background. No periodic IPC or model requests.
  let timeId,started;
  function showTime(){
    const clock=$('turnClock');
    const since=state.busy&&active?.status==='running'?active.updatedAt:null;
    if(!Number.isFinite(since)){
      clearInterval(timeId);
      timeId=started=undefined;
      clock.hidden=true;
      return;
    }
    clock.title=document.documentElement.lang==='en'?'Elapsed this turn':'本轮已用时间';
    if(started===since)return;
    clearInterval(timeId);
    started=since;
    const tick=()=>{
      const s=Math.max(0,Math.floor((Date.now()-started)/1000));
      clock.textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
    };
    tick();
    clock.hidden=false;
    timeId=setInterval(tick,1000);
  }

  function controls() {
    if (!state) return;
    if (!full() && $('warning').hasAttribute('data-capacity')) warn();
    trackDrafts();
    const archived = !!active && !state.canContinue && !state.busy;
    const choice = active || settings;
    const local = choice.provider === 'local';
    const disabled = locked();
    const fixed = disabled || !!active;
    const missingProject = !local && !state.cwd;
    const navigating = !!state.resolving || pending;
    $('title').disabled = navigating || !active || local;
    const count = state.activeCount ?? state.sessions.filter(s => s.status === 'running').length;
    $('activeCount').hidden = count === 0;
    $('activeCount').textContent = count;
    $('taskTab').title = count + t(' 个任务运行中，最多两个。相同项目仅可并行执行只读任务。');
    for (const id of ['chooseProject', 'welcomeProject', 'project', 'newTask', 'resumeNew']) $(id).disabled = navigating;
    $('demo').disabled = disabled || full();
    $('resumeTask').hidden = !archived || local;
    $('resumeTask').disabled = disabled;
    $('resumeNotice').hidden = active?.status !== 'draft' || !!active?.branchOf;
    $('reconnect').disabled = disabled || !!state.connection.checking;
    $('connectGoogle').disabled=disabled||!!state.google?.checking||!!(active?.provider==='agy'&&state.canContinue&&state.google?.ready);
    $('quickEffort').disabled=$('effort').disabled=fixed;
    for (const button of document.querySelectorAll('#history button')) button.disabled = navigating;
    for (const input of $('apiForm').elements) if (!input.hasAttribute('data-close')) input.disabled = fixed;
    $('clearApi').disabled = fixed;
    $('settingsHint').hidden = !active;
    $('composer').hidden = archived;
    $('archived').hidden = !archived;
    $('archiveText').textContent = active?.checkpoint ? t('已载入检查点。') : local ? t('本地验证已结束。') : t('历史会话');
    $('keys').hidden = archived || local;
    $('keys').textContent = state.followUps?.canAdd ? t('Enter 排队 · Shift + Enter 换行 · Esc 停止')
      : state.busy ? t('Enter 换行 · Esc 停止') : full() ? t('两项运行中 · 可先写草稿') : t('Enter 发送 · Shift + Enter 换行');
    model.disabled = fixed;
    mode.disabled = fixed || local || choice.provider==='agy';
    prefetch.disabled = fixed || local || choice.provider==='agy';
    prompt.disabled = pending || state.resolving || local || archived;
    prompt.placeholder = state.followUps?.canAdd ? t('写下追问，按 Enter 加入队列…')
      : state.busy ? t('可以先写追问，本轮结束后手动发送…') : local ? t('用两个临时文件验证预读效果，无需模型或项目。')
      : active ? t('继续当前任务…') : t('描述任务，拖入材料，或用 @ 引用工作区文件…');
    $('createFolder').disabled=navigating;
    tasks.sync(choice,disabled);
    browserDesk.sync(state,choice,disabled);
    jobs.sync(state);
    harness.sync(state,choice);
    anticipation.sync(state,choice);
    branches.sync(state,disabled);
    const change=$('switchModel');
    change.hidden=!active||local||active.status==='draft'||!state.messages.some(m=>m.role==='assistant'&&m.text);
    change.disabled=disabled;
    if(!change.hidden){
      change.title=t('切换模型并创建分支');
      change.setAttribute('aria-label',$('modelText').textContent+' · '+change.title);
    }
    followUps.sync(state,active,pending||stopping||state.resolving);
    quick.sync(state);
    trail.sync(state);
    $('scope').textContent = active?.checkpoint ? t('本地检查点 · 仅查看差异不会修改文件') : local ? t('本地验证 · 不调用模型')
      : choice.provider==='agy'?t('Antigravity · 隔离的只读文字任务')
      : choice.provider === 'api' ? (choice.mode==='workspace-write'? t('API · 将直接修改文件，材料会发往所选服务'): t('模型 API · 项目内容可能发送到所选地址'))
      : choice.mode === 'workspace-write' ? t('改动直接写入项目。仅部分小文本改动可在本轮审查或撤销。')
      : t('Codex · 只读访问');
    $('scope').classList.toggle('write', choice.mode === 'workspace-write');
    review.sync(state, disabled);
    extensions.sync(state, disabled, fixed);
    const runningTool=state.messages.findLast(m=>m.role==='tool'&&m.status==='running');
    $('progressText').textContent = stopping ? t('正在停止…') : runningTool ? [runningTool.name,runningTool.detail].filter(Boolean).join(' · ') : t('正在处理…');
    const send = $('send');
    send.disabled = state.busy ? stopping : disabled || full() || archived || tasks.loading() || (!local && !prompt.value.trim());
    send.classList.toggle('busy', state.busy);
    const label = state.busy ? t('停止任务 (Esc)') : full() ? busyHint() : local ? t('运行本地验证') : missingProject ? t('新建独立工作区并发送') : t('发送任务 (Enter)');
    send.title = label;
    send.setAttribute('aria-label', label);
    send.replaceChildren(icon(state.busy ? 'stop' : 'arrow'));
  }

  function render(next) {
    const before = state;
    const changed = before?.activeId !== next.activeId;
    if(changed)reading.leave(before,next,following);
    state = next;
    tasks.enter(state,before);
    active = state.sessions.find(item => item.id === state.activeId) || null;
    if (changed || (before && before.cwd !== state.cwd)) {
      if (before && prompt.value) drafts.set(draftKey(before), prompt.value);
      const key = draftKey(state);
      // First project selection can carry a draft written before choosing a folder.
      // Follow-up drafts are isolated by task, including a restored history entry.
      const firstProject = before && !before.activeId && !before.cwd && !active && state.cwd;
      const resume = before?.activeId && active?.resumedFrom === before.activeId && active.status === 'draft';
      if ((firstProject || resume) && !drafts.has(key) && drafts.has(draftKey(before))) {
        drafts.set(key, drafts.get(draftKey(before)));
        drafts.delete(draftKey(before));
      }
      if (!active && before) {
        settings.mode = 'read-only';
        if (settings.provider === 'local') settings = { ...defaults };
      }
      prompt.value = drafts.get(key) || '';
      drafts.delete(key);
      stopping = false;
      warn();
    }
    if(before)for(const task of before.sessions){
      if(drafts.has(task.id)&&!state.sessions.some(t=>t.id===task.id))drafts.delete(task.id);
    }
    if (before?.connection.checking && !state.connection.checking) warn();
    if (!state.busy) stopping = false;
    if (!state.api.ready && settings.provider === 'api') settings = { ...defaults };
    const name = folder(state.cwd);
    $('projectName').textContent = state.cwd ? name : t('选择本地项目');
    $('welcomeProject').title = $('chooseProject').title = $('project').title = state.cwd ? t('切换项目 · ') + state.cwd : t('打开文件夹 (Ctrl+O)');
    $('project').textContent = active?.provider === 'local' && !active.checkpoint ? t('示例项目') : name;
    $('demoLabel').textContent = active?.provider === 'local' && !active.checkpoint ? t('重新验证') : t('本地验证');
    if (changed) endRename();
    const nameText = (active?.provider === 'local' ? t(active.title) : active?.title) || t('新任务');
    $('title').textContent = nameText;
    $('title').title = active && active.provider !== 'local' ? nameText+' · '+t('重命名任务 (F2)') : nameText;
    const running = !active && state.sessions.some(s => s.status === 'running' && s.cwd === state.cwd);
    $('hint').textContent = $('projectName').textContent;
    $('projectBusy').hidden = !running;
    panels.sync(state);
    connection();
    if (changed) collapsed.delete(active?.cwd || state.cwd || '');
    if (changed || before?.cwd !== state.cwd || JSON.stringify(before?.sessions) !== JSON.stringify(state.sessions)) renderHistory();
    renderModels(active || settings);
    controls();
    renderMessages(changed);
    if(changed)branches.sync(state,locked());
    chat.sync(changed);
    if(changed&&reading.enter(state))following=false;
    stats();
    updateScroll();
    if (!before || changed || (before.busy && !state.busy && document.activeElement === document.body)) focusPrompt();
  }

  function endRename() {
    editingTitle = null;
    $('titleEdit').hidden = true;
    $('title').hidden = false;
  }

  $('title').onclick = () => {
    if (!active || $('title').disabled) return;
    editingTitle = active.id;
    $('title').hidden = true;
    const field = $('titleEdit');
    field.hidden = false;
    field.value = active.title;
    field.select();
  };
  $('titleEdit').onblur = endRename;
  $('titleEdit').onkeydown = event => {
    if (event.isComposing || event.keyCode === 229 || !['Enter','Escape'].includes(event.key)) return;
    event.preventDefault();
    const id = editingTitle;
    const value = event.target.value.trim();
    endRename();
    if (event.key === 'Enter' && id && id === active?.id && value !== active.title)
      invoke(() => bridge.organizeTask({action:'title',id,value}), undefined, true);
    focusPrompt();
  };

  function newTask() {
    navigate(() => bridge.newTask(), () => {
      settings.mode = 'read-only';
      if (settings.provider === 'local') {
        settings = { ...defaults };
        if (!prompt.value && drafts.has(draftKey(state))) {
          prompt.value = drafts.get(draftKey(state));
          drafts.delete(draftKey(state));
        }
      }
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

  function openProject(id) {
    navigate(() => bridge.openProjectFromTask(id), () => {
      settings.mode = 'read-only';
      renderModels(active || settings);
      requestAnimationFrame(focusPrompt);
    });
  }

  async function stop() {
    if (!state?.busy || stopping) return;
    stopping = true;
    controls();
    try {
      await bridge.stop({taskId:state.activeId,turn:state.followUps?.turn||null});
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
    if (full()) return warn(busyHint(), true);
    const { provider, model, effort, mode, prefetch, taskType = 'auto', gitHistory = false } = active || settings;
    if (provider === 'local') return demo();
    if (tasks.loading())return;
    const text = prompt.value.trim();
    if (!text) return focusPrompt();
    if (provider === 'codex' && state.connection.checking) return warn(t('正在检测 Codex 登录状态，请稍后发送。'));
    if (provider === 'codex' && !state.connection.ready) return openSettings();
    if (provider === 'agy' && !state.google?.ready) return openSettings();
    if (provider === 'api' && !state.api.ready) return openSettings(true);
    review.beforeRun(() => {
      const original = prompt.value;
      const origin = draftKey(state);
      const {data,clear}=tasks.collect();
      data.browserTicket=browserDesk.ticket();
      data.useNotes=harness.useNotes();
      data.execution=harness.execution();
      data.anticipate=anticipation.enabled();
      data.cacheRatio=extensions.cacheRatio();
      const autoFolder=!state.cwd;
      prompt.value = '';
      invoke(async () => {
        try {
          if(autoFolder)await bridge.createFolder();
          const taskId=await bridge.run({ text, provider, model, effort, mode, prefetch, taskType, gitHistory: ranked(prefetch) && gitHistory,...data });
          clear(taskId);
          browserDesk.clear();
          harness.sent();
        } catch (error) {
          if (!autoFolder && draftKey(state) !== origin) {
            if (!drafts.has(origin)) drafts.set(origin, original);
          } else if (!prompt.value) prompt.value = original;
          throw error;
        }
      }).finally(focusPrompt);
    });
  }

  $('newTask').onclick = $('resumeNew').onclick = newTask;
  $('createFolder').onclick = () => navigate(()=>bridge.createFolder(),()=>requestAnimationFrame(focusPrompt));
  $('welcomeProject').onclick = $('chooseProject').onclick = $('project').onclick = chooseProject;
  $('send').onclick = send;
  $('demo').onclick = () => {
    if ($('settings').open) $('settings').close();
    demo();
  };
  $('dismiss').onclick = () => warn();
  $('stats').onclick = () => {
    renderMeter({$,el},state,active);
    $('metrics').showModal();
  };
  $('turnUsage').ontoggle = () => {
    if ($('metrics').open) renderMeter({$,el},state,active);
  };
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
  $('connectGoogle').onclick=()=>invoke(()=>bridge.connectGoogle());
  $('switchModel').onclick=()=>{
    const index=state.messages.findLastIndex(m=>m.role==='assistant'&&m.text);
    if(active&&index>=0)branches.show(active.id,index);
  };
  $('effort').onchange=$('quickEffort').onchange=event=>{
    if(active||settings.provider!=='codex')return;
    settings.effort=event.target.value;
    selectedEfforts.set(settings.model,settings.effort);
    renderModels(settings);
  };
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
    const stream=protocol!=='gemini'&&$('apiStream').checked;
    invoke(() => bridge.configureApi({ endpoint, model: apiModel, apiKey, protocol, contextBudget,stream }), () => {
      settings = { ...settings, provider: 'api', model: apiModel, mode: 'read-only' };
      renderModels(settings);
      connection();
      $('settings').close();
      requestAnimationFrame(focusPrompt);
    });
  };

  function setModel(value) {
    if(value==='detectGoogle'){
      renderModels(settings);
      openSettings();
      $('connectGoogle').focus();
      return;
    }
    if (value === 'configure') {
      renderModels(settings);
      return openSettings(true);
    }
    const provider = value.startsWith('codex:') ? 'codex' : value.startsWith('agy:')?'agy':value;
    settings = {
      ...settings, provider, mode: 'read-only',
      effort:'',model: provider === 'codex' ? value.slice(6) : provider==='agy'?value.slice(4):provider === 'api' ? state.api.model : ''
    };
    const prior=provider==='codex'&&selectedEfforts.get(settings.model);
    if(prior&&state.connection.models.find(m=>m.id===settings.model)?.efforts?.includes(prior))settings.effort=prior;
    if (provider === 'local') {
      if (prompt.value) drafts.set(draftKey(state), prompt.value);
      prompt.value = '';
    } else if (!prompt.value && drafts.has(draftKey(state))) {
      prompt.value = drafts.get(draftKey(state));
      drafts.delete(draftKey(state));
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
  stream.onscroll = () => {
    following = !reading.restoring() && stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 60;
    $('latest').hidden = following || messages.hidden;
  };
  $('latest').onclick = () => {
    reading.stop();
    following = true;
    updateScroll();
  };
  new ResizeObserver(updateScroll).observe(stream);
  prompt.oninput = () => {
    if(state)trackDrafts();
    anticipation.schedule();
    followUps.input();
    if (state && !locked()) $('send').disabled = full() || tasks.loading() || !prompt.value.trim();
  };
  prompt.onkeydown = event => {
    if (event.defaultPrevented) return;
    if (state?.busy) {
      if (state.followUps?.canAdd && event.key==='Enter' && !event.shiftKey && !event.altKey &&
          !event.isComposing && event.keyCode!==229) {
        event.preventDefault();
        if (!event.repeat) followUps.submitText(event.ctrlKey || event.metaKey);
      }
      return;
    }
    if (event.key === 'ArrowUp' && !event.isComposing && event.keyCode!==229 && !event.ctrlKey &&
      !event.metaKey && !event.altKey && !event.shiftKey && !prompt.value) {
      const previous = state.messages.findLast(entry=>entry.role==='user');
      if (previous?.text) {
        event.preventDefault();
        chat.reuse(previous.text);
      }
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      if (!event.repeat && !state?.busy) send();
    }
  };
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.repeat || document.querySelector('dialog[open]')) return;
    if (event.key === 'F2' && !editingTitle && !$('title').disabled && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      $('title').click();
      return;
    }
    if (event.key === 'Escape') {
      if (!$('chatSearch').hidden) return chat.close();
      if (panels.isOpen()) panels.close();
      else if (state?.busy) stop();
      else warn();
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const command = { k: () => quick.open(), p: () => quick.open('files'), f: chat.open, n: newTask, o: chooseProject, b: () => $('sidebarToggle').click(), '`': () => $('toggleTerminal').click() }[event.key.toLowerCase()];
    if (command) {
      event.preventDefault();
      command();
    }
  });

  async function start() {
    try {
      const unsubscribe = bridge.onState(transcriptUpdates({
        getState:()=>bridge.getState(),current:()=>state,render,
        append(next,index) {
          state=next;
          renderMessages(false,index);
          updateScroll();
        },
        fail:error=>warn(errorText(error))
      }));
      window.addEventListener('pagehide', () => unsubscribe(), { once: true });
      await migratePins();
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
