'use strict';
// This separate lane never borrows a project path, credentials from settings,
// approved host commands or a live provider conversation from the desktop.
const path=require('node:path'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const tasks=require('./terminal-job.cjs');
const {models}=require('./terminal.cjs');
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function publicTask(id,state){
  const {goal,provider,model,turns,minutes}=state.task;
  return {id,title:goal.replace(/\s+/g,' ').slice(0,100),provider,model,minutes,turns,
    phase:state.phase,pending:!!state.pending,sessions:state.sessions.length};
}
function check(input){
  const t=tasks.manifest(input||{});
  if(t.model!==models[t.provider]||t.effort!==(t.provider==='codex'?'xhigh':'')||JSON.stringify(t.files).length>202000)
    throw Error('请使用支持的模型并缩短输入材料。');
  return t;
}
class IsolatedDesk{
  constructor({home,confirm,destination,open}){
    this.root=path.join(home,'isolated');
    this.confirm=confirm;this.destination=destination;this.open=open;
    this.entries=new Map();this.inflight=null;this.closed=false;this.locked=false;
    fs.mkdirSync(this.root,{recursive:true,mode:0o700});
    if(fs.lstatSync(this.root).isSymbolicLink())throw Error('Invalid isolated storage');
    for(const ent of fs.readdirSync(this.root,{withFileTypes:true})){
      if(!ent.isDirectory()||!uuid.test(ent.name))continue;
      try{
        const dir=this.folder(ent.name),s=tasks.read(dir);
        if(s.phase==='disposed')continue;
        this.entries.set(ent.name,{...publicTask(ent.name,s),time:fs.statSync(path.join(dir,'job.json')).mtimeMs});
      }catch{/* A corrupt, empty or partial directory grants no action. */}
    }
  }
  folder(id){
    if(!uuid.test(id))throw Error('Invalid task ID');
    const dir=path.join(this.root,id);
    for(const f of [this.root,dir,path.join(dir,'job.json')]){
      if(fs.lstatSync(f,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Invalid task directory');
    }
    return dir;
  }
  list(){
    const items=[...this.entries.values()].sort((a,b)=>b.time-a.time);
    return {busy:!!this.inflight,items:structuredClone(items)};
  }
  async handle(input={}){
    const {action,id,name}=input;
    if(this.closed)throw Error('Closing');
    if(action==='list')return this.list();
    if(action==='stop'){
      if(this.inflight?.id===id&&id)this.inflight.controller.abort();
      return this.list();
    }
    if(this.locked||this.inflight)throw Error('已有隔离任务正在处理。');
    this.locked=true;
    try{
      if(action==='new'){
        const t=check(input.task);
        if(await this.confirm('new',t)&&!this.closed)this.launch(randomUUID(),t);
      }else{
        const item=this.entries.get(id);
        if(!item)throw Error('找不到该任务。');
        if(item.phase==='unavailable'&&action==='dispose'){this.entries.delete(id);return this.list();}
        const dir=this.folder(id);
        const s=tasks.read(dir);
        if(action==='resume'){
          if(s.phase==='active'||s.phase==='done'||s.phase==='disposed')throw Error('请先冻结中断的任务，已结束的任务无法续跑。');
          const t=check(s.task);
          if(await this.confirm('resume',t,s.pending)&&!this.closed)this.launch(id,t,s);
        }else if(action==='freeze'){
          await tasks.main(['freeze',dir]);
          if(s.phase==='active'){s.phase='cancelled';s.pending=true;tasks.store(dir,s);}
          Object.assign(item,publicTask(id,s));
        }else if(action==='export'){
          if(!tasks.fileName(name))throw Error('请输入容器内的相对文件名。');
          const dest=await this.destination(name);
          if(dest&&!this.closed){
            const unlock=await tasks.acquire(dir);
            try{await tasks.exportFile(s,name,dest);}finally{unlock();}
          }
        }else if(action==='dispose'){
          if(await this.confirm('dispose',s.task)&&!this.closed){
            await tasks.main(['dispose',dir,'--discard']);
            this.entries.delete(id);
            // Only our own ledger is removed. Exported files are never touched.
            fs.unlinkSync(path.join(dir,'job.json'));
            try{fs.rmdirSync(dir);}catch{}
          }
        }else throw Error('Invalid action');
      }
      return this.list();
    }finally{this.locked=false;}
  }
  launch(id,t,s){
    const dir=this.folder(id),controller=new AbortController();
    const view={...publicTask(id,s||{task:t,sessions:[]}),time:Date.now(),phase:'preparing'};
    this.entries.set(id,view);
    const job=this.inflight={id,controller};
    job.done=(async()=>{
      let unlock;
      try{
        if(!s)s=await tasks.create(dir,t);
        unlock=await tasks.acquire(dir);
        view.phase='running';
        const r=await tasks.perform(dir,s,controller.signal,true,this.open,progress=>{view.progress=progress;});
        view.phase=r.stop;
      }catch(err){
        view.error=controller.signal.aborted?'已取消。':
          !s?'无法创建隔离环境。请确认 Docker 正在运行且能获取镜像。':'请检查 Docker 容器、官方客户端登录和模型可用性。';
        view.phase=controller.signal.aborted?'cancelled':'error';
      }finally{
        if(unlock)try{unlock();}catch{}
        if(s){
          const phase=view.phase;
          Object.assign(view,publicTask(id,s));
          if(s.phase!=='active')view.phase=phase;
        }else view.phase='unavailable';
        this.inflight=null;
      }
    })();
  }
  async close(){
    this.closed=true;
    const job=this.inflight;
    if(job){job.controller.abort();await job.done;}
  }
}
module.exports={IsolatedDesk,check};
