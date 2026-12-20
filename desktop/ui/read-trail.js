'use strict';

// Only actual read_file events belong here. A cache hit by itself cannot
// distinguish a prediction from reuse of an earlier foreground read.
function createReadTrail({ $, el, icon, openFile, reference }) {
  const words = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
  const strip = $('readTrail');
  const toggle = el('button', 'rt-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-controls', 'readTrailDialog');
  toggle.addEventListener('click', open);
  strip.append(toggle);

  const dialog = el('dialog');
  dialog.id = 'readTrailDialog';
  dialog.setAttribute('aria-labelledby', 'readTrailTitle');
  const header = el('header');
  const title = el('h2');
  title.id = 'readTrailTitle';
  const close = el('button', 'icon-button');
  close.type = 'button';
  close.append(icon('close'));
  close.onclick = () => dialog.close();
  header.append(title, close);
  const stats = el('div', 'rt-overview');
  const list = el('ol', 'rt-list');
  list.tabIndex = 0;
  const note = el('p', 'rt-note');
  dialog.append(header, stats, list, note);
  document.body.append(dialog);
  let reads = [], view, previous = '', project = '', live = false;
  const name = () => words('读取轨迹', 'Read trail');

  function classify(entry) {
    if (entry.status === 'error') return ['error', words('读取失败', 'Failed')];
    if (entry.status === 'running') return ['pending', t('进行中')];
    const cached = entry.source === 'swan_completed_hit';
    const joined = entry.source === 'swan_inflight_coalesced';
    if ((cached || joined) && Number.isFinite(entry.prediction?.score)) {
      return ['forecast', words('预测命中', 'Prediction hit')];
    }
    if (cached) return ['reuse', t('缓存命中')];
    if (joined) return ['reuse', words('合并读取', 'Joined read')];
    if (entry.source === 'batch_duplicate') return ['reuse', words('批内去重', 'Batch reuse')];
    if (entry.source === 'direct_execution') return ['direct', words('直接读取', 'Direct read')];
    return ['unknown', words('来源未报告', 'Source unknown')];
  }

  // The desktop sends display paths. Refuse redactions, truncation boundaries,
  // paths outside the workspace and unverified paths from failed calls.
  function actionPath(entry) {
    const raw = entry.detail;
    if (!live || entry.status !== 'done' || typeof raw !== 'string' || raw.length >= (view.provider === 'api' ? 300 : 240)
        || raw !== raw.trim() || /[:\x00-\x1f\uFFFD]|工作区外|\[(?:redacted|已隐藏)\]/i.test(raw)) return '';
    const path = raw.replaceAll('\\', '/');
    return path.split('/').every(s => s && s !== '.' && s !== '..') ? path : '';
  }

  function reasonText(p) {
    const labels = {
      'task-path':'任务中的路径', 'task-module':'任务中的模块', habit:'工作习惯', import: '相对导入', call: '函数调用', 'test-pair': '关联测试', 'entry-pair': '入口文件配对', 'graph-peer': '相邻依赖',
      grep: '搜索结果', definition: '符号定义', 'symbol-file':'符号同名文件', 'git-cochange': 'Git 共同改动', listed: '目录项',
      caller: '调用方', 'test-file': '测试文件'
    };
    const clues = Array.isArray(p.reasons) ? p.reasons.filter(k => Object.hasOwn(labels, k)).map(k => t(labels[k])) : [];
    const rank = Number.isInteger(p.rank) && Number.isInteger(p.candidates) ? t('候选排名 ') + p.rank + '/' + p.candidates : '';
    return [clues.join(words('、', ', ')), t('评分 ') + p.score + '/100', rank].filter(Boolean).join('  ·  ');
  }

  function row({ entry, kind, label, file }, index) {
    const item = el('li', 'rt-row rt-' + kind);
    const mark = el('span', 'rt-index', String(index + 1).padStart(2, '0'));
    const body = el('div', 'rt-body');
    body.append(el('div', 'rt-path', file));
    const meta = el('div', 'rt-meta');
    meta.append(el('span', 'rt-kind', label));
    if (kind === 'forecast' && entry.source === 'swan_inflight_coalesced') {
      meta.append(el('span', '', words('合并读取', 'Joined read')));
    }
    if (Number.isFinite(entry.waitMs)) meta.append(el('span', 'rt-time', entry.waitMs.toFixed(1) + ' ms'));
    body.append(meta);
    if (kind === 'forecast') {
      const why = el('div', 'rt-why', reasonText(entry.prediction));
      why.title = words('评分表示排序优先级，并非命中概率。', 'The score ranks candidates and does not represent a probability.');
      body.append(why);
    }
    item.append(mark, body);
    const rel = actionPath(entry);
    if (rel) {
      const actions = el('div', 'rt-buttons');
      const task = view.id, cwd = project;
      for (const [fn, hint, glyph] of [
        [openFile, words('预览', 'Preview'), icon('read')],
        [reference, words('引用', 'Mention'), el('span', 'rt-at', '@')]
      ]) {
        if (typeof fn !== 'function' || (fn === reference && $('prompt').disabled)) continue;
        const button = el('button', 'rt-action');
        button.type = 'button';
        button.setAttribute('aria-label', hint + ' ' + rel);
        button.append(glyph, el('span', '', hint));
        button.onclick = () => {
          if (!live || view.id !== task || cwd !== project || rel !== actionPath(entry)) return;
          dialog.close();
          fn(rel);
        };
        actions.append(button);
      }
      item.append(actions);
    }
    return item;
  }

  function details() {
    const follow = list.scrollHeight - list.scrollTop - list.clientHeight < 18;
    title.textContent = name();
    close.setAttribute('aria-label', words('关闭', 'Close'));
    const modes = [
      ['', words('读取请求', 'Read requests')],
      ['forecast', words('预测命中', 'Prediction hits')],
      ['reuse', words('其他复用', 'Other reuse')]
    ];
    stats.replaceChildren(...modes.map(([kind, label]) => {
      const value = kind ? reads.filter(r => r.kind === kind).length : reads.length;
      const cell = el('div', 'rt-' + (kind || 'total'));
      cell.append(el('strong', '', value), el('span', '', label));
      return cell;
    }));
    const focused = list.contains(document.activeElement) && document.activeElement.getAttribute('aria-label');
    list.replaceChildren(...reads.map(row));
    if (focused) [...list.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === focused)?.focus({ preventScroll: true });
    if (follow) list.scrollTop = list.scrollHeight;
    note.textContent = view.provider === 'local'
      ? words('本地示例使用临时文件，不会打开当前项目的同名文件。', 'The demo uses temporary files. Matching names in your project are never opened.')
      : !live ? words('这是历史读取记录。仅在当前项目的活动任务中可以预览或引用文件。', 'Archived read history. Preview and mention files in a live task in the current project.')
      : words('按工具调用顺序排列。只有明确返回预测依据的复用才计为预测命中。', 'Listed in tool-call order. Only reuse with recorded prediction evidence counts as a prediction hit.');
  }

  function open() {
    if (!reads.length || !view || document.querySelector('dialog[open]')) return;
    details();
    dialog.showModal();
    list.scrollTop = 0;
  }

  function sync(state) {
    const session = state.sessions.find(s => s.id === state.activeId);
    if (session?.id !== view?.id || project !== state.cwd) dialog.close();
    view = session;
    project = state.cwd;
    live = Boolean(project && view && view.cwd === project && ['api', 'codex'].includes(view.provider)
      && !view.checkpoint && (state.canContinue || state.busy) && !state.resolving);
    // Antigravity's read_file opens a temporary source, with no project
    // path or Foreshadow cache metadata. Keep it in the turn's tool log.
    const events = session && session.provider!=='agy' ? state.messages.filter(m => m.role === 'tool' && m.name === 'read_file') : [];
    const stamp = JSON.stringify([view?.id, project, live, $('prompt').disabled, document.documentElement.lang, events]);
    if (stamp === previous) return;
    previous = stamp;
    reads = events.map(entry => {
      const [kind, label] = classify(entry);
      const file = typeof entry.detail === 'string' && entry.detail && entry.detail !== '.' ? entry.detail : words('路径未报告', 'Path unavailable');
      return { entry, kind, label, file };
    });
    strip.hidden = !reads.length;
    if (strip.hidden) {
      toggle.replaceChildren();
      dialog.close();
      return;
    }
    const samples = el('span', 'rt-flow');
    for (const { kind, label, file } of reads.slice(-3)) {
      if (samples.childElementCount) samples.append(icon('right'));
      const node = el('span', 'rt-node rt-' + kind);
      node.title = file + ' · ' + label;
      node.append(el('i'), el('span', 'ellipsis', file.split(/[\\/]/).at(-1) || file));
      samples.append(node);
    }
    const count = reads.filter(r => r.kind === 'forecast' || r.kind === 'reuse').length;
    const summary = words('复用 ' + count + '/' + reads.length, count + '/' + reads.length + ' reused');
    toggle.setAttribute('aria-label', name() + ' · ' + summary);
    toggle.replaceChildren(icon('flow'), el('strong', '', name()), samples, el('span', 'rt-count', summary), icon('down'));
    if (dialog.open) details();
  }

  return { sync, open };
}
