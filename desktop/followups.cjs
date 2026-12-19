'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const {projectRoot} = require('./project.cjs');

const LIMIT = 8;
// Leave room for new work in the 40-item history. Never silently evict a
// conversation just because other tasks completed while its queue was paused.
const MAX_CONVERSATIONS = 16;
const available = task => task && ['api','agy','codex'].includes(task.provider);
const validText = text => typeof text === 'string' && text.trim() && text.length <= 12000;
const changed = () => new Error('当前会话或追问已变化，请重新检查。');
function rootKey(cwd) {
  const s = fs.statSync(projectRoot(cwd), {bigint:true});
  return [s.dev,s.ino,s.birthtimeNs].join(':');
}

// Keep only a fingerprint of approved, already-submitted text in memory.
// The renderer owns the pin. Final delivery asks it for those same bytes,
// so unpinning before dispatch cannot leak or silently omit a source.
function pinProof(materials,slots) {
  if(!Array.isArray(materials)||!Array.isArray(slots)||!slots.length||
      slots.length>6||materials.length>6)return;
  const digest=createHash('sha256');
  let prev=-1;
  for(const i of slots){
    if(!Number.isInteger(i)||i<=prev||i>=materials.length)return;
    const m=materials[i];
    if(!m||m.image||typeof m.text!=='string'||typeof m.name!=='string'||
        m.text.length>400000||m.name.length>1024)return;
    digest.update(JSON.stringify([m.name,m.text.length,!!m.truncated,m.ocr===true]));
    digest.update(m.text,'utf16le');
    prev=i;
  }
  return digest.digest('hex');
}

// Independent jobs get new sessions. Follow-ups instead belong to exactly one
// conversation. Only an uninterrupted chain of successful read-only turns may
// drain automatically. Authorization and engine handles never go on disk.
class FollowUps {
  constructor(host) {
    this.host = host;
    this.queues = new Map();
    this.grants = new WeakMap();
    this.file = path.join(path.dirname(host.options.historyFile),'followups.bin');
    this.persistent = !!host.storage.available();
    if (!this.persistent || !fs.existsSync(this.file)) return;
    try {
      if (fs.statSync(this.file).size > 8*1024*1024) throw changed();
      const records = JSON.parse(host.options.vault.decryptString(fs.readFileSync(this.file)));
      if (!Array.isArray(records) || records.length > MAX_CONVERSATIONS) throw changed();
      for (const {taskId,items} of records) {
        const task = host.active.history.tasks.find(t=>t.id===taskId);
        if (!available(task)) continue;
        if (!Array.isArray(items) || !items.length || items.length>LIMIT ||
            items.some(m=>!validText(m?.text))) throw changed();
        this.queues.set(taskId,{items:items.map(m=>({id:randomUUID(),text:m.text,...(m.pinned===true?{pinned:true}:{})})),reason:'restore'});
      }
    } catch {
      // Preserve the original bytes if the OS key changed or a file is damaged.
      this.queues.clear();
      this.persistent = false;
    }
  }

  save() {
    if (!this.persistent) return;
    const temp = this.file+'.'+randomUUID();
    try {
      const entries = [...this.queues].map(([taskId,q])=>({taskId,items:q.items}));
      const data = this.host.options.vault.encryptString(JSON.stringify(entries));
      if (data.length>8*1024*1024) throw changed();
      fs.mkdirSync(path.dirname(this.file),{recursive:true});
      fs.writeFileSync(temp,data,{flag:'wx',mode:0o600});
      fs.renameSync(temp,this.file);
    } catch {
      this.persistent = false;
    } finally { try { fs.unlinkSync(temp); } catch {} }
  }

  state() {
    const lane = this.host.active, task=lane.current, job=lane.pending;
    const q = this.queues.get(task?.id);
    const ready = !!(available(task) && job?.task===task && task.status==='running' && !job.cancelled);
    return {
      turn:job?.key || null, canAdd:ready,
      canSteer:ready && task.provider==='codex' && !!job.engine?.canSteer && !job.steering,
      persistent:this.persistent, limit:LIMIT,
      pinCount:ready&&job.pin?job.pin.count:0,
      ...(!job&&q?.waiting?{pinRequest:q.waiting.token}:{}),
      reason:q?.reason || '', items:q?.items.map(m=>({...m,...(m.pinned&&!this.grants.has(m)?{missing:true}:{})})) || []
    };
  }

