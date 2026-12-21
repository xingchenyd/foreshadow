'use strict';
// Preserve the existing 40 unpinned records. Bookmarks belong to the
// history store so a queue insertion cannot evict a pinned conversation.
const RECENT = 40, MAX_PINS = 40;

function addTask(tasks, task, keep) {
  tasks.unshift(task);
  let extra = tasks.filter(t => !t.bookmarked).length - RECENT;
  while (extra > 0) {
    // Follow-ups update a task's timestamp without moving its array slot.
    // Prefer the oldest inactive record, including when timestamps tie.
    let index = -1;
    for (let i = tasks.length - 1; i > 0; i--) {
      const t = tasks[i];
      if (t.bookmarked || t.status === 'running' || keep?.(t.id)) continue;
      if (index < 0 || (t.updatedAt || 0) < (tasks[index].updatedAt || 0)) index = i;
    }
    if (index < 0) return;
    tasks.splice(index, 1);
    extra--;
  }
}

function organize(lane, data) {
  const tasks = lane.history.tasks;
  const found = tasks.find(t => t.id === data?.id);
  let rows;
  const patch = {};
  if (data?.action === 'migrate') {
    if (!Array.isArray(data.ids) || data.ids.length > MAX_PINS ||
        !data.ids.every(id => typeof id === 'string')) throw Error('请检查本地置顶记录。');
    rows = tasks.filter(t => data.ids.includes(t.id) && typeof t.bookmarked !== 'boolean');
    if (!rows.length) return;
    patch.bookmarked = true;
  } else {
    if (!found) throw Error('任务不存在。');
    rows = [found];
    if (data.action === 'pin' && typeof data.value === 'boolean') {
      patch.bookmarked = data.value;
    } else if (data.action === 'title') {
      if (!found.provider || found.provider === 'local' || found.checkpoint) throw Error('该记录不能重命名。');
      const name = typeof data.value === 'string' ? data.value.trim() : '';
      if (!name || name.length > 100 || !name.isWellFormed() || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(name))
        throw Error('标题须为 1 至 100 个字符的单行文字。');
      if (lane.api?.apiKey && name.includes(lane.api.apiKey)) throw Error('标题中包含已配置的 API 密钥，请删除后再保存。');
      patch.title = name;
      patch.renamed = true;
    } else throw Error('任务设置无效。');
  }
  if (patch.bookmarked && tasks.filter(t => t.bookmarked || rows.includes(t)).length > MAX_PINS)
    throw Error('最多置顶 40 个任务。');
  const old = rows.map(task => ({...task}));
  try {
    for (const task of rows) Object.assign(task, patch);
    lane.save();
  } catch {
    for (const [i,task] of rows.entries()) {
      for (const key of Object.keys(patch)) delete task[key];
      Object.assign(task,old[i]);
    }
    throw Error('本地任务记录保存失败，请检查磁盘空间和目录权限。');
  }
}

// The command palette asks for a literal phrase. Inspect retained chat text
// only. No provider access, file reads, hidden tool arguments or persistent
// index. Keep at most one small preview per task, newest reply first.
async function findTaskText(tasks, query, signal) {
  if(typeof query!=='string'||!query.trim()||query.length>160||!query.isWellFormed()||
     /[\x00-\x1f\x7f-\x9f]/.test(query))return [];
  const pattern=new RegExp(query.trim().replace(/[.*+?^$()|[\]\\]/g,'\\$&'),'iu');
  const rows=[];
  let until=performance.now()+5;
  for(const task of tasks.slice()){
    if(signal?.aborted)return [];
    if(task.provider==='local'||!Array.isArray(task.messages))continue;
    const entries=task.messages;
    for(let index=entries.length-1;index>=0;index--){
      if(performance.now()>=until){
        await new Promise(resolve=>setImmediate(resolve));
        if(signal?.aborted)return [];
        until=performance.now()+5;
      }
      const m=entries[index];
      if(!['user','assistant'].includes(m?.role)||m.partial||typeof m.text!=='string')continue;
      const match=pattern.exec(m.text);
      if(!match)continue;
      const from=Math.max(0,match.index-24),to=match.index+match[0].length+56;
      const snippet=(from?'…':'')+m.text.slice(from,to).toWellFormed()
        .replace(/[\s\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+/gu,' ').trim()+(to<m.text.length?'…':'');
      rows.push({id:task.id,index,role:m.role,snippet});
      break;
    }
  }
  return rows;
}
module.exports = {addTask, organize, findTaskText, RECENT, MAX_PINS};
