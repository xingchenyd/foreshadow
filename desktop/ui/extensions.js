'use strict';

function createExtensions({ $, bridge, el, icon, invoke, panels, review, ranked, showSettingsError, settingsForTask, setStrategy }) {
  const tasks = () => ({ auto: t('自动判断'), explore: t('了解项目'), debug: t('排查问题'), edit: t('修改代码'), test: t('编写测试') });
  const reasons = () => ({
    'task-path':t('任务中的路径'), 'task-module':t('任务中的模块'), habit:t('工作习惯'), import: t('相对导入'), call: t('函数调用'), 'test-pair': t('关联测试'), 'entry-pair': t('入口文件配对'), 'graph-peer': t('相邻依赖'), grep: t('搜索结果'),
    definition: t('符号定义'), 'symbol-file':t('符号同名文件'), 'git-cochange': t('Git 共同改动'), listed: t('目录项'), caller: t('调用方'), 'test-file': t('测试文件')
  });
  const protocols = () => ({
    openai: [t('OpenAI 兼容'), t('以 /chat/completions 结尾'), 'https://…/v1/chat/completions'],
    anthropic: ['Anthropic', t('以 /v1/messages 结尾'), 'https://…/v1/messages'],
    gemini: ['Gemini', t('路径中的模型 ID 需与下方一致'), t('https://…/v1beta/models/模型ID:generateContent')]
  });
  let state;
  let disabled;
  let fixed;
  let editing = '';
  let checkpointKey;
  let serverKey;

  function setTab(mcp) {
    $('modelsTab').setAttribute('aria-pressed', String(!mcp));
    $('mcpTab').setAttribute('aria-pressed', String(mcp));
    $('modelSettings').hidden = mcp;
    $('mcpSettings').hidden = !mcp;
    showSettingsError();
    if (mcp) $('apiKey').value = '';
  }

  function protocolHint() {
    const [, hint, example] = protocols()[$('protocol').value];
    $('endpointHint').textContent = t('完整地址（') + hint + t('）');
    $('endpoint').placeholder = example;
  }

  function settingsOpen() {
    setTab(false);
    $('serverForm').reset();
    $('protocol').value = state.api.protocol || 'openai';
    $('contextBudget').value = String(state.api.contextBudget || 32000);
    protocolHint();
  }

  function serverList() {
    const fragment = document.createDocumentFragment();
    for (const server of state.servers || []) {
      const row = el('div', 'managed-item');
      const edit = el('button', 'managed-main');
      edit.title = t('编辑 ') + server.name;
      edit.append(el('strong', 'ellipsis', server.name), el('span', 'ellipsis', server.command));
      edit.onclick = () => {
        editing = server.name;
        $('serverName').value = server.name;
        $('serverName').readOnly = true;
        $('serverCommand').value = server.command;
        $('serverArgs').value = server.args.join('\n');
        $('serverEnabled').checked = server.enabled;
        $('serverCommand').focus();
      };
      const remove = el('button', 'icon-button danger');
      remove.append(icon('trash'));
      remove.title = t('移除插件');
      remove.setAttribute('aria-label', t('移除 ') + server.name);
      remove.onclick = () => panels.confirmAction(t('移除本地插件？'), t('新建会话不再加载此插件，磁盘上的程序不会被删除。'), server.name, t('移除'),
        () => invoke(() => bridge.removeServer(server.name), () => $('serverForm').reset()));
      row.append(edit, el('span', server.enabled ? 'tag' : 'task-meta', server.enabled ? t('已启用') : t('已停用')), remove);
      fragment.append(row);
    }
    $('serverList').replaceChildren(fragment);
  }

  $('modelsTab').onclick = () => setTab(false);
  $('mcpTab').onclick = () => setTab(true);
  // Restore the top before hiding the dialog. A later shortcut may focus
  // a specific field after opening, in which case native focus scrolls to it.
  $('settings').addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') {
      $('modelSettings').scrollTop = 0;
      $('mcpSettings').scrollTop = 0;
    }
  });
  $('protocol').onchange = protocolHint;
  $('serverForm').onreset = () => {
    editing = '';
    $('serverName').readOnly = false;
  };
  $('serverForm').onsubmit = event => {
    event.preventDefault();
    const name = $('serverName').value.trim();
    if (name.toLowerCase() === 'foreshadow') return showSettingsError(t('Foreshadow 是内置服务，请换一个名称。'));
    if (!editing && state.servers?.some(s => s.name === name)) return showSettingsError(t('名称已存在，点击已有插件即可编辑。'));
    const command = $('serverCommand').value.trim();
    const args = $('serverArgs').value.split(/\r?\n/).filter(Boolean);
    const enabled = $('serverEnabled').checked;
    const save = () => invoke(() => bridge.saveServer({ name, command, args, enabled }), () => $('serverForm').reset());
    if (enabled) panels.confirmAction(t('允许启动本地程序？'), t('此插件将在新建 Codex 会话时以本机权限运行。请确认程序及参数可信。'), [command, ...args].join('\n'), t('保存并启用'), save);
    else save();
  };

  function checkpoints() {
    const fragment = document.createDocumentFragment();
    for (const point of state.checkpoints || []) {
      const row = el('div', 'managed-item');
      const open = el('button', 'managed-main open-checkpoint');
      open.title = t('打开检查点 · ') + point.title;
      open.append(el('strong', 'ellipsis', point.title), el('span', 'ellipsis', point.count + t(' 个文件 · ') + new Date(point.createdAt).toLocaleString(document.documentElement.lang)));
      open.onclick = () => {
        $('checkpoints').close();
        if (point.id === state.checkpointActive && state.review) return review.open();
        review.beforeRun(() => invoke(() => bridge.openCheckpoint(point.id), () => {
          requestAnimationFrame(review.open);
        }));
      };
      const remove = el('button', 'icon-button delete-checkpoint danger');
      remove.title = t('删除检查点');
      remove.setAttribute('aria-label', t('删除检查点 ') + point.title);
      remove.append(icon('trash'));
      remove.onclick = () => panels.confirmAction(t('删除设备上的检查点？'), t('这份加密快照将被永久删除。当前项目文件不受影响。'), point.title, t('删除'), () => {
        $('checkpoints').close();
        invoke(() => bridge.deleteCheckpoint(point.id));
      });
      row.append(open, remove);
      fragment.append(row);
    }
    if (!fragment.childElementCount) fragment.append(el('p', 'panel-note', state.cwd ? t('还没有检查点。在文件审查中可保存当前快照。') : t('选择本地项目后可查看对应的检查点。')));
    $('checkpointList').replaceChildren(fragment);
  }

  $('checkpointsButton').onclick = () => $('checkpoints').showModal();
  $('saveCheckpoint').onclick = () => invoke(() => bridge.saveCheckpoint());
  $('resumeTask').onclick = () => panels.confirmAction(t('恢复为新的只读任务？'),
    t('将复制最近 6 组以内的对话。恢复不会调用模型。你发送追问时，这些上下文将一起发送给原服务。'), state.sessions.find(s => s.id === state.activeId)?.title,
    t('恢复任务'), () => invoke(() => bridge.resumeTask(), () => requestAnimationFrame(() => $('prompt').focus())));

  function strategyLabel(strategy) {
    return { adaptive: t('自适应预读'), smart: t('智能预读'), balanced: t('均衡预读'), off: t('预读') }[strategy] || t('预读');
  }

  function strategyInfo() {
    const strategy = $('prefetchStrategy').value;
    $('taskType').disabled = $('gitHistory').disabled = fixed || !ranked(strategy);
    $('strategyNote').textContent = {
      adaptive: t('按任务线索排序，再根据本次会话的实际命中和读取成本，决定是否提前读下一个文件。'),
      smart: t('依据当前任务、依赖与工具结果为候选文件排序。'),
      balanced: t('根据文件引用和明确的搜索结果预读。'),
      off: t('等待实际工具请求，不主动预读。')
    }[strategy];
  }
  const weights=new Map();
  const modelKey=()=>{const c=settingsForTask();return JSON.stringify([c.provider,c.provider==='api'?[state.api?.endpoint,state.api?.model]:c.model]);};
  $('prefetchOptions').onclick = () => {
    const choice = settingsForTask();
    $('prefetchStrategy').value = choice.prefetch || 'adaptive';
    $('taskType').value = choice.taskType || 'auto';
    $('gitHistory').checked = !!choice.gitHistory;
    const snapshots=choice.provider==='agy';
    $('preferencesTitle').textContent=snapshots?t('材料与上下文'):t('预读与任务');
    for(const id of ['prefetchStrategy','taskType','gitHistory'])$(id).closest('label').hidden=snapshots;
    $('strategyNote').hidden=$('prefetchNote').hidden=snapshots;
    $('snapshotNote').hidden=!snapshots;
    $('prefetchStrategy').disabled = fixed || snapshots;
    $('cacheWeight').value=String(weights.get(modelKey())??'');
    $('applyPrefetch').hidden = false;
    strategyInfo();
    $('preferences').showModal();
  };
  $('prefetchStrategy').onchange = strategyInfo;
  $('applyPrefetch').onclick = () => {
    const prefetch = $('prefetchStrategy').value;
    const weight=$('cacheWeight').value;
    if(weight==='')weights.delete(modelKey());else weights.set(modelKey(),Number(weight));
    if(!fixed&&settingsForTask().provider!=='agy')setStrategy(prefetch, $('taskType').value, $('gitHistory').checked);
    $('preferences').close();
  };

  function prediction(p) {
    const group = el('div', 'prediction');
    const clue = (p.reasons || []).map(reason => reasons()[reason] || reason).join(document.documentElement.lang === 'en' ? ', ' : '、');
    const info = [tasks()[p.taskType] || p.taskType, Number.isFinite(p.score) ? t('评分 ') + p.score + '/100' : '',
      p.rank && p.candidates ? t('候选排名 ') + p.rank + '/' + p.candidates : '', clue].filter(Boolean);
    group.textContent = [strategyLabel(settingsForTask().prefetch), ...info].join(' · ');
    return group;
  }

  function sync(next, blocked, frozen) {
    state = next;
    disabled = blocked;
    fixed = frozen;
    const cKey = JSON.stringify([state.cwd, state.checkpoints]);
    if (cKey !== checkpointKey) {
      checkpointKey = cKey;
      $('checkpointsProject').textContent = state.cwd;
      $('checkpointCount').textContent = state.checkpoints?.length || '';
      checkpoints();
    }
    $('checkpointsButton').disabled = disabled;
    $('saveCheckpoint').disabled = disabled || !!state.checkpointActive || !state.review?.files.some(f => f.status === 'pending');
    $('saveCheckpoint').textContent = state.checkpointActive ? t('已保存检查点') : t('保存检查点');
    const sKey = JSON.stringify(state.servers);
    if (sKey !== serverKey) { serverKey = sKey; serverList(); }
    for (const control of $('serverForm').elements) control.disabled = disabled;
    for (const button of $('serverList').querySelectorAll('button')) button.disabled = disabled;
    const choice = settingsForTask();
    const snapshots=choice.provider==='agy';
    const pref=$('prefetchOptions'),control=$('prefetch').closest('label');
    pref.disabled=choice.provider==='local';
    control.hidden=snapshots;
    $('contextSettings').hidden=!snapshots;
    pref.classList.toggle('context-options',snapshots);
    const title=strategyLabel(choice.prefetch||'adaptive');
    $('prefetchTitle').textContent=t('文件预读');
    control.title=title+' · '+t('根据工具返回的内容，尝试提前读取一个小文件');
    $('prefetch').ariaLabel=t('文件预读')+' · '+title;
    pref.title=snapshots?t('材料与上下文'):t('预读设置 · ')+title+' · '+(tasks()[choice.taskType]||t('自动判断'));
    pref.ariaLabel=snapshots?t('材料与上下文'):t('预读与任务设置');
  }
  function translate() {
    checkpointKey = null;
    serverKey = null;
    protocolHint();
  }
  return { sync, prediction, settingsOpen, translate, cacheRatio:()=>weights.get(modelKey()) };
}
