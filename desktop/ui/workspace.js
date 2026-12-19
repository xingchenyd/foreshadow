'use strict';

function createWorkspacePanels({ $, bridge, el, icon, folder, errorText, chooseProject }) {
  const inspector = $('inspector');
  const tree = $('tree');
  let state;
  let pane = '';
  let treeGeneration = 0;
  let selected = '', selectedRange;
  let previewGeneration = 0;
  let gitGeneration = 0;
  let git;
  let commandPending = false;
  let gitPending = false;
  let confirm;

  function confirmAction(title, note, value, label, action) {
    $('actionDialogTitle').textContent = title;
    $('actionNote').textContent = note;
    $('actionValue').textContent = value;
    $('confirmAction').textContent = label;
    confirm = action;
    $('actionDialog').showModal();
  }
  $('confirmAction').onclick = () => {
    const run = confirm;
    $('actionDialog').close();
    run?.();
  };
  $('actionDialog').onclose = () => { confirm = null; };

  function showError(message = '') {
    $('panelError').textContent = message;
    $('panelError').hidden = !message;
  }

  function tab(files) {
    $('history').hidden = files;
    $('explorer').hidden = !files;
    $('taskTab').setAttribute('aria-pressed', String(!files));
    $('fileTab').setAttribute('aria-pressed', String(files));
    if (files && !tree.childElementCount) refreshTree();
  }

  function empty(text, action, label) {
    const section = el('div', 'empty-panel');
    section.append(el('p', '', text));
    if (action) {
      const button = el('button', 'text-button', label);
      button.onclick = action;
      section.append(button);
    }
    return section;
  }

  function refreshTree() {
    ++treeGeneration;
    tree.replaceChildren();
    if ($('explorer').hidden) return;
    if (!state.cwd) {
      tree.append(empty(t('打开一个文件夹，浏览项目内容。'), chooseProject, t('选择项目')));
      return;
    }
    loadFolder('', tree, 0);
  }

  async function loadFolder(path, parent, depth) {
    const generation = treeGeneration;
    parent.replaceChildren(el('p', 'tree-message', t('正在读取…')));
    try {
      const entries = await bridge.listFiles(path);
      if (generation !== treeGeneration) return;
      const items = document.createDocumentFragment();
      for (const entry of entries) {
        const row = el('button', 'tree-entry');
        row.title = entry.path;
        row.dataset.path = entry.path;
        if (entry.isDirectory) {
          row.append(icon('right'), icon('folder'));
          row.setAttribute('aria-expanded', 'false');
        } else {
          row.classList.add('leaf');
          row.append(icon(/\.(js|jsx|ts|tsx|cjs|mjs|py|go|rs|java|html|css|json|cpp|h)$/i.test(entry.name) ? 'code' : 'files'));
          if (entry.path === selected) row.setAttribute('aria-current', 'true');
        }
        row.append(el('span', 'ellipsis', entry.name));
        items.append(row);
        if (!entry.isDirectory) {
          row.onclick = () => preview(entry.path);
          continue;
        }
        const group = el('div', depth < 7 ? 'subtree' : '');
        group.hidden = true;
        items.append(group);
        row.onclick = () => {
          group.hidden = !group.hidden;
          row.setAttribute('aria-expanded', String(!group.hidden));
          if (!group.hidden && !group.childElementCount) loadFolder(entry.path, group, depth + 1);
        };
      }
      if (!entries.length) items.append(el('p', 'tree-message', t('无可见文件')));
      parent.replaceChildren(items);
    } catch (error) {
      if (generation !== treeGeneration) return;
      parent.replaceChildren(empty(errorText(error), () => loadFolder(path, parent, depth), t('重试')));
    }
  }

  function openPane(name) {
    pane = name;
    showError();
    inspector.hidden = !name;
    for (const tab of inspector.querySelectorAll('[data-pane]')) {
      const match = tab.dataset.pane === name;
      tab.setAttribute('aria-pressed', String(match));
      $(tab.dataset.pane + 'Pane').hidden = !match;
    }
    $('toggleTerminal').setAttribute('aria-pressed', String(name === 'console'));
    $('openGit').setAttribute('aria-pressed', String(name === 'git'));
    if (name === 'git') refreshGit();
    if (name === 'console') {
      terminal();
      $('command').focus();
    }
    if (name === 'preview' && !selected) {
      tab(true);
      $('fileBody').replaceChildren(empty(t('在文件树中选择文件即可预览。')));
    }
  }

  async function preview(path,range) {
    if (!path) return;
    const sequence = ++previewGeneration;
    selected = path;
    selectedRange = range;
    for (const entry of tree.querySelectorAll('.leaf')) {
      if (entry.dataset.path === path) entry.setAttribute('aria-current', 'true');
      else entry.removeAttribute('aria-current');
    }
    openPane('preview');
    const body = $('fileBody');
    $('refreshFile').disabled = $('copyPath').disabled = false;
    $('citeFile').disabled = true;
    $('previewPath').textContent = $('previewPath').title = path;
    body.replaceChildren(empty(t('正在读取文件…')));
    $('fileStatus').textContent = '';
    try {
      const result = await bridge.previewFile(path);
      if (sequence !== previewGeneration) return;
      const lines = result.content.split(/\r?\n/);
      if (lines.at(-1) === '') lines.pop();
      const code = el('pre');
      // One text node per column keeps long files inexpensive and lets users
      // copy file content without accidentally including the line numbers.
      const source=el('span','source',result.content);
      const line=range?.start;
      if(line&&line<=lines.length){
        const offsets=[0];
        for(let i=0;i<result.content.length;i++)if(result.content.charCodeAt(i)===10)offsets.push(i+1);
        const start=offsets[line-1],end=offsets[range.end]??result.content.length;
        source.replaceChildren(result.content.slice(0,start),el('mark','file-reference',result.content.slice(start,end)),result.content.slice(end));
        source.dataset.range='#L'+line+(range.end>line?'-L'+Math.min(range.end,lines.length):'');
      }
      code.append(el('span', 'line-numbers', lines.map((_, n) => n + 1).join('\n')),source);
      body.replaceChildren(lines.length ? code : empty(t('这个文件为空。')));
      $('citeFile').disabled = false;
      body.scrollTo(0,source.dataset.range?Math.max(line-4,0)*parseFloat(getComputedStyle(code).lineHeight):0);
      $('fileStatus').textContent = t('只读 · ') + lines.length + t(' 行') + (result.truncated ? t(' · 仅预览部分内容') : '');
    } catch (error) {
      if (sequence === previewGeneration) body.replaceChildren(empty(errorText(error)));
    }
  }

  function renderGit() {
    $('gitControls').hidden = !git;
    $('openGit').hidden = !state.cwd || !git;
    $('branch').textContent = git?.branch || 'Git';
    $('gitCount').hidden = !git?.changes.length;
    $('gitCount').textContent = git?.total || git?.changes.length || '';
    if (!git) return;
    $('openGit').title = t('分支与工作区 · ') + git.branch;
    $('gitMessage').textContent = t('当前分支  ') + (git.branch || t('分离的 HEAD'));
    const branches = git.branches.filter(name => name !== git.branch);
    $('branchSelect').replaceChildren(new Option(t('选择其他本地分支'), ''), ...branches.map(name => new Option(name, name)));
    $('gitHeading').textContent = t('工作区改动 · ') + (git.total ?? git.changes.length) + (git.total > git.changes.length ? t('（显示前 500 条）') : '');
    const rows = document.createDocumentFragment();
    for (const change of git.changes) {
      const row = el('button', 'git-file');
      row.title = change.path;
      const badge = el('span', 'git-status', change.status);
      if (change.status.includes('D')) badge.classList.add('minus');
      else if (/[A?]/.test(change.status)) badge.classList.add('plus');
      row.append(badge, el('span', 'ellipsis', change.path));
      row.onclick = () => preview(change.path);
      rows.append(row);
    }
    if (!git.changes.length) rows.append(empty(t('工作区没有未提交的改动。')));
    $('gitChanges').replaceChildren(rows);
    gitButtons();
  }

  function projectBusy() {
    return state.sessions.some(s => s.status === 'running' && s.cwd === state.cwd);
  }

  function gitButtons() {
    const blocked = !git || gitPending || projectBusy() || state.resolving || state.terminal?.running;
    $('switchBranch').disabled = blocked || !$('branchSelect').value;
    $('createBranch').disabled = blocked || !$('branchName').value.trim();
    $('branchName').disabled = $('branchSelect').disabled = blocked;
  }

  async function refreshGit() {
    const generation = ++gitGeneration;
    if (!state.cwd) {
      git = null;
      renderGit();
      $('gitMessage').textContent = t('请先选择本地项目。');
      return;
    }
    if (pane === 'git') showError();
    try {
      const info = await bridge.gitInfo();
      if (generation !== gitGeneration) return;
      git = info;
      renderGit();
      if (!git) $('gitMessage').textContent = t('当前项目没有可用的 Git 仓库。');
    } catch (error) {
      if (generation !== gitGeneration) return;
      git = null;
      renderGit();
      $('gitMessage').textContent = errorText(error);
    }
  }

  function switchBranch(create) {
    const name = create ? $('branchName').value.trim() : $('branchSelect').value;
    const label = create ? t('新建并切换') : t('切换分支');
    const cwd = state.cwd;
    confirmAction(label, t('将切换当前工作目录的文件。请先核对分支及未提交的改动。'), cwd + '\n' + git.branch + ' → ' + name, label, async () => {
      if (gitPending || cwd !== state.cwd) return;
      gitPending = true;
      gitButtons();
      try {
        await bridge.switchBranch({ name, create });
        $('branchName').value = '';
        clearPreview();
        refreshTree();
        await refreshGit();
      } catch (error) {
        showError(errorText(error));
      } finally {
        gitPending = false;
        gitButtons();
      }
    });
  }

  function terminal() {
    const result = state.terminal;
    const busy = !!result?.running;
    const same = result?.cwd === state.cwd;
    const output = $('commandOutput');
    const log = $('consoleLog');
    const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    $('toggleTerminal').classList.toggle('live', busy);
    $('terminalCwd').textContent = state.cwd || t('请先选择一个本地项目。');
    $('commandStatus').textContent = busy ? (same ? t('执行中') : t('其他项目正在执行')) :
      same && Number.isInteger(result?.exitCode) ? t('退出码 ') + result.exitCode : '';
    $('commandText').textContent = same && result?.command ? 'PS > ' + result.command : '';
    const text = same && result?.command ? result.output || '' : t('每条命令使用独立进程，结束后不会保留当前目录或变量。');
    if (output.textContent !== text) {
      output.textContent = text;
      if (follow) log.scrollTop = log.scrollHeight;
    }
    $('command').disabled = busy || commandPending || !state.cwd;
    $('runCommand').disabled = $('command').disabled || !$('command').value.trim();
    $('runCommand').hidden = same && busy;
    $('stopCommand').hidden = !same || !busy;
  }

  function runCommand() {
    const command = $('command').value.trim();
    const cwd = state.cwd;
    if (!command || !cwd || state.terminal?.running || commandPending) return;
    confirmAction(t('在本机执行命令？'), t('PowerShell 将使用你的系统权限执行，不受模型只读设置限制。请核对目录和命令。'), cwd + '\n\n' + command, t('执行命令'), async () => {
      if (cwd !== state.cwd || commandPending || state.terminal?.running) return;
      commandPending = true;
      showError();
      terminal();
      try {
        await bridge.runCommand(command);
        if (cwd === state.cwd) $('command').value = '';
      } catch (error) {
        showError(errorText(error));
      } finally {
        commandPending = false;
        terminal();
      }
    });
  }

  function clearPreview() {
    selected = '';
    selectedRange = undefined;
    ++previewGeneration;
    $('previewPath').textContent = t('文件预览');
    $('previewPath').title = '';
    $('citeFile').disabled = $('refreshFile').disabled = $('copyPath').disabled = true;
    $('fileBody').replaceChildren();
    $('fileStatus').textContent = '';
  }

  function sync(next) {
    const before = state;
    state = next;
    if (before?.cwd !== next.cwd) {
      openPane('');
      $('command').value = $('branchName').value = '';
      clearPreview();
      $('treeTitle').title = next.cwd;
      $('treeTitle').textContent = next.cwd ? folder(next.cwd) : t('项目文件');
      refreshTree();
      git = null;
      renderGit();
      refreshGit();
    } else if ((before?.busy && !next.busy) || (before?.resolving && !next.resolving) ||
               (before?.terminal?.running && !next.terminal?.running)) {
      refreshGit();
      if (pane === 'preview' && selected) $('fileStatus').textContent = t('项目可能已更新 · 点击刷新查看最新内容');
    }
    gitButtons();
    terminal();
  }

  $('taskTab').onclick = () => tab(false);
  $('fileTab').onclick = () => tab(true);
  $('refreshTree').onclick = refreshTree;
  $('openGit').onclick = () => openPane(pane === 'git' ? '' : 'git');
  $('toggleTerminal').onclick = () => openPane(pane === 'console' ? '' : 'console');
  $('closeInspector').onclick = () => openPane('');
  inspector.querySelectorAll('[data-pane]').forEach(btn => { btn.onclick = () => openPane(btn.dataset.pane); });
  $('refreshFile').onclick = () => preview(selected, selectedRange);
  $('copyPath').onclick = async () => {
    try {
      await navigator.clipboard.writeText(selected);
      $('fileStatus').textContent = t('已复制相对路径');
    } catch {
      $('fileStatus').textContent = selected;
    }
  };
  $('refreshGit').onclick = refreshGit;
  $('branchSelect').onchange = $('branchName').oninput = gitButtons;
  $('switchBranch').onclick = () => switchBranch(false);
  $('createBranch').onclick = () => switchBranch(true);
  $('command').oninput = terminal;
  $('runCommand').onclick = runCommand;
  $('stopCommand').onclick = async () => {
    try { await bridge.stopCommand(); } catch (error) { showError(errorText(error)); }
  };
  $('command').onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !event.repeat) {
      event.preventDefault();
      runCommand();
    }
  };
  function translate() {
    if (!selected) $('previewPath').textContent = t('文件预览');
    if (!state.cwd) {
      $('treeTitle').textContent = t('项目文件');
      refreshTree();
    }
    if (pane === 'preview') {
      if (selected) preview(selected, selectedRange);
      else openPane('preview');
    }
    if (git) renderGit();
    else if (pane === 'git') refreshGit();
    terminal();
  }

  return { sync, translate, confirmAction, preview, selected: () => selected,
    isOpen: () => !!pane, close: () => openPane(''), tasks: () => tab(false) };
}
