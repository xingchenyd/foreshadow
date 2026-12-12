'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {Workspace}=require('./workspace.cjs');
const {LocalStore}=require('./storage.cjs');
const {Terminal,gitInfo,switchBranch,previewFile,listFiles,projectRoot}=require('./project.cjs');

function overlaps(a,b) {
  if (!a || !b) return false;
  const contains=(x,y)=>{
    const rel=path.relative(x,y);
    return rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);
  };
  return contains(a,b)||contains(b,a);
}
function repository(dir) {
  let d=dir;
  while(d && path.dirname(d)!==d) {
    if(fs.existsSync(path.join(d,'.git'))) return d;
    d=path.dirname(d);
  }
  return dir;
}
function sameProject(a,b) {
  return overlaps(a,b) || overlaps(repository(a),repository(b));
}

// One active view, two independent engines. A background turn continues to
// write solely into its own task. Only the local history is shared.
class Workbench {
  constructor(options) {
    this.options=options;
    this.storage=new LocalStore(path.dirname(options.historyFile),options.vault);
    this.terminal=new Terminal(()=>this.notify());
    this.slots=[];
    this.active=this.addSlot();
    this.operation=false;
  }
  addSlot() {
    const lane=new Workspace({...this.options,history:this.slots[0]?.history,storage:this.storage,update:()=>this.notify()});
    lane.api=this.slots[0]?.api||null;
    this.slots.push(lane);
    return lane;
  }
  notify() { if(!this.closed && this.active) this.options.update(); }
  get cwd() { return this.active.current?.cwd || this.active.history.cwd; }
  get resolving() { return this.operation || this.slots.some(s=>s.resolving); }
  get pending() { return this.slots.some(s=>s.pending) || this.terminal.state.running; }
  get reviewPending() { return this.slots.some(s=>s.reviewPending&&!s.review?.checkpointId); }
  getState() {
    const view=this.active.getState();
    return {...view,servers:this.storage.servers,terminal:this.terminal.state,
      activeCount:this.slots.filter(s=>s.pending).length,
      checkpoints:this.storage.list.filter(c=>c.cwd===this.cwd)};
  }
  navigable() {
    if (this.closed || this.resolving) throw new Error('请等待文件操作完成。');
  }
  async exclusive(fn) {
    this.navigable();
    this.operation=true;
    try { return await fn(); }
    finally { this.operation=false;this.notify(); }
  }
  idleSlot() {
    this.navigable();
    if (!this.active.pending) return this.active;
    const idle=this.slots.find(s=>!s.pending);
    if (idle) return idle;
    if (this.slots.length>=2) throw new Error('已有两个任务运行中，请先等待或停止其中一个。');
    const lane=this.addSlot();
    void lane.reconnect().catch(()=>{});
    return lane;
  }
  newTask() {
    const cwd=this.cwd;
    this.active=this.idleSlot();
    this.active.newTask();
    this.active.history.cwd=cwd;
    this.notify();
  }
  async selectProject(directory) {
    const lane=this.idleSlot();
    await lane.selectProject(directory);
    this.active=lane;
    this.notify();
  }
  openTask(id) {
    this.navigable();
    const lane=this.slots.find(s=>s.pending?.task.id===id || s.review?.taskId===id || s.liveId===id && !s.pending);
    if(lane?.pending && lane.pending.task.id!==id) throw new Error('该会话的任务仍在执行。');
    this.active=lane||this.idleSlot();
    if (!this.active.pending) this.active.openTask(id);
    this.notify();
  }
  deleteTask(id) {
    this.navigable();
    if(this.slots.some(s=>s.pending?.task.id===id)) throw new Error('请先停止此任务。');
    for(const s of this.slots) {
      if(s.liveId===id) s.liveId=null;
      if(s.review?.taskId===id) s.review=null;
      if(s.activeId===id) s.activeId=null;
    }
    const history=this.active.history;
    history.tasks=history.tasks.filter(t=>t.id!==id);
    this.active.save();this.notify();
  }
  ensureFree() {
    this.navigable();
    const cwd=projectRoot(this.cwd);
    if(this.slots.some(s=>s.pending && sameProject(cwd,s.pending.task.cwd))) throw new Error('此项目或同一仓库已有任务运行。请选择另一个项目。');
    if(this.terminal.state.running&&sameProject(cwd,this.terminal.state.cwd)) throw new Error('请先等待本项目终端命令结束。');
  }
  run(input) { this.ensureFree();this.active.run(input); }
  demo() { this.navigable();this.active.demo(); }
  resumeTask() { this.navigable();this.active.resumeTask(); }
  resolveChange(arg) {
    if(arg?.action==='undo') this.ensureFree();
    return this.exclusive(()=>this.active.resolveChange(arg));
  }
  stop() {return this.active.stop();}
  reconnect() {return this.active.reconnect();}
  async configureApi(input) {
    if(this.slots.some(s=>s.pending?.task.provider==='api')) throw new Error('请先停止正在使用 API 的任务。');
    await this.exclusive(async()=>{
      for(const lane of this.slots) {
        if(lane.pending) {
          lane.api=input ? lane.validateApi(input) : null;
        } else await lane.configureApi(input);
      }
    });
  }
  listFiles(rel) {return listFiles(this.cwd,rel);}
  previewFile(rel) {return previewFile(this.cwd,rel);}
  gitInfo() {return gitInfo(this.cwd);}
  async switchBranch(arg) {
    this.ensureFree();
    const cwd=this.cwd;
    if(this.slots.some(s=>s.reviewPending&&sameProject(cwd,s.history.tasks.find(t=>t.id===s.reviewPending)?.cwd))) {
      throw new Error('请先审查本项目文件改动。');
    }
    return this.exclusive(async()=>{
      const result=await switchBranch(cwd,arg);
      for(const lane of this.slots) {
        const task=lane.history.tasks.find(t=>t.id===lane.liveId);
        if(task&&sameProject(cwd,task.cwd)) lane.liveId=null;
      }
      return result;
    });
  }
  runCommand(command) {this.ensureFree();this.terminal.run(this.cwd,command);}
  stopCommand() {return this.terminal.stop();}
  saveServer(arg) {this.storage.saveServer(arg);this.notify();}
  removeServer(name) {this.storage.removeServer(name);this.notify();}
  saveCheckpoint() {
    this.navigable();
    const s=this.active;
    s.idle();
    if(!s.review || s.current?.id!==s.review.taskId || s.review.checkpointId) throw new Error('请选择未保存的本轮审查。');
    s.review.checkpointId=this.storage.saveCheckpoint(s.current,s.review.snapshot);
    this.notify();
  }
  async openCheckpoint(id) {
    this.ensureFree();
    this.active.idle();
    return this.exclusive(async()=>{
      const s=this.active;
      const {info,snapshot}=await this.storage.load(id,this.cwd);
      const task=s.makeTask({cwd:info.cwd,provider:'local',mode:'read-only',prefetch:'off',model:'',checkpoint:true},'检查点 · '+info.title);
      task.messages=[{role:'notice',text:'已打开本机检查点。尚未修改项目文件，请逐项查看后再决定是否撤销。'}];
      task.status='completed';
      s.review={taskId:task.id,checkpointId:id,snapshot};
      s.save();
    });
  }
  deleteCheckpoint(id) {
    this.navigable();
    this.storage.remove(id,this.cwd);
    for(const lane of this.slots) if(lane.review?.checkpointId===id) lane.review.checkpointId=null;
    this.notify();
  }
  async close() {
    this.closed=true;
    await Promise.allSettled([this.terminal.stop(), ...this.slots.map(s=>s.close())]);
  }
}
module.exports={Workbench,sameProject};