  // Recovery creates a new read-only draft. Bring unsent text only, with an
  // explicit user action required before anything can reach the provider.
  recover(from, to) {
    const q = this.queues.get(from);
    if (!q || !to || to.resumedFrom!==from || to.mode!=='read-only') return;
    this.expirePins(q);
    this.queues.delete(from);
    this.queues.set(to.id,{items:q.items,reason:'paused'});
    this.save();
    this.host.notify();
  }

  expirePins(q) {
    if(!q?.items.some(m=>m.pinned))return;
    for(const m of q.items)this.grants.delete(m);
    this.pause(q,'missing');
  }

  observe() {
    const h=this.host;
    let removed=false;
    for (const [id,q] of this.queues) {
      if (!h.active.history.tasks.some(t=>t.id===id)) {
        this.queues.delete(id);
        removed=true;
        continue;
      }
      if(h.active.current?.id!==id || q.job?.cancelled)this.expirePins(q);
      if(q.waiting){
        if(h.active.pending||h.active.current?.id!==id)this.pause(q,'switch');
        continue;
      }
      if (q.reason || !q.job) continue;
      const {job} = q;
      if (h.active.current!==job.task || h.active!==q.lane) this.pause(q,'switch');
      else if (job.cancelled) this.pause(q,'stop');
      else if (h.active.pending!==job) {
        if (h.active.pending || job.task.status!=='completed' || job.task.messages.at(-1)?.role==='error') {
          this.pause(q,'failed');
        } else if (!q.scheduled) {
          q.scheduled=true;
          queueMicrotask(()=>{
            q.scheduled=false;
            if (h.closed || this.queues.get(id)!==q || q.reason || q.job!==job) return;
            try { this.dispatch(q,false); }
            catch { this.pause(q,'blocked'); h.notify(); }
          });
        }
      }
    }
    if (removed) this.save();
  }

  pause(q,reason) {
    if (!q) return;
    if(q.waiting){clearTimeout(q.waiting.timer);delete q.waiting;}
    q.job = q.lane = null;
    q.reason = reason;
  }

  bind(q,lane) {
    q.root = rootKey(lane.current.cwd);
    q.job = lane.pending;
    q.lane = lane;
    q.reason = '';
  }

  dispatch(q,manual,reply) {
    const h=this.host, lane=h.active, task=lane.current;
    if (!available(task) || this.queues.get(task.id)!==q || !q.items.length || lane.pending ||
        !lane.getState().canContinue || lane.reviewPending && !lane.review?.checkpointId) throw changed();
    const readOnly = task.mode==='read-only';
    if (!manual && (!readOnly || task!==q.job?.task || lane!==q.lane || lane.liveId!==task.id ||
        q.root!==rootKey(task.cwd) || q.job.cancelled)) throw changed();

    let extra;
    const first=q.items[0];
    if(first.pinned){
      const pin=this.grants.get(first);
      if(!readOnly||!pin||pin.task!==task||pin.lane!==lane||q.root!==rootKey(task.cwd))throw changed();
      if(!reply){
        if(q.waiting)throw changed();
        const token=randomUUID();
        const timer=setTimeout(()=>{
          if(q.waiting?.token===token){this.pause(q,'blocked');h.notify();}
        },6000);
        timer.unref();
        q.waiting={token,timer,manual};
        h.notify();
        return;
      }
      const files=reply.materials;
      const indices=Array.isArray(files)&&files.length<=6?files.map((_,i)=>i):[];
      if(pinProof(files,indices)!==pin.proof){
        this.expirePins(q);h.notify();return;
      }
      // Whitelist the same fields as the proof. No new options, browser
      // grants or images can be introduced by a queued question.
      extra={materials:files.map(({name,text,truncated,ocr})=>({name,text,truncated:!!truncated,ocr:ocr===true})),
        pinSlots:indices,pinned:files.length===1,anticipate:pin.anticipate&&reply.anticipate===true,cacheRatio:pin.ratio};
    }
    // Use the ordinary review, concurrency, terminal, model, and secret
    // checks. Remove only the item actually accepted by the runner.
    const item=q.items.shift();
    this.pause(q,'paused');
    if (!q.items.length) this.queues.delete(task.id);
    try {
      h.run({text:item.text,...extra});
    } catch (err) {
      q.items.unshift(item);
      this.queues.set(task.id,q);
      throw err;
    }
    if (q.items.length) {
      if (readOnly && lane.pending && lane.current===task) {
        try {this.bind(q,lane);} catch {this.pause(q,'blocked');}
      } else this.pause(q,readOnly?'failed':'write');
    }
    this.save();
    h.notify();
  }

