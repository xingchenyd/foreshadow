'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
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

// Independent jobs get new sessions. Follow-ups instead belong to exactly one
// conversation. Only an uninterrupted chain of successful read-only turns may
// drain automatically. Authorization and engine handles never go on disk.
class FollowUps {
  constructor(host) {
    this.host = host;
    this.queues = new Map();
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
        this.queues.set(taskId,{items:items.map(m=>({id:randomUUID(),text:m.text})),reason:'restore'});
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
      reason:q?.reason || '', items:q?.items.map(m=>({...m})) || []
    };
  }

  // Recovery creates a new read-only draft. Bring unsent text only, with an
  // explicit user action required before anything can reach the provider.
  recover(from, to) {
    const q = this.queues.get(from);
    if (!q || !to || to.resumedFrom!==from || to.mode!=='read-only') return;
    this.queues.delete(from);
    this.queues.set(to.id,{items:q.items,reason:'paused'});
    this.save();
    this.host.notify();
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
    q.job = q.lane = null;
    q.reason = reason;
  }

  bind(q,lane) {
    q.root = rootKey(lane.current.cwd);
    q.job = lane.pending;
    q.lane = lane;
    q.reason = '';
  }

  dispatch(q,manual) {
    const h=this.host, lane=h.active, task=lane.current;
    if (!available(task) || this.queues.get(task.id)!==q || !q.items.length || lane.pending ||
        !lane.getState().canContinue || lane.reviewPending && !lane.review?.checkpointId) throw changed();
    const readOnly = task.mode==='read-only';
    if (!manual && (!readOnly || task!==q.job?.task || lane!==q.lane || lane.liveId!==task.id ||
        q.root!==rootKey(task.cwd) || q.job.cancelled)) throw changed();

    // Reenter via the normal foreground gate for review, concurrent project,
    // terminal, model and secret checks. No renderer-supplied options or grants
    // survive here. Remove only the item actually accepted by the runner.
    const item=q.items.shift();
    this.pause(q,'paused');
    if (!q.items.length) this.queues.delete(task.id);
    try {
      h.run({text:item.text});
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
    if (action==='add' || action==='steer') {
      if (!this.state().canAdd || input.materials?.length || input.browserTicket || input.commandApproval ||
          input.format || input.useNotes || input.mode || input.provider) throw changed();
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
      q.items.push({id:randomUUID(),text:value});
    } else {
      if (!q) throw changed();
      const index=q.items.findIndex(m=>m.id===id);
      if (action==='pause') this.pause(q,'paused');
      else if (action==='resume') {
        if (id!==q.items[0].id || !q.reason) throw changed();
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
        q.items[index].text=this.text(text);
      } else if (action==='up' && index>0 || action==='down' && index<q.items.length-1) {
        const offset=action==='up' ? -1 : 1;
        q.items.splice(index+offset,0,...q.items.splice(index,1));
      } else throw changed();
    }
    this.save();
    h.notify();
  }
}

module.exports={FollowUps};
