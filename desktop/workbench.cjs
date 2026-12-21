'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {Workspace}=require('./workspace.cjs');
const branches=require('./branches.cjs');
const {JobQueue}=require('./jobs.cjs');
const {FollowUps}=require('./followups.cjs');
const {LocalStore}=require('./storage.cjs');
const {Terminal,gitInfo,switchBranch,previewFile,listFiles,findFiles,projectRoot}=require('./project.cjs');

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

// Up to two running turns and a spare view for history or drafting. A
// background turn writes solely into its own task. Only history is shared.
// Opening the spare never submits a message or schedules future execution.
class Workbench {
  constructor(options) {
    this.options=options;
    this.storage=new LocalStore(path.dirname(options.historyFile),options.vault);
    this.terminal=new Terminal(()=>this.notify());
    this.slots=[];
    this.drafts=new Set();
    this.active=this.addSlot();
    this.operation=false;
    this.jobs=new JobQueue(this,sameProject);
    this.followUps=new FollowUps(this);
  }
  addSlot() {
    const lane=new Workspace({...this.options,history:this.slots[0]?.history,storage:this.storage,
      invalidate:task=>task?this.stream(task):this.notify()});
    lane.publishExcerpts=(task,key,rows)=>{
      if(!this.closed&&this.active===lane&&this.active.current===task)
        this.selection={task,key,trace:task.anticipation,rows};
    };
    lane.api=this.slots[0]?.api||null;
    // Only startup triggers an unconditional connection check. An API-only
    // spare must still leave the Connect button usable.
    if(this.slots.length)lane.connection.checking=false;
    lane.keepTask=id=>this.drafts.has(id)||this.followUps?.queues.has(id)||this.jobs?.reviews.has(id)||
      this.slots.some(s=>s.activeId===id||s.liveId===id||s.reviewPending===id);
    this.slots.push(lane);
    return lane;
  }
  stream(task) {
    if(this.closed||!this.active)return;
    if(!this.options.stream)return this.notify();
    // Background text is available on open. It does not change navigation,
    // approvals, queue scheduling or any visible progress counter.
    if(this.active.current===task)this.options.stream(task);
  }
  // Short-lived passage inspection belongs to this view, outside task history,
  // state IPC and branch handoffs. Expire on navigation and on the next turn.
  currentSelection(){
    const s=this.selection;
    if(s&&(this.closed||s.task!==this.active?.current||s.trace!==s.task.anticipation||
      s.task.status!=='completed'))this.selection=null;
    return this.selection;
  }
  inspectExcerpts({id,key,index}={}){
    const s=this.currentSelection();
    if(!s||s.task.id!==id||s.key!==key||!Number.isInteger(index)||index<0||index>=s.rows.length||
        !s.rows[index])return null;
    return JSON.parse(s.rows[index]);
  }
  notify() {
    this.currentSelection();
    if(!this.closed && this.active){
      this.jobs?.maintainReviews();
      this.followUps?.observe();
      this.jobs?.wake();
      this.options.update();
    }
  }
  get cwd() { return this.active.current?.cwd || this.active.history.cwd; }
  get resolving() { return this.operation || this.slots.some(s=>s.resolving); }
  get pending() { return this.slots.some(s=>s.pending) || this.terminal.state.running || !!this.jobs.count; }
  get reviewPending() { return this.slots.some(s=>s.reviewPending&&!s.review?.checkpointId)||this.jobs.reviewPending; }
  get reviewLane(){return this.jobs.reviews.get(this.active.activeId)||this.active;}
  get activeCount(){return this.slots.filter(s=>s.pending).length+this.jobs.count;}
  // Only presence and known task ids cross this boundary. Inactive drafts
  // receive the same history protection as queued work, without saving text.
  draftStatus({ids,dirty,english}={}){
    if(!Array.isArray(ids)||typeof dirty!=='boolean'||typeof english!=='boolean')return;
    const known=new Set(this.active.history.tasks.map(t=>t.id));
    this.drafts=new Set(ids.slice(0,80).filter(id=>known.has(id)));
    this.unsent=dirty||this.drafts.size>0;
    this.english=english;
  }
  followUp(input){return this.followUps.action(input);}
  jobAction(input){
    this.navigable();
    return this.jobs.action(input);
  }
  getState() {
    const view=this.active.getState();
    const selection=this.currentSelection();
    if(selection)view.excerptPreview={key:selection.key,available:selection.rows.map(Boolean)};
    const managed=this.jobs.reviews.get(view.activeId);
    if(managed){
      view.review=managed.review.snapshot.state();
      view.reviewPending=managed.reviewPending;
      view.checkpointActive=managed.review.checkpointId||null;
    }
    if(this.jobs.owner(view.activeId)&&this.active.current?.status==='running')view.busy=true;
    const unsaved=new Set([...this.slots,...this.jobs.reviews.values()]
      .filter(lane=>!lane.review?.checkpointId).map(lane=>lane.reviewPending).filter(Boolean));
    for (const item of view.sessions) {
      if(unsaved.has(item.id))item.unsavedReview=true;
      if(item.status==='completed'&&this.slots.some(lane=>lane.liveId===item.id))item.continuable=true;
      const q=this.followUps.queues.get(item.id);
      if (q) item.queued=q.items.length;
    }
    return {...view,followUps:this.followUps.state(),servers:this.storage.servers,terminal:this.terminal.state,
      activeCount:this.activeCount,jobs:this.jobs.state(),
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
    if (idle) {
      if(this.active.connection.ready&&!idle.connection.ready&&!idle.connecting)void idle.reconnect().catch(()=>{});
      if(this.active.google.ready&&!idle.google.ready&&!idle.google.checking)void idle.connectGoogle().catch(()=>{});
      return idle;
    }
    // Both sessions may still be running. Let the user look up an old
    // answer or prepare the next request without detaching either session.
    // checkCapacity() stays authoritative even if a UI snapshot is stale.
    if (this.slots.length>=3) throw new Error('请先等待一个任务结束。');
    const lane=this.addSlot();
    if(this.active.connection.ready||this.active.connection.checking)void lane.reconnect().catch(()=>{});
    if(this.active.google.ready)void lane.connectGoogle().catch(()=>{});
    return lane;
  }
  // Prefer the existing views and avoid a third for normal navigation.
  // Keep the current conversation alive when opening a second one. An
  // Antigravity material directory still closes on replacement. Skip a
  // slot that owns an outstanding review or a queued follow-up.
  composerSlot(){
    const source=this.active;
    const idle=this.idleSlot();
    if(source!==idle||!source.liveId||source.liveId!==source.activeId||
       source.current?.status!=='completed'||!['codex','api'].includes(source.current.provider))return idle;
    const spare=this.slots.find(s=>s!==source&&!s.pending&&!s.reviewPending&&
      !this.followUps.queues.has(s.liveId)&&!this.followUps.queues.has(s.activeId))||
      (this.slots.length<2?this.addSlot():null);
    if(!spare)return idle;
    if(source.connection.ready&&!spare.connection.ready)void spare.reconnect().catch(()=>{});
    if(source.google.ready&&!spare.google.ready&&!spare.google.checking)void spare.connectGoogle().catch(()=>{});
    return spare;
  }
  newTask() {
    const cwd=this.cwd;
    const next=this.composerSlot();
    this.active.clearDraft();
    this.active=next;
    this.active.newTask();
    this.active.history.cwd=cwd;
    this.notify();
    return next.connecting;
  }
  async selectProject(directory,options) {
    const lane=this.composerSlot();
    await lane.selectProject(directory,options);
    if(lane!==this.active)this.active.clearDraft();
    this.active=lane;
    this.notify();
  }
  async openProjectFromTask(id) {
    this.navigable();
    const task=typeof id==='string'&&this.active.history.tasks.find(item=>item.id===id);
    if(!task||!task.cwd||task.provider==='local'&&!task.checkpoint) throw new Error('任务不存在。');
    // Only a stored project root is eligible. Never accept a renderer path or
    // silently follow a folder that was replaced with a link since last use.
    return this.selectProject(projectRoot(task.cwd));
  }
  openTask(id) {
    this.navigable();
    const lane=this.slots.find(s=>s.pending?.task.id===id || s.review?.taskId===id || !s.pending&&(s.liveId===id||s.activeId===id&&s.current?.status==='draft'));
    if(lane?.pending && lane.pending.task.id!==id) throw new Error('该会话的任务仍在执行。');
    if(id!==this.active.activeId)this.active.clearDraft();
    this.active=lane||this.idleSlot();
    if (!this.active.pending) this.active.openTask(id);
    this.notify();
  }
  organizeTask(data) {
    this.navigable();
    require('./task-list.cjs').organize(this.active,data);
    this.notify();
  }
  deleteTask(id) {
    this.navigable();
    if(this.jobs.owner(id)||this.slots.some(s=>s.pending?.task.id===id)) throw new Error('请先停止此任务。');
    const review=this.jobs.reviews.get(id);
    if(review?.reviewPending&&!review.review.checkpointId)throw new Error('请先审查队列任务改动或保存检查点。');
    this.jobs.reviews.delete(id);
    this.drafts.delete(id);
    for(const s of this.slots) {
      if(s.liveId===id) s.liveId=null;
      if(s.review?.taskId===id) s.review=null;
      if(s.activeId===id){s.clearDraft();s.activeId=null;}
    }
    const history=this.active.history;
    history.tasks=history.tasks.filter(t=>t.id!==id);
    this.active.save();this.notify();
  }
  ensureFree(readOnly=false) {
    this.navigable();
    const cwd=projectRoot(this.cwd);
    // Share only the same canonical root, for two independently submitted
    // read-only conversations. Queues retain their per-project ordering.
    const parallel=readOnly&&!this.storage.servers?.some(row=>row.enabled);
    const blocked=this.slots.some(s=>s.pending&&sameProject(cwd,s.pending.task.cwd)&&
      !(parallel&&s.pending.task.mode==='read-only'&&s.pending.task.cwd===cwd));
    if(this.jobs.occupies(cwd)||blocked) throw new Error('此项目或同一仓库已有任务运行。请选择另一个项目。');
    if(this.terminal.state.running&&sameProject(cwd,this.terminal.state.cwd)) throw new Error('请先等待本项目终端命令结束。');
  }
  checkCapacity(){
    if(this.activeCount>=2)throw new Error('两个执行位置都在使用中，请稍后重试或添加到队列。');
  }
  run(input) {
    this.ensureFree((this.active.current||input)?.mode==='read-only');this.checkCapacity();
    const id=this.jobs.reviewAt(this.cwd);
    if(id&&this.jobs.reviews.has(id))throw new Error('请先审查该项目的队列改动，或保存检查点。');
    this.active.run(input);
  }
  demo() { this.navigable();this.checkCapacity();this.active.demo(); }
  branch(input){
    this.navigable();
    if(input?.action==='preview')return input.restore?branches.restorePreview(this.active,input):branches.preview(this.active,input);
    if(input?.action==='match')return branches.match(this.active,input);
    if(input?.action==='create'){
      const source=this.active;
      const id=branches.fork(source,input);
      // Keep a live parent usable when a second engine is available. Creating
      // a draft never starts a model turn or evicts an unrelated session.
      if(source.liveId===input.id){
        const spare=this.slots.find(s=>s!==source&&!s.pending&&!s.liveId&&!s.reviewPending)||
          (this.slots.length<2?this.addSlot():null);
        if(spare){
          spare.clearDraft();
          source.activeId=input.id;
          spare.activeId=id;
          this.active=spare;
          if(source.connection.ready&&!spare.connection.ready)void spare.reconnect().catch(()=>{});
          if(source.google.ready&&!spare.google.ready)void spare.connectGoogle().catch(()=>{});
        }
      }
      this.notify();
      return id;
    }
    throw new Error('请选择分支操作。');
  }
  resumeTask(input) {
    this.navigable();
    const from=this.active.activeId;
    this.active.resumeTask(input);
    this.followUps.recover(from,this.active.current);
  }
  resolveChange(arg) {
    if(arg?.action==='undo') this.ensureFree();
    const lane=this.reviewLane;
    return this.exclusive(async()=>{
      await lane.resolveChange(arg);
      if(lane!==this.active&&!lane.reviewPending)this.jobs.reviews.delete(lane.activeId);
    });
  }
  stop(input) {
    if (input && (this.active.activeId!==input.taskId || (this.active.pending?.key||null)!==input.turn)) {
      throw new Error('当前会话或追问已变化，请重新检查。');
    }
    const run=this.jobs.owner(this.active.activeId);
    return run?this.jobs.action({action:'stop',id:run.item.id}):this.active.stop();
  }
  reconnect() {return this.active.reconnect();}
  connectGoogle(){return this.active.connectGoogle();}
  async configureApi(input) {
    if(this.jobs.apiBusy||this.slots.some(s=>s.pending?.task.provider==='api')) throw new Error('请先停止正在使用 API 的任务。');
    await this.exclusive(async()=>{
      for(const lane of this.slots) {
        if(lane.pending) {
          lane.api=input ? lane.validateApi(input) : null;
        } else await lane.configureApi(input);
      }
    });
  }
  listFiles(rel) {return listFiles(this.cwd,rel);}
  async findTaskText(query) {
    this.textSearch?.abort();
    const search=this.textSearch=new AbortController();
    if(this.closed)return [];
    try {
      const tasks=this.active.history.tasks;
      const rows=await require('./task-list.cjs').findTaskText(tasks,query,search.signal);
      // A task can be removed or rotated out while scanning another one.
      const current=new Set(this.active.history.tasks.map(t=>t.id));
      return search.signal.aborted?[]:rows.filter(r=>current.has(r.id));
    } finally {
      if(this.textSearch===search)this.textSearch=null;
    }
  }
  async findFiles(input) {
    this.search?.abort();
    const search=this.search=new AbortController();
    const cwd=this.cwd;
    try {
      const result=await findFiles(cwd,input,search.signal);
      return search.signal.aborted||cwd!==this.cwd?{paths:[],truncated:true}:result;
    } finally {
      if(this.search===search) this.search=null;
    }
  }
  previewFile(rel) {return previewFile(this.cwd,rel);}
  gitInfo() {return gitInfo(this.cwd);}
  async switchBranch(arg) {
    this.ensureFree();
    const cwd=this.cwd;
    if([...this.slots,...this.jobs.reviews.values()].some(s=>s.reviewPending&&sameProject(cwd,s.history.tasks.find(t=>t.id===s.reviewPending)?.cwd))) {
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
    const s=this.reviewLane;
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
    for(const lane of [...this.slots,...this.jobs.reviews.values()]) if(lane.review?.checkpointId===id) lane.review.checkpointId=null;
    this.notify();
  }
  async close() {
    this.closed=true;
    this.selection=null;
    this.textSearch?.abort();
    this.search?.abort();
    await Promise.allSettled([this.jobs.close(),this.terminal.stop(), ...this.slots.map(s=>s.close())]);
  }
}
module.exports={Workbench,sameProject};
