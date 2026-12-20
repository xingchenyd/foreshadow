'use strict';

// Keep provisional text out of saved history, journal, exports and model
// context. A final answer enters the durable transcript exactly once.
const provisional=new WeakMap();
function preview(task,text){
  if(text)provisional.set(task,{role:'assistant',partial:true,text});
  else provisional.delete(task);
}
function visible(task){
  const entry=provisional.get(task);
  return entry?[...task.messages,entry]:task?.messages||[];
}

// Renderer updates share one timer. A new task, a tool, a usage counter or
// a final status always replaces any queued text patch with a full snapshot.
// The transport operates on display text only, after workspace redaction.
function createStream({getState,send,schedule=setTimeout}) {
  let queued=false,full=false,tail=null,base=null;
  function request(task) {
    if(!task)full=true;
    else if(tail && task!==tail)full=true;
    tail=task;
    if(queued)return;
    queued=true;
    schedule(flush,25);
  }
  function flush(){
    const task=tail, needFull=full;
    queued=full=false;
    tail=null;
    const list=visible(task),index=list.length-1;
    const last=list[index];
    if(!needFull&&base&&base.id===task?.id&&base.index===index&&last?.role==='assistant'&&
        last.partial===base.partial&&typeof last.text==='string'&&last.text.startsWith(base.text)) {
      const offset=base.text.length;
      if(last.text.length===offset)return;
      base.text=last.text;
      send({type:'assistant-text',id:base.id,index,offset,append:last.text.slice(offset)});
      return;
    }
    const next=getState();
    const entry=next.messages.at(-1);
    base=next.busy&&next.activeId&&entry?.role==='assistant'&&typeof entry.text==='string'
      ?{id:next.activeId,index:next.messages.length-1,text:entry.text,partial:entry.partial}:null;
    send(next);
  }
  return {update:()=>request(null),text:request};
}
module.exports={createStream,preview,visible};