  text(raw) {
    const value = typeof raw==='string' ? raw.trim() : '';
    if (!validText(value)) throw new Error('追问限 1 至 12,000 字符。');
    const secret = this.host.active.api?.apiKey;
    if ((secret && value.includes(secret)) ||
        /(?:\bBearer\s+[A-Za-z0-9_.-]{8,}|\bsk-[\w-]{14,}|\b(?:api[_-]?key|password|token|secret)\s*[:=]\s*\S{6,})/i.test(value)) {
      throw new Error('请移除任务中的密钥或凭据。');
    }
    return value;
  }

  action(input) {
    const h=this.host;
    h.navigable();
    const lane=h.active, task=lane.current, job=lane.pending;
    const {taskId,action,id,text,turn}=input||{};
    if (!available(task) || task.id!==taskId || h.jobs.owner(taskId) || turn!==(job?.key||null)) throw changed();
    let q=this.queues.get(taskId);
    if(action==='providePins'){
      if(!q?.waiting||!q.items[0]?.pinned||q.items[0].id!==id||
         input.token!==q.waiting.token||job)throw changed();
      try{return this.dispatch(q,q.waiting.manual,input);}
      catch(err){this.pause(q,'blocked');h.notify();throw err;}
    }
    if(q?.waiting&&action!=='pause')throw changed();
    if (action==='add' || action==='steer') {
      if (!this.state().canAdd || input.materials?.length || input.browserTicket || input.commandApproval ||
          input.format || input.useNotes || input.mode || input.provider) throw changed();
      if(input.pinned===true&&(action!=='add'||!this.state().pinCount))throw changed();
      const value = this.text(text);
      if (action==='steer') {
        if (!this.state().canSteer) throw changed();
        // If the CLI is too old, interrupted, or rejects this turn, keep the
        // composer intact. Never silently turn a steer into another paid turn.
        job.steering=job.engine.steer(value).then(()=>{
          task.messages.push({role:'user',text:value,steered:true});
        }).catch(()=>{
          this.pause(this.queues.get(taskId),'failed');
          throw new Error('Codex 未确认本轮指示，原文已保留。请先核对当前回复。');
        }).finally(()=>{job.steering=null; h.notify();});
        h.notify();
        return job.steering;
      }
      if (!q) {
        if (this.queues.size>=MAX_CONVERSATIONS) throw new Error('请先处理其他会话中未发出的追问。');
        // A crash on the very first turn must leave a task to attach the saved
        // queue to. Save the normal transcript only, before accepting the text.
        if (this.persistent) lane.save();
        q={items:[]};
        if (task.mode==='read-only') this.bind(q,lane);
        else this.pause(q,'write');
        this.queues.set(taskId,q);
      }
      if (q.items.length>=LIMIT) throw new Error('追问队列已满。');
      const item={id:randomUUID(),text:value};
      if(input.pinned===true){
        item.pinned=true;
        this.grants.set(item,{task,lane,...job.pin});
      }
      q.items.push(item);
    } else {
      if (!q) throw changed();
      const index=q.items.findIndex(m=>m.id===id);
      if (action==='pause') this.pause(q,'paused');
      else if (action==='resume') {
        if (id!==q.items[0].id || !q.reason || q.items[0].pinned&&!this.grants.has(q.items[0])) throw changed();
        if (job) {
          if (!this.state().canAdd || task.mode!=='read-only') throw changed();
          this.bind(q,lane);
        } else {
          if (task.mode!=='read-only' && input.confirmWrite!==true) throw changed();
          return this.dispatch(q,true);
        }
      } else if (index<0) throw changed();
      else if (action==='remove') {
        q.items.splice(index,1);
        if (!q.items.length) this.queues.delete(taskId);
      } else if (action==='edit') {
        if (!q.reason) throw changed();
        const m=q.items[index];
        const value=this.text(text);
        if(m.pinned&&!this.grants.has(m)){
          if(input.asText!==true)throw changed();
          delete m.pinned;
        }
        m.text=value;
      } else if (action==='up' && index>0 || action==='down' && index<q.items.length-1) {
        const offset=action==='up' ? -1 : 1;
        q.items.splice(index+offset,0,...q.items.splice(index,1));
      } else throw changed();
      if(q.reason==='missing'&&(!q.items[0]?.pinned||this.grants.has(q.items[0])))q.reason='paused';
    }
    this.save();
    h.notify();
  }
}

module.exports={FollowUps,pinProof};
