'use strict';

// This panel only views the snapshot supplied by the main process.
// It never reads a path, applies a patch, or treats diff text as HTML.
function createReviewPanel({ $, el, icon, bridge, invoke, warn }) {
  const dialog = $('review');
  const list = $('fileChanges');
  const labels = () => ({ added: t('新增'), modified: t('修改'), deleted: t('删除') });
  const effects = () => ({
    added: t('将从项目中删除本轮新增的文件。'),
    modified: t('将用本轮开始前的快照覆盖该文件。'),
    deleted: t('将在原位置恢复本轮删除的文件。')
  });
  let state;
  let disabled = true;
  let awaiting = null;
  let undoFile = null;
  let queuedRun = null;
  let displayed = null;

  function pendingTask() {
    if (state?.reviewPending) return state.reviewPending;
    return state?.review?.files.some(f => f.status === 'pending') ? state.activeId : null;
  }

  function error(message = '') {
    $('reviewError').textContent = message;
    $('reviewError').hidden = !message;
  }

  function counts(added, removed) {
    const span = el('span', 'change-counts');
    span.append(el('span', 'plus', '+' + added), el('span', 'minus', '−' + removed));
    span.setAttribute('aria-label', t('新增 ') + added + t(' 行，删除 ') + removed + t(' 行'));
    return span;
  }

  function renderDiff(text) {
    if (!text) return el('p', 'reason', t('没有可显示的文本差异。'));
    const diff = el('div', 'diff');
    diff.tabIndex = 0;
    diff.setAttribute('aria-label', t('统一差异，左栏为原行号，右栏为新行号'));
    const block = el('pre');
    const lines = text.split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    let from, to;
    for (const line of lines) {
      const range = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      let oldNumber = '';
      let newNumber = '';
      let style = 'meta';
      if (range) {
        from = Number(range[1]);
        to = Number(range[2]);
        style = 'hunk';
      } else if (from !== undefined) {
        if (line.startsWith('+')) {
          style = 'addition';
          newNumber = to++;
        } else if (line.startsWith('-')) {
          style = 'removal';
          oldNumber = from++;
        } else if (line.startsWith(' ')) {
          style = 'context';
          oldNumber = from++;
          newNumber = to++;
        }
      }
      const row = el('span', style, line);
      row.dataset.numbers = String(oldNumber).padStart(5) + ' ' + String(newNumber).padStart(5);
      block.append(row);
    }
    diff.append(block);
    return diff;
  }

  function resolve(file, action) {
    if (disabled || !state.review?.files.some(f => f.id === file.id && f.status === 'pending')) return;
    error();
    invoke(() => bridge.resolveChange({ id: file.id, action }));
  }

  function confirmRemoval(file) {
    if (disabled || !file.canUndo) return;
    undoFile = file;
    $('undoPath').textContent = file.path;
    $('undoEffect').textContent = effects()[file.kind] + t(' 同期由其他工具写入的内容也可能受影响。');
    $('undoConfirm').showModal();
  }

  function makeEntry(file) {
    const entry = el('details', 'change');
    entry.dataset.fileId = file.id;
    const summary = el('summary');
    const kind = el('span', 'change-kind', labels()[file.kind]);
    const path = el('bdi', 'file-path', file.path);
    path.title = file.path;
    summary.append(icon('right'), kind, path, counts(file.added, file.removed));
    const status = el('span', 'resolution', { pending: t('待审查'), undone: t('已撤销'), kept: t('已保留') }[file.status]);
    summary.append(status);
    entry.append(summary);

    // Only materialize the larger line-by-line diff when the file is opened.
    entry.addEventListener('toggle', () => {
      if (entry.open && !entry.querySelector('.file-body')) {
        const body = el('div', 'file-body');
        body.append(renderDiff(file.diff));
        if (file.reason || (file.status === 'pending' && !file.canUndo)) {
          body.append(el('p', 'reason', file.reason || t('此文件无法自动撤销。')));
        }
        if (file.status === 'pending') {
          const actions = el('div', 'file-actions');
          const keep = el('button', 'secondary', t('保留改动'));
          const undo = el('button', 'text-button danger', t('撤销改动'));
          keep.dataset.action = 'keep';
          undo.dataset.action = 'undo';
          keep.title = t('保留当前文件，结束此文件的审查');
          undo.title = file.canUndo ? t('查看撤销确认') : (file.reason || t('无法撤销'));
          keep.disabled = disabled;
          undo.disabled = disabled || !file.canUndo;
          undo.dataset.blocked = String(!file.canUndo);
          keep.onclick = () => resolve(file, 'keep');
          undo.onclick = () => confirmRemoval(file);
          actions.append(undo, keep);
          body.append(actions);
        }
        entry.append(body);
      }
    });
    return entry;
  }

  function fillDialog() {
    const review = state.review;
    if (!review || displayed === review) return;
    const { files, note } = review;
    const initial = !displayed;
    const scroll = list.scrollTop;
    const first = files.find(f => f.status === 'pending') || files[0];
    const rows = files.map((file, i) => {
      const old = displayed?.files[i];
      const row = list.children[i];
      if (row && old?.id === file.id && old.status === file.status &&
          old.canUndo === file.canUndo && old.reason === file.reason) return row;
      if (old?.id === file.id && old.canUndo && !file.canUndo && file.status === 'pending') {
        error(t('未撤销 ') + file.path + t('。') + (file.reason || t('请手动检查文件。')));
      }
      const entry = makeEntry(file);
      entry.open = initial ? file === first : !!row?.open;
      return entry;
    });
    displayed = review;
    for (const [i, row] of rows.entries()) {
      const prior = list.children[i];
      if (!prior) list.append(row);
      else if (prior !== row) prior.replaceWith(row);
    }
    while (list.childElementCount > files.length) list.lastElementChild.remove();
    list.scrollTop = initial ? 0 : scroll;
    $('reviewNote').textContent = note || t('仅显示本轮期间检测到的部分小文本改动，可能包含其他编辑器的写入。');
    $('reviewOverview').replaceChildren(...Array.from($('reviewSummary').childNodes, n => n.cloneNode(true)));
    if (initial && first) {
      requestAnimationFrame(() => list.children[files.indexOf(first)]?.querySelector('summary').scrollIntoView({ block: 'nearest' }));
    }
  }

  function show() {
    if (!state.review || dialog.open) return;
    error();
    fillDialog();
    dialog.showModal();
  }

  function open() {
    if (disabled) return;
    if (state.review) return show();
    const id = pendingTask();
    if (!id) return;
    awaiting = id;
    invoke(() => bridge.openTask(id)).finally(() => { awaiting = null; });
  }

  function sync(next, blocked) {
    state = next;
    disabled = blocked;
    const review = state.review;
    const pending = pendingTask();
    const bar = $('reviewBar');
    const summary = $('reviewSummary');
    bar.hidden = state.busy || (!review && !pending);
    if (!bar.hidden) {
      if (review) {
        const files = review.files;
        const remaining = files.filter(file => file.status === 'pending').length;
        const added = files.reduce((sum, f) => sum + f.added, 0);
        const removed = files.reduce((sum, f) => sum + f.removed, 0);
        summary.replaceChildren(el('strong', null, files.length ? t('工作区改动 · ') + files.length + t(' 个文件') : t('本轮无可审查文件')));
        if (files.length) {
          summary.append(counts(added, removed), el('span', 'review-status', remaining ? remaining + t(' 个待审查') : t('已处理')));
        }
        $('openReview').textContent = remaining ? t('审查改动') : t('查看详情');
      } else {
        summary.textContent = t('上一轮还有文件改动待审查');
        $('openReview').textContent = t('返回审查');
      }
      bar.classList.toggle('unresolved', !!pending);
      $('openReview').disabled = disabled;
    }
    if (dialog.open && review) {
      fillDialog();
      for (const button of list.querySelectorAll('button')) button.disabled = disabled || button.dataset.blocked === 'true';
    } else if (dialog.open) {
      $('undoConfirm').close();
      dialog.close();
    }
    if (awaiting && state.activeId === awaiting && review && !disabled) show();
  }

  function beforeRun(action) {
    if (disabled) return;
    const id = pendingTask();
    if (!id) return action();
    const task = state.sessions.find(s => s.id === id);
    queuedRun = { id, action };
    $('replaceTask').textContent = task?.title || t('上一次任务');
    $('replaceReview').showModal();
  }

  $('confirmUndo').onclick = () => {
    $('undoConfirm').close();
    if (undoFile) resolve(undoFile, 'undo');
  };
  $('undoConfirm').onclose = () => { undoFile = null; };
  dialog.onclose = () => {
    displayed = null;
    list.replaceChildren();
  };
  $('openReview').onclick = open;
  $('reviewFirst').onclick = () => {
    $('replaceReview').close();
    open();
  };
  $('runAnyway').onclick = () => {
    const next = queuedRun;
    $('replaceReview').close();
    if (!next || disabled) return;
    if (next.id === pendingTask()) next.action();
    else warn(t('快照状态已改变，请重新确认任务。'));
  };
  $('replaceReview').onclose = () => { queuedRun = null; };
  return { sync, pendingTask, error, beforeRun, open };
}
