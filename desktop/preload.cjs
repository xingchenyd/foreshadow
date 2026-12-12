'use strict';
const {contextBridge, ipcRenderer} = require('electron');
const commands = ['getState','chooseProject','newTask','openTask','deleteTask',
  'run','stop','demo','reconnect','configureApi','clearApi','resolveChange',
  'resumeTask','listFiles','previewFile','gitInfo','switchBranch','runCommand','stopCommand',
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
