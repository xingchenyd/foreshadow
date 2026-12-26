'use strict';
const {contextBridge, ipcRenderer} = require('electron');
const commands = ['isolated','browser','jobAction','memory','getState','chooseProject','createFolder','draftStatus','prepareDraft','inspectExcerpts','parseMaterial','saveAnswer','showResult','newTask','openTask','organizeTask','deleteTask',
  'run','stop','followUp','demo','reconnect','connectGoogle','configureApi','clearApi','resolveChange',
  'branch','resumeTask','openProjectFromTask','listFiles','findFiles','findTaskText','previewFile','gitInfo','switchBranch','runCommand','stopCommand',
  'saveCheckpoint','openCheckpoint','deleteCheckpoint','saveServer','removeServer'];
const client = {};
for (const command of commands) {
  client[command] = async arg => {
    const reply = await ipcRenderer.invoke('agent:' + command,arg);
    if (!reply.ok) throw new Error(reply.error);
    return reply.value;
  };
}
client.onState = handler => {
  const listener = (_event,state) => handler(state);
  ipcRenderer.on('agent:state',listener);
  return () => ipcRenderer.removeListener('agent:state',listener);
};
contextBridge.exposeInMainWorld('foreshadow',Object.freeze(client));
