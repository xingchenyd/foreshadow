'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, session, safeStorage, shell, protocol, nativeImage } = require('electron');
const {parseFile,makeFile,artifactPath,newFolder} = require('./deliverables.cjs');
const {previewSite} = require('./web-preview.cjs');
const {projectRoot} = require('./project.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'foreshadow-preview',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
const documents=()=>app.getPath('documents');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const mac=process.platform==='darwin';
if(process.platform==='win32')app.setAppUserModelId('dev.foreshadow.agent');
if(mac){
  // Finder does not load a shell's startup files. Preserve explicit PATH entries.
  const paths=(process.env.PATH||'/usr/bin:/bin:/usr/sbin:/sbin').split(path.delimiter);
  process.env.PATH=[...new Set([...paths,'/opt/homebrew/bin','/usr/local/bin'])].join(path.delimiter);
}
const { Workbench } = require('./workbench.cjs');
const { CodexSession, findCodex } = require('./codex.cjs');
const { ApiSession, validateApi } = require('./api.cjs');

let windowRef;
let workspace;
let closing = false;
const {BrowserDesk}=require('./browser.cjs');
const browser=new BrowserDesk({owner:()=>windowRef,workspace:()=>workspace});
let memory,isolated;
const entry = path.join(__dirname,'ui','index.html');
const entryUrl = pathToFileURL(entry).href;
function wire() {
  const actions = {
    getState: () => workspace.getState(),
    isolated: input=>isolated.handle(input),
    browser: input=>browser.handle(input),
    jobAction: input=>workspace.jobAction(input),
    memory: input=>{
      const result=memory.action(input,workspace.cwd,workspace.active.history.tasks,workspace.active.current);
      if(input.action!=='inspect')workspace.notify();
      return result;
    },
    draftStatus: input=>workspace.draftStatus(input),
    parseMaterial: parseFile,
    prepareDraft: input => workspace.active.prepareDraft(input),
    inspectExcerpts: input => workspace.inspectExcerpts(input),
    async createFolder(){
      workspace.navigable();
      await workspace.selectProject(newFolder(documents()),{adoptDraft:true});
    },
    async saveAnswer({id,index,format}){
      const lane=workspace.active, task=lane.current;
      const msg=task?.messages?.[index];
      if(!task || task.id!==id || lane.pending || !Number.isInteger(index) || msg?.role!=='assistant')throw new Error('请在回复完成后再导出。');
      await workspace.exclusive(async()=>{
        const file=await makeFile(documents(),format,msg.text,task.title);
        task.messages.push({role:'artifact',text:file.name,size:file.size});
        task.messages=require('./history.cjs').retain(task.messages);
        lane.save();
      });
    },
    async showResult({id,name,action}){
      const task=workspace.active.current;
      if(!task || task.id!==id) throw new Error('请重新选择任务。');
      if(action==='folder'){
        const err=await shell.openPath(projectRoot(task.cwd));
        if(err)throw new Error('工作目录无法打开。');
        return;
      }
      if(action==='web' && (task.webFiles||task.outputs)?.includes(name) && /\.html?$/i.test(name)) {
        return previewSite(task.cwd,name,task.webFiles||task.outputs);
      }
      if(!task.messages.some(m=>m.role==='artifact'&&m.text===name))throw new Error('没有找到该成果。');
      const file=artifactPath(documents(),name);
      if(!fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()) throw new Error('导出文件已移动或删除。');
      if(action==='reveal') shell.showItemInFolder(file);
      else if(action==='open'){
        if(await shell.openPath(file)) throw new Error('未找到可打开此文件的应用。');
      }
    },
    async chooseProject() {
      workspace.navigable();
      const result = await dialog.showOpenDialog(windowRef, {title:'选择项目目录', properties:['openDirectory']});
      if (!result.canceled && result.filePaths.length) await workspace.selectProject(result.filePaths[0]);
    },
    // Keep the composer editable while an idle slot discovers the CLI.
    // Workbench reports readiness and connection errors through onState.
    newTask: () => {void workspace.newTask();},
    openTask: id => workspace.openTask(id),
    openProjectFromTask: id => workspace.openProjectFromTask(id),
    deleteTask: id => workspace.deleteTask(id),
    organizeTask: input => workspace.organizeTask(input),
    resolveChange: input => workspace.resolveChange(input),
    run: input => { workspace.run(input); return workspace.getState().activeId; },
    stop: input => workspace.stop(input),
    followUp: input => workspace.followUp(input),
    demo: () => workspace.demo(),
    reconnect: () => workspace.reconnect(),
    connectGoogle: () => workspace.connectGoogle(),
    configureApi: input => workspace.configureApi(input),
    clearApi: () => workspace.configureApi(null),
    branch: input=>workspace.branch(input),
    resumeTask: input => workspace.resumeTask(input),
    listFiles: rel => workspace.listFiles(rel),
    findTaskText: query => workspace.findTaskText(query),
    findFiles: options => workspace.findFiles(options),
    previewFile: rel => workspace.previewFile(rel),
    gitInfo: () => workspace.gitInfo(),
    switchBranch: options => workspace.switchBranch(options),
    runCommand: command => workspace.runCommand(command),
    stopCommand: () => workspace.stopCommand(),
    saveCheckpoint: () => workspace.saveCheckpoint(),
    openCheckpoint: id => workspace.openCheckpoint(id),
    deleteCheckpoint: id => workspace.deleteCheckpoint(id),
    saveServer: settings => workspace.saveServer(settings),
    removeServer: name => workspace.removeServer(name),
  };
  for (const [command,action] of Object.entries(actions)) {
    ipcMain.handle('agent:' + command, async (event,arg) => {
      if (closing || event.sender !== windowRef?.webContents ||
          event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== entryUrl) {
        return {ok:false,error:'当前窗口不可用。'};
      }
      try {
        const value = await action(arg);
        if (!['isolated','getState','listFiles','findFiles','findTaskText','previewFile','gitInfo','draftStatus','parseMaterial','prepareDraft','inspectExcerpts','showResult','browser','memory'].includes(command) && !event.sender.isDestroyed()) {
          event.sender.send('agent:state',workspace.getState());
        }
        return {ok:true,value};
      }
      catch (err) { return {ok:false,error:err?.message || '操作未完成。'}; }
    });
  }
}

function applicationIcon(){
  if(app.isPackaged)return nativeImage.createFromPath(path.join(__dirname,'ui','logo.png'));
  const {Resvg}=require('@resvg/resvg-js');
  const svg=fs.readFileSync(path.join(__dirname,'ui','logo.svg'));
  return nativeImage.createFromBuffer(new Resvg(svg,{fitTo:{mode:'width',value:512}}).render().asPng());
}

function showMain(){
  if(closing||!windowRef||windowRef.isDestroyed())return;
  if(windowRef.isMinimized())windowRef.restore();
  windowRef.show();
  windowRef.focus();
}

function confirmQuit(){
  if(workspace.resolving)return false;
  const lost = !workspace.followUps.persistent && workspace.followUps.queues.size>0;
  const {reviewPending,unsent,english:en}=workspace;
  const pending=workspace.pending||isolated?.inflight;
  const {volatileJobs,hasCopies}=workspace.jobs;
  if(!pending&&!reviewPending&&!lost&&!unsent&&!volatileJobs&&!hasCopies)return true;
  if(mac)showMain();
  const detail=[];
  if(unsent)detail.push(en?'Unsent drafts and attachments will be discarded.':'未发送的草稿与附件会从窗口中清除。');
  if(lost)detail.push(en?'Queued follow-ups are only in memory and will be lost.':'未发送的追问仅保存在内存，退出将丢失。');
  if(volatileJobs)detail.push(en?'Unfinished queued jobs are in memory only and will be lost.':'待处理的队列任务仅保存在内存，退出将丢失。');
  else if(hasCopies)detail.push(en?'Reattach the original sources before restarting a queued job.':'队列中的附件副本会清空。续排时请重新附上原材料。');
  if(reviewPending||pending)detail.push(en?'Files and saved checkpoints remain. Unsaved review snapshots will be lost.':'已写入的文件与已保存的检查点会保留，未保存的审查快照会清空。');
  return dialog.showMessageBoxSync(windowRef,{
    type:'question',title:en?'Quit Foreshadow Agent':'关闭 Foreshadow Agent',
    message:pending?(en?'Quit and stop running tasks?':'退出并停止运行中的任务？'):(en?'Quit Foreshadow Agent?':'要退出 Foreshadow Agent 吗？'),
    detail:detail.join('\n'),
    buttons:en?['Go back','Quit']:['返回','退出'],defaultId:0,cancelId:0
  })===1;
}

function boot() {
  const icon=applicationIcon();
  if(icon.isEmpty())throw new Error('Foreshadow app icon is missing.');
  if(mac){
    app.dock.setIcon(icon);
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {role:'appMenu'},{role:'fileMenu'},{role:'editMenu'},
      {role:'windowMenu',submenu:[
        {role:'minimize'},{role:'zoom'},{role:'togglefullscreen'},{type:'separator'},
        {id:'foreshadow-main',label:'Foreshadow Agent',accelerator:'Command+0',click:showMain},
        {role:'front'}
      ]}
    ]));
  }else{
    Menu.setApplicationMenu(null);
    app.on('browser-window-created',(_event,window)=>window.setIcon(icon));
  }
  session.defaultSession.setPermissionRequestHandler((_contents,_permission,done) => done(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  const runtimeDir = app.isPackaged ? path.join(process.resourcesPath,'dist') : path.resolve(__dirname,'..','dist');
  const launch = { nodePath:process.execPath, cliPath:path.join(runtimeDir,'cli.js'), nodeEnv:{ELECTRON_RUN_AS_NODE:'1'} };
  const stream = require('./stream.cjs').createStream({
    getState:()=>workspace.getState(),
    send:frame=>{
      if (!closing && windowRef && !windowRef.isDestroyed()) windowRef.webContents.send('agent:state',frame);
    }
  });
  const {Memory}=require('./recall.cjs');
  memory=new Memory(app.getPath('userData'),safeStorage);
  workspace = new Workbench({
    memory,bindBrowser:(ticket,cwd)=>browser.bind(ticket,cwd),
    exportFile:(...args)=>makeFile(documents(),...args),
    approveApiWrite:(cwd,host)=>dialog.showMessageBoxSync(windowRef,{
      type:'question',title:'Foreshadow Agent',message:'允许此 API 会话在工作目录中创建和修改文本文件？',
      detail:host+'\n'+cwd+'\n\n修改将立即写入。你可以在每轮结束后审查受支持的改动。命令需要另外批准。',
      buttons:['取消','本次会话允许'],defaultId:0,cancelId:0
    })===1,
    runApproved:async(task,command,signal)=>{
      const term=workspace.terminal;
      const eligible=()=>!closing&&!signal.aborted&&workspace.active.current===task&&workspace.active.pending?.task===task&&!term.state.running;
      if(typeof command!=='string'||!command.trim()||command.length>800||/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(command))throw new Error('Only a single visible command is allowed.');
      const request=async(message,detail,yes)=>eligible() && (await dialog.showMessageBox(windowRef,{
        type:'warning',title:'Foreshadow Agent',message,detail,buttons:['拒绝',yes],defaultId:0,cancelId:0
      })).response===1 && eligible();
      if(!await request('允许执行这条本机命令？',task.apiOrigin+'\n'+task.cwd+'\n\n'+command+'\n\n使用你的系统权限，无沙箱限制。请先检查命令和它调用的脚本。只在信任该操作时允许。','仅运行一次'))throw new Error('Command declined. Do not retry.');
      term.run(task.cwd,command);
      const stop=()=>void term.stop();
      signal.addEventListener('abort',stop,{once:true});
      const current=term.state;
      try{await term.done;}finally{signal.removeEventListener('abort',stop);}
      const output=current.output.slice(-2400).replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ');
      const code='Exit code: '+current.exitCode;
      if(!output || !await request('把以下命令输出交给模型？',task.apiOrigin+'\n'+code+'\n\n'+output,'发送所示内容'))return code;
      return code+'\n'+output;
    },
    vault:safeStorage,
    historyFile:path.join(app.getPath('userData'),'history.json'),
    runtimeDir, validateApi,
    createApi: (settings,emit) => new ApiSession({...settings,...launch,emit}),
    createCodex: async emit => new CodexSession({codexPath:await findCodex(),...launch,emit}),
    createAgy: emit => new (require('./agy.cjs').AgySession)({emit}),
    update:stream.update,
    stream:stream.text
  });
  isolated=new (require('./isolated.cjs').IsolatedDesk)({
    home:app.getPath('userData'),
    confirm:async(action,t,pending)=>{
      const en=workspace.english,remove=action==='dispose',resume=action==='resume';
      const lines=[t.model+' · '+t.minutes+(en?' min · ':' 分钟 · ')+t.turns+(en?' replies':' 次回复'),t.goal.slice(0,200)];
      if(remove)lines.push(en?'Delete this container and its local checkpoint? Exported copies will remain.':'删除这个容器与本机检查点，已导出的文件会保留。');
      else{
        if(!resume)lines.push(Object.keys(t.files).length+(en?' inline files':' 个输入文件'));
        lines.push(en?'Metered task. The model receives your task and command outputs, and can run commands in a networkless Docker container. Local checkpoints include private text. No project folder is mounted.':'会消耗模型额度。模型会收到任务和命令结果，并在禁网 Docker 容器内执行命令。本机检查点包含原文片段，不挂载项目文件夹。');
        if(resume)lines.push(en?'Starts a new time window using existing files.':'保留原容器的文件，重新开始计时。');
        if(pending)lines.push(en?'The last action is unconfirmed. Resume only after checking the files.':'上次操作结果未确认。请先检查文件，确认后再继续。');
      }
      const ok=remove?(en?'Delete':'删除'):resume?(en?'Reviewed, resume':'已核对，继续运行'):(en?'Start':'开始运行');
      const r=await dialog.showMessageBox(windowRef,{type:'warning',title:'Foreshadow Agent',message:remove?(en?'Delete isolated task?':'删除隔离任务？'):(en?'Run isolated task?':'运行隔离任务？'),
        detail:lines.join('\n'),buttons:[en?'Cancel':'取消',ok],defaultId:0,cancelId:0});
      return r.response===1&&!closing;
    },
    destination:async name=>{
      const r=await dialog.showSaveDialog(windowRef,{title:workspace.english?'Export to a new file':'导出到新文件',defaultPath:path.join(documents(),path.basename(name))});
      return r.canceled?null:r.filePath;
    }
  });
  wire();
  windowRef = new BrowserWindow({
    width:1220,height:820,minWidth:780,minHeight:560,show:false,
    title:'Foreshadow Agent',backgroundColor:'#ffffff',icon,
    webPreferences: {
      preload:path.join(__dirname,'preload.cjs'), sandbox:true,
      nodeIntegration:false, contextIsolation:true, spellcheck:false, webviewTag:false
    }
  });
  windowRef.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  windowRef.webContents.on('will-navigate', event => event.preventDefault());
  windowRef.once('ready-to-show', () => { windowRef?.show(); });
  windowRef.on('close', event => {
    if (closing) return;
    if(mac){
      // Closing a Mac window preserves unsent drafts. Explicit Quit does teardown.
      event.preventDefault();
      if(workspace.resolving)return;
      if((workspace.pending||workspace.terminal?.state?.running)&&dialog.showMessageBoxSync(windowRef,{
        type:'question',title:'Foreshadow Agent',message:workspace.english?'Running tasks will continue when the window is hidden.':'隐藏窗口后，运行中的任务将在后台继续。',
        buttons:workspace.english?['Go back','Hide window']:['返回','隐藏窗口'],defaultId:0,cancelId:0
      })!==1)return;
      windowRef.hide();
    }else if(!confirmQuit())event.preventDefault();
  });
  windowRef.once('closed', () => { windowRef = null; void browser.close(); require('./web-preview.cjs').closePreviews(); });
  windowRef.loadFile(entry).then(() => workspace.reconnect()).catch(() => {});
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',showMain);
  if(mac)app.on('activate',showMain);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (!workspace || closing) return;
    event.preventDefault();
    if(windowRef&&!windowRef.isDestroyed()&&!confirmQuit())return;
    closing = true;
    const timer = setTimeout(() => app.exit(0),4500);
    Promise.allSettled([browser.close(),isolated?.close(),workspace.close()]).finally(() => { clearTimeout(timer); app.quit(); });
  });
  app.whenReady().then(boot).catch(error => {
    dialog.showErrorBox('Foreshadow Agent 无法启动',error.message);
    app.quit();
  });
}
