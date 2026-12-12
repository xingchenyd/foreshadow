'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, session, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { Workbench } = require('./workbench.cjs');
const { CodexSession } = require('./codex.cjs');
const { ApiSession, validateApi } = require('./api.cjs');

function findCodex() {
  const win = process.platform === 'win32';
  const usable = file => file && path.isAbsolute(file) && fs.statSync(file,{throwIfNoEntry:false})?.isFile();
  if (process.env.FORESHADOW_CODEX_PATH) {
    if (usable(process.env.FORESHADOW_CODEX_PATH)) return process.env.FORESHADOW_CODEX_PATH;
    throw new Error('请检查 FORESHADOW_CODEX_PATH 指定的程序路径。');
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir,win ? 'codex.exe' : 'codex');
    if (usable(candidate)) return candidate;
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
const entry = path.join(__dirname,'ui','index.html');
const entryUrl = pathToFileURL(entry).href;
function wire() {
  const actions = {
    getState: () => workspace.getState(),
    async chooseProject() {
      workspace.navigable();
      const result = await dialog.showOpenDialog(windowRef, {title:'选择项目目录', properties:['openDirectory']});
      if (!result.canceled && result.filePaths.length) await workspace.selectProject(result.filePaths[0]);
    },
    newTask: () => workspace.newTask(),
    openTask: id => workspace.openTask(id),
    deleteTask: id => workspace.deleteTask(id),
    resolveChange: input => workspace.resolveChange(input),
    run: input => workspace.run(input),
    stop: () => workspace.stop(),
    demo: () => workspace.demo(),
    reconnect: () => workspace.reconnect(),
    configureApi: input => workspace.configureApi(input),
    clearApi: () => workspace.configureApi(null),
    resumeTask: () => workspace.resumeTask(),
    listFiles: rel => workspace.listFiles(rel),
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
        if (!['getState','listFiles','previewFile','gitInfo'].includes(command) && !event.sender.isDestroyed()) {
          event.sender.send('agent:state',workspace.getState());
        }
        return {ok:true,value};
      }
      catch (err) { return {ok:false,error:err?.message || '操作未完成。'}; }
    });
  }
}

function boot() {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_contents,_permission,done) => done(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  const runtimeDir = app.isPackaged ? path.join(process.resourcesPath,'dist') : path.resolve(__dirname,'..','dist');
  const launch = { nodePath:process.execPath, cliPath:path.join(runtimeDir,'cli.js'), nodeEnv:{ELECTRON_RUN_AS_NODE:'1'} };
  let scheduled;
  workspace = new Workbench({
    vault:safeStorage,
    historyFile:path.join(app.getPath('userData'),'history.json'),
    runtimeDir, validateApi,
    createApi: (settings,emit) => new ApiSession({...settings,...launch,emit}),
    createCodex: emit => new CodexSession({codexPath:findCodex(),...launch,emit}),
    update() {
      if (scheduled) return;
      scheduled = setTimeout(() => {
        scheduled = null;
        if (!closing && windowRef && !windowRef.isDestroyed()) windowRef.webContents.send('agent:state',workspace.getState());
      },25);
    }
  });
  wire();
  windowRef = new BrowserWindow({
    width:1220,height:820,minWidth:780,minHeight:560,show:false,
    title:'Foreshadow Agent',backgroundColor:'#ffffff',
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
    if (workspace.resolving) { event.preventDefault(); return; }
    if (workspace.reviewPending || workspace.pending) {
      const choice = dialog.showMessageBoxSync(windowRef,{
        type:'question',title:'关闭 Foreshadow Agent',
        message:'退出会停止所有运行中的任务',
        detail:'已写入的文件与已保存的检查点会保留，未保存的审查快照会清空。',
        buttons:['返回','保留文件并退出'], defaultId:0, cancelId:0
      });
      if (choice !== 1) event.preventDefault();
    }
  });
  windowRef.once('closed', () => { windowRef = null; });
  windowRef.loadFile(entry).then(() => workspace.reconnect()).catch(() => {});
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (windowRef?.isMinimized()) windowRef.restore();
    windowRef?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (!workspace || closing) return;
    closing = true;
    event.preventDefault();
    const timer = setTimeout(() => app.exit(0),4500);
    workspace.close().finally(() => { clearTimeout(timer); app.quit(); });
  });
  app.whenReady().then(boot).catch(error => {
    dialog.showErrorBox('Foreshadow Agent 无法启动',error.message);
    app.quit();
  });
}
