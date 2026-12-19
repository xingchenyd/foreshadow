'use strict';

// Never apply an append to a different task or a replaced message. The main
// process also sends full snapshots on navigation, non-text events and exit.
function transcriptUpdates({getState,current,render,append,fail}) {
  let recovery=null;
  return function update(frame) {
    if(frame?.type!=='assistant-text') {
      recovery=null;
      render(frame);
      return;
    }
    const view=current();
    const last=view?.messages.at(-1);
    if(view?.busy && view.activeId===frame.id && view.messages.length===frame.index+1 &&
        last?.role==='assistant' && last.text.length===frame.offset && typeof frame.append==='string') {
      recovery=null;
      const messages=view.messages.slice();
      messages[frame.index]={...last,text:last.text+frame.append};
      append({...view,messages},frame.index);
      return;
    }
    if(recovery)return;
    const request=recovery=getState();
    request.then(value=>{
      if(recovery===request)update(value);
    },e=>{
      if(recovery===request){recovery=null;fail(e);}
    });
  };
}
if(typeof module!=='undefined')module.exports={transcriptUpdates};
