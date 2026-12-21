'use strict';

// One picker for commands, recent work and file names. Paths stay local until
// the user decides to put a reference in a message and presses Send.
function createQuickAccess({ $, el, icon, bridge, prompt, panels, examples, chooseProject, openTask, openProject, errorText }) {
  const tr = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
  const dialog = el('dialog', 'quick-dialog');
  dialog.id = 'quickDialog';
  const search = el('input');
  search.id = 'quickQuery';
  search.type = 'text';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.maxLength = 160;
  const head = el('div', 'quick-head');
  const close = el('button', 'quick-escape','Esc');
  close.onclick = () => dialog.close();
  head.append(icon('search'), search, close);
  const tabs = el('div', 'quick-tabs');
  const list = el('div', 'quick-list');
  list.id = 'quickList';
  const foot = el('footer');
  dialog.append(head,tabs,list,foot);
  document.body.append(dialog);
  const popup = $('completions');
  const inlineList = el('div','quick-list');
  inlineList.id = 'inlineList';
  const inlineNote = el('footer');
  popup.append(inlineList,inlineNote);
  for(const [input,target] of [[search,list],[prompt,inlineList]]) {
    input.setAttribute('aria-controls',target.id);
    input.setAttribute('aria-autocomplete','list');
    target.setAttribute('role','listbox');
  }

  let state, mode = 'all', token = null, rows = [], cursor = 0, serial = 0, timer;
  const canWrite = () => !!state && !prompt.disabled && !$('composer').hidden;
  const label = () => ({
    all:tr('操作','Actions'),tasks:tr('任务','Tasks'),projects:tr('项目','Projects'),files:tr('文件','Files')
  });
  const draftText = () => [
    ['report','files',tr('写文档','Write a report'),examples().report],
    ['data','chart',tr('分析数据','Analyze data'),examples().analysis],
    ['app','code',tr('开发应用','Build an app'),examples().app],
    ['slides','slides',tr('做演示','Create slides'),examples().slides],
    ['overview','read',tr('了解项目','Explore project'),examples().overview],
    ['flow','flow',tr('追踪调用','Trace calls'),examples().flow],
    ['review','search',tr('审查改动','Review changes'),examples().review],
    ['test','check',tr('补充测试','Plan tests'),tr('找出当前实现中还没有覆盖的边界条件，给出最小测试用例和运行命令。','Find uncovered edge cases, propose minimal tests and give the commands to run them.')],
    ['debug','code',tr('排查报错','Diagnose an error'),tr('请根据下面的报错定位原因，先给出复现步骤和最小修复方案。\n','Trace the error below to its cause. Provide reproduction steps and a minimal fix first.\n')],
    ['explain','spark',tr('解释选段','Explain a range'),tr('请只读取我引用的文件和行号范围，说明输入、处理过程与输出。','Read only the referenced files and line ranges. Explain the inputs, logic and outputs.')]
  ];

  function invalidate() { serial++; clearTimeout(timer); }
  function hideInline() {
    if (!token) return;
    token = null;
    invalidate();
    popup.hidden = true;
    prompt.removeAttribute('aria-activedescendant');
    prompt.removeAttribute('aria-expanded');
  }
  function replace(text, from=prompt.selectionStart, to=prompt.selectionEnd) {
    if(!canWrite()) return;
    hideInline();
    if(window.innerWidth < 1100) panels.close();
    prompt.focus({preventScroll:true});
    const separator = from > 0 && !/\s/.test(prompt.value[from-1]) ? ' ' : '';
    prompt.setRangeText(separator+text,from,to,'end');
    prompt.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function reference(path, span='', where=null) {
    if(!canWrite() || !state.cwd || !path) return;
    const name = /[\s"@#]/.test(path) ? JSON.stringify(path) : path;
    replace('@'+name+span+' ',where?.from ?? prompt.value.length,where?.to ?? prompt.value.length);
  }
  function open(modeName='all') {
    if(!state || (document.querySelector('dialog[open]') && !dialog.open)) return;
    hideInline();
    mode = modeName;
    search.value = '';
    if(!dialog.open) dialog.showModal();
    selectTab(mode);
    search.focus();
  }
  function selectTab(key) {
    mode=key;
    tabs.replaceChildren();
    for(const [id,text] of Object.entries(label())) {
      const button = el('button','quick-tab',text);
      button.dataset.group=id;
      button.setAttribute('aria-pressed',String(id===mode));
      button.onclick=()=>{selectTab(id);search.focus();};
      tabs.append(button);
    }
    search.placeholder=({
      all:tr('搜索操作、任务、对话或最近项目','Search actions, tasks, messages or projects'),
      tasks:tr('搜索任务标题、项目名或问答原文','Search titles, projects or message text'),
      projects:tr('按项目名或目录查找','Find a project by name or folder'),
      files:tr('输入文件名或路径，例如 cart.ts','File name or path, e.g. cart.ts')
    })[mode];
    dialog.setAttribute('aria-label',search.placeholder);
    search.setAttribute('aria-label',search.placeholder);
    close.setAttribute('aria-label',tr('关闭','Close'));
    refresh();
  }
  function fileRow(path) {
    const at=path.lastIndexOf('/');
    return {title:path.slice(at+1),detail:at<0?'./':path.slice(0,at+1),path,icon:'code',
      action:()=>panels.preview(path)};
  }
  function shortPath(path) {
    const pieces=path.split(/[\\/]/).filter(Boolean);
    return pieces.length>3?'…/'+pieces.slice(-2).join('/'):path;
  }
  function taskRows() {
    return state.sessions.map(item=>({
      taskId:item.id,title:item.provider==='local'?t(item.title):item.title,
      detail:item.cwd?shortPath(item.cwd):tr('本地验证','Local demo'),filter:item.cwd,full:item.cwd,
      icon:item.status==='running'?'bolt':'clock',
      key:item.status==='running'?tr('运行中','Running'):'',
      action:()=>openTask(item.id)
    }));
  }
  function projectRows() {
    const seen=new Set();
    return state.sessions.filter(s=>{
      if(!s.cwd || s.provider==='local' || seen.has(s.cwd))return false;
      seen.add(s.cwd);return true;
    }).map(item=>({title:item.cwd.split(/[\\/]/).filter(Boolean).at(-1)||item.cwd,
      detail:shortPath(item.cwd),filter:item.cwd,full:item.cwd, icon:'folder',key:tr('新任务','New task'),action:()=>openProject(item.id)}));
  }
  function commands() {
    return [
      ['chooseProject','folder','打开项目','Open project','Ctrl O'],
      ['newTask','edit','新建任务','New task','Ctrl N'],
      ['findProjectFile','files','查找项目文件','Find file','Ctrl P'],
      ['findInChat','search','在对话中查找','Find in chat','Ctrl F'],
      ['trail','flow','查看读取轨迹','Read trail',''],
      ['openReview','check','审查本轮改动','Review this turn',''],
      ['resumeTask','resume','恢复为新任务','Resume as new task',''],
      $('contextSettings').hidden
        ? ['prefetchOptions','bolt','预读与任务设置','Read-ahead settings','']
        : ['prefetchOptions','bolt','材料与上下文','Material and context',''],
      ['openGit','flow','分支与工作区','Git and changes',''],
      ['toggleTerminal','terminal','命令终端','Terminal','Ctrl '+String.fromCharCode(96)],
      ['stats','chart','工具与模型用量','Tools and usage',''],
      ['connections','settings','模型与 MCP 设置','Models and MCP settings',''],
      ['checkpointsButton','bookmark','项目检查点','Checkpoints',''],
      ['themeToggle','sun','切换深浅主题','Switch theme',''],
      ['demo','play','本地验证预读','Local prefetch demo','']
    ].flatMap(([id,symbol,zh,en,key])=>{
      const target=id==='trail'?document.querySelector('#readTrail .rt-toggle'):$(id);
      if(!target || target.hidden || target.disabled ||
        (id==='trail' && $('readTrail').hidden) || (id==='openReview' && $('reviewBar').hidden) ||
        (id==='prefetchOptions' && $('composer').hidden))return [];
      return [{title:tr(zh,en),filter:zh+' '+en,icon:symbol,key,action:()=>target.click()}];
    });
  }
  function showRows(entries, note, empty, keepSelection=false) {
    const inline=!!token;
    const host=inline?inlineList:list;
    const field=inline?prompt:search;
    const prior=keepSelection&&rows[cursor];
    const top=host.scrollTop;
    rows=entries;
    cursor=prior?Math.max(0,entries.indexOf(prior)):0;
    host.replaceChildren();
    field.removeAttribute('aria-activedescendant');
    (inline?inlineNote:foot).textContent=note;
    if(!entries.length) host.append(el('div','quick-none',empty||tr('没有匹配项','No matches')));
    entries.forEach((item,i)=>{
      const row=el('div','quick-item');
      row.setAttribute('role','option');
      row.id=host.id+'-'+i;
      row.title=item.full||item.path||item.detail||item.title;
      row.dataset.index=i;
      const name=el('div','quick-name');
      name.append(el('strong','ellipsis',item.title));
      if(item.detail)name.append(el('small','ellipsis',item.detail));
      row.append(icon(item.icon),name);
      if(item.key)row.append(el('kbd','',language.shortcut(item.key)));
      const arrow=icon('right');arrow.classList.add('quick-enter');row.append(arrow);
      row.onpointermove=()=>{if(cursor!==i) highlight(i,false);};
      row.onmousedown=e=>e.preventDefault();
      row.onclick=()=>pick(i);
      host.append(row);
    });
    host.scrollTop=keepSelection?top:0;
    if(rows.length)highlight(cursor,!keepSelection);
  }
  function highlight(index,scroll=true) {
    const host=token?inlineList:list;
    cursor=(index+rows.length)%rows.length;
    for(const [i,row] of [...host.children].entries())row.setAttribute('aria-selected',String(i===cursor));
    const selected=host.children[cursor];
    (token?prompt:search).setAttribute('aria-activedescendant',selected.id);
    if(scroll)selected.scrollIntoView({block:'nearest'});
  }
  function pick(i,asReference=false) {
    const item=rows[i], match=token;
    if(!item)return;
    if(!match)dialog.close();
    if(item.path && (match || asReference) && canWrite())return reference(item.path,'',match);
    if(match)hideInline();
    item.action?.();
  }
  function refresh() {
    invalidate();
    const id=serial;
    const context=token;
    const query=(context?context.query:search.value).trim().toLowerCase();
    const matches=a=>[a.title,a.detail,a.filter].join(' ').toLowerCase().includes(query);
    const help=tr('↑ ↓ 选择　Enter 打开　Esc 关闭','↑ ↓ Select     Enter Open     Esc Close');
    if(context?.prefix==='/') {
      const choices=draftText().map(([code,symbol,title,body])=>({title,icon:symbol,filter:code,
        key:'/'+code,action:()=>replace(body,context.from,context.to)}));
      showRows(choices.filter(matches),tr('只填入草稿，确认后再发送','Inserts a draft. You decide when to send.'));
    } else if(context || mode==='files') {
      if(!state.cwd){
        return showRows([{title:tr('先选择项目','Choose project first'),icon:'folder',action:chooseProject}],help);
      }
      showRows([], '',tr('正在查找文件…','Finding files…'));
      timer=setTimeout(async()=>{
        try {
          const {paths,truncated}=await bridge.findFiles({query,limit:context?12:45});
          if(id!==serial)return;
          const note=context?tr('Enter 引用相对路径，不附加文件内容','Enter inserts a path only, without file contents'):
            canWrite()?tr('Enter 预览　Shift + Enter 引用路径','Enter Preview     Shift + Enter Mention'):help;
          showRows(paths.map(fileRow),note+(truncated?tr(' · 部分结果',' · Partial results'):''));
        } catch(e) {if(id===serial)showRows([], '',t(errorText(e)));}
      },query?90:0);
    } else {
      const actions=commands(), projects=projectRows(), tasks=taskRows();
      const results=mode==='tasks'?tasks:mode==='projects'?projects:
        query?[...actions,...projects,...tasks]:[...actions.slice(0,3),...projects.slice(0,3),...actions.slice(3)];
      // Keep title and action matches instantaneous. Append only new
      // conversation matches so an async result cannot move a selection.
      const direct=results.filter(matches);
      const phrase=search.value.trim();
      if(mode==='projects'||!phrase||mode==='all'&&phrase.length<2){
        return showRows(direct,help);
      }
      const pending=tr('正在查找对话…','Searching conversations…');
      showRows(direct,help,pending);
      timer=setTimeout(async()=>{
        try {
          const hits=await bridge.findTaskText(phrase);
          if(id!==serial||!dialog.open)return;
          const byId=new Map(hits.map(h=>[h.id,h]));
          const extra=[];
          for(const item of tasks){
            const hit=byId.get(item.taskId);
            if(!hit||direct.includes(item))continue;
            extra.push({...item,detail:hit.snippet,
              key:hit.role==='user'?tr('提问','You'):tr('回答','Answer'),
              action:()=>openTask(item.taskId,{...hit,phrase})});
          }
          showRows([...direct,...extra],help,undefined,true);
        } catch(e) {
          if(id===serial&&dialog.open)showRows(direct,help,t(errorText(e)),true);
        }
      },100);
    }
  }

  function menuKey(e) {
    if(e.isComposing || e.keyCode===229)return;
    if(e.key==='Escape' && token) {
      e.preventDefault();e.stopPropagation();hideInline();
    } else if(['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault();
      if(rows.length)highlight(cursor+(e.key==='ArrowDown'?1:-1));
    } else if((e.key==='Enter' || (token && e.key==='Tab' && rows.length)) && !(token && e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      if(!e.repeat && rows.length)pick(cursor,e.shiftKey);
      else if(token && !rows.length)hideInline();
    }
  }
  function complete() {
    if(!canWrite() || document.activeElement!==prompt || prompt.selectionStart!==prompt.selectionEnd)return hideInline();
    const to=prompt.selectionStart;
    const match=/(?:^|\s|[\u3000-\u9fff，。！？])([@/])([^\s@]{0,150})$/u.exec(prompt.value.slice(0,to));
    if(!match || (match[1]==='/' && (match[2].includes('/') || prompt.value.slice(0,to-match[2].length-1).trim())))return hideInline();
    if(token?.to===to && token.query===match[2] && token.prefix===match[1])return;
    token={prefix:match[1],query:match[2],from:to-1-match[2].length,to};
    popup.hidden=false;
    prompt.setAttribute('aria-expanded','true');
    refresh();
  }
  function insertPicker(prefix) {
    if(!canWrite())return;
    if(prefix==='@' && !state.cwd)return chooseProject();
    // Opening a menu with the toolbar does not modify the draft on Escape.
    hideInline();
    prompt.focus();
    token={prefix,query:'',from:prompt.value.length,to:prompt.value.length};
    popup.hidden=false;
    prompt.setAttribute('aria-expanded','true');
    refresh();
  }

  function selectedLines() {
    const source=$('fileBody').querySelector('.source'),selection=window.getSelection();
    if(!source || !selection.rangeCount || selection.isCollapsed)return '';
    const range=selection.getRangeAt(0);
    if(!source.contains(range.startContainer) || !source.contains(range.endContainer))return '';
    const prior=document.createRange();
    prior.selectNodeContents(source);
    prior.setEnd(range.startContainer,range.startOffset);
    const from=prior.toString().split('\n').length;
    const to=from+range.toString().replace(/\n$/,'').split('\n').length-1;
    return '#L'+from+(from===to?'':'-L'+to);
  }
  $('citeFile').onmousedown=e=>e.preventDefault();
  $('citeFile').onclick=()=>reference(panels.selected(),selectedLines()||$('fileBody').querySelector('.source')?.dataset.range||'');
  $('mention').onclick=()=>insertPicker('@');
  $('slash').onclick=()=>insertPicker('/');
  $('quickOpen').onclick=()=>open();
  $('findProjectFile').onclick=()=>open('files');
  search.oninput=refresh;
  search.onkeydown=e=>{
    if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='p'){e.preventDefault();selectTab('files');}
    else menuKey(e);
  };
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  });
  dialog.onclose=()=>{
    if(dialog.open||token)return;
    invalidate();
    rows=[];list.replaceChildren();search.value='';
  };
  prompt.addEventListener('input',e=>{if(!e.isComposing)complete();});
  prompt.addEventListener('compositionend',complete);
  prompt.addEventListener('click',complete);
  prompt.addEventListener('keydown',e=>{
    if(!token)return;
    menuKey(e);
    if(!e.defaultPrevented && ['ArrowLeft','ArrowRight','Home','End','Tab'].includes(e.key))hideInline();
  });
  prompt.addEventListener('blur',hideInline);
  function sync(next) {
    if(state && (state.activeId!==next.activeId || state.cwd!==next.cwd)){
      hideInline();
      if(dialog.open)dialog.close();
    }
    const changed=!state || JSON.stringify(state.sessions)!==JSON.stringify(next.sessions);
    state=next;
    $('mention').disabled=$('slash').disabled=!canWrite();
    $('citeFile').hidden=!canWrite() || !state.cwd;
    $('citeFile').title=tr('引用文件或选中行的路径','Mention this file or selected lines by path');
    if(!canWrite())hideInline();
    if(changed && dialog.open && mode!=='files')refresh();
  }
  return {open,sync,reference,hideInline};
}
