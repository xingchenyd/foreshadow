'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, session, safeStorage, shell, protocol, nativeImage } = require('electron');
const {parseFile,makeFile,artifactPath,newFolder} = require('./deliverables.cjs');
const {previewSite} = require('./web-preview.cjs');
const {projectRoot} = require('./project.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'foreshadow-preview',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
const documents=()=>app.getPath('documents');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const mac=process.platform==='darwin';
if(process.platform==='win32')app.setAppUserModelId('dev.foreshadow.agent');
if(mac){
  // Finder does not load a shell's startup files. Preserve explicit PATH entries.
  const paths=(process.env.PATH||'/usr/bin:/bin:/usr/sbin:/sbin').split(path.delimiter);
  process.env.PATH=[...new Set([...paths,'/opt/homebrew/bin','/usr/local/bin'])].join(path.delimiter);
}
const { Workbench } = require('./workbench.cjs');
const { CodexSession } = require('./codex.cjs');
const { ApiSession, validateApi } = require('./api.cjs');

function findCodex() {
  const win = process.platform === 'win32';
  const usable = file => {
    if(!file||!path.isAbsolute(file))return false;
    try {
      if(!win)fs.accessSync(file,fs.constants.X_OK);
      return fs.statSync(file).isFile();
    }catch{return false;}
  };
  if (process.env.FORESHADOW_CODEX_PATH) {
    if (usable(process.env.FORESHADOW_CODEX_PATH)) return process.env.FORESHADOW_CODEX_PATH;
    throw new Error('请检查 FORESHADOW_CODEX_PATH 指定的程序路径。');
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir,win ? 'codex.exe' : 'codex');
    if (usable(candidate)) return candidate;
  }
  if(mac)for(const apps of ['/Applications',path.join(app.getPath('home'),'Applications')]){
    const candidate=path.join(apps,'Codex.app','Contents','Resources','codex');
    if(usable(candidate))return candidate;
  }
  if (win) {
    // Desktop shortcuts may not inherit the extra PATH entry of the Codex terminal.
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    try {
      const root = execFileSync(powershell, ['-NoProfile','-NonInteractive','-Command',
        '(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'],
        {encoding:'utf8', windowsHide:true,timeout:6000}).trim();
      const candidate = path.join(root,'app','resources','codex.exe');
      if (usable(candidate)) return candidate;
    } catch { /* The Microsoft Store app is optional. */ }
  }
  throw new Error('未找到 Codex。请安装官方客户端，或设置 FORESHADOW_CODEX_PATH 后重新启动。');
}

let windowRef;
let workspace;
let closing = false;
const {BrowserDesk}=require('./browser.cjs');
const browser=new BrowserDesk({owner:()=>windowRef,workspace:()=>workspace});
let memory;
const entry = path.join(__dirname,'ui','index.html');
const entryUrl = pathToFileURL(entry).href;
function wire() {
  const actions = {
    getState: () => workspace.getState(),
    browser: input=>browser.handle(input),
    jobAction: input=>workspace.jobAction(input),
    memory: input=>memory.action(input,workspace.cwd,workspace.active.history.tasks),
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
        task.messages=task.messages.slice(-240);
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
    newTask: () => workspace.newTask(),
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
    resumeTask: () => workspace.resumeTask(),
    listFiles: rel => workspace.listFiles(rel),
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
        if (!['getState','listFiles','findFiles','previewFile','gitInfo','draftStatus','parseMaterial','prepareDraft','inspectExcerpts','showResult','browser','memory'].includes(command) && !event.sender.isDestroyed()) {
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
  const {pending,reviewPending,unsent,english:en}=workspace;
  if(!pending&&!reviewPending&&!lost&&!unsent)return true;
  if(mac)showMain();
  const detail=[];
  if(unsent)detail.push(en?'Unsent drafts and attachments will be discarded.':'未发送的草稿与附件会从窗口中清除。');
  if(lost)detail.push(en?'Queued follow-ups are only in memory and will be lost.':'未发送的追问仅保存在内存，退出将丢失。');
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
    createCodex: emit => new CodexSession({codexPath:findCodex(),...launch,emit}),
    createAgy: emit => new (require('./agy.cjs').AgySession)({emit}),
    update:stream.update,
    stream:stream.text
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
        type:'question',title:'Foreshadow Agent',message:'隐藏窗口后，运行中的任务将在后台继续。',
        buttons:['返回','隐藏窗口'],defaultId:0,cancelId:0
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
    Promise.allSettled([browser.close(),workspace.close()]).finally(() => { clearTimeout(timer); app.quit(); });
  });
  app.whenReady().then(boot).catch(error => {
    dialog.showErrorBox('Foreshadow Agent 无法启动',error.message);
    app.quit();
  });
}
