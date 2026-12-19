'use strict';
const {createHash,randomUUID}=require('node:crypto');
const fs=require('node:fs');
const {projectRoot}=require('./project.cjs');

const MAX_REFERENCE=5000;
function digest(data){return createHash('sha256').update(JSON.stringify(data)).digest('hex');}
const apiBinding=api=>api&&digest([api.endpoint,api.protocol,api.model]);
function rootBinding(cwd){
  const s=fs.statSync(projectRoot(cwd),{bigint:true});
  return digest([cwd,String(s.dev),String(s.ino),String(s.birthtimeNs)]);
}
const safeHead=(s,n)=>s.slice(0,n).replace(/[\uD800-\uDBFF]$/,'');
const safeTail=(s,n)=>s.slice(-n).replace(/^[\uDC00-\uDFFF]/,'');
function excerpt(entries,max=MAX_REFERENCE){
  // Visible conversation only. Include the goal as well as the latest
  // exchanges. Never splice in tool events, private notes or attachments.
  const turns=entries.filter(x=>['user','assistant','reference'].includes(x.role)&&typeof x.text==='string'&&x.text.trim())
    .map(m=>m.role+': '+m.text);
  if(!turns.length)return '';
  const combined=turns.join('\n');
  if(combined.length<=max)return combined;
  const mark='\n[…]\n';
  const first=safeHead(turns[0],Math.min(700,Math.floor(max*.2)));
  const tail=safeTail(combined,max-first.length-mark.length);
  return first+mark+tail;
}
function routes(work){
  const routes=[];
  if(work.connection.ready){
    for(const m of work.connection.models)routes.push({
      provider:'codex',model:m.id,title:'Codex · '+(m.name||m.id),efforts:m.efforts||[]});
    if(!work.connection.models.length||!work.current?.model&&work.current?.provider==='codex')routes.push({provider:'codex',model:'',title:'Codex',efforts:[]});
  }
  if(work.google.ready)for(const m of work.google.models)routes.push({
    provider:'agy',model:m.id,title:'Antigravity · '+(m.name||m.id),efforts:[]});
  if(work.api)routes.push({provider:'api',model:work.api.model,title:work.api.model+' · '+new URL(work.api.endpoint).origin,efforts:[]});
  return routes;
}

function preview(work,{id,index}={}){
  work.idle();
  const source=work.current;
  if(!source||!source.cwd||source.id!==id||source.provider==='local'||source.status==='running'||source.status==='draft'||
     !Number.isSafeInteger(index)||index<0||source.messages[index]?.role!=='assistant'||!source.messages[index].text){
    throw new Error('请选择已完成的回复，再创建分支。');
  }
  const options=routes(work);
  if(!options.length)throw new Error('请先连接要使用的模型。');
  const visible=source.messages.slice(0,index+1);
  const reference=excerpt(visible);
  const start=options.findIndex(m=>m.provider===source.provider && m.model===source.model);
  const turn=visible.filter(m=>m.role==='user'&&!m.steered).length;
  const stamp=digest([id,index,reference,options,apiBinding(work.api),rootBinding(source.cwd),source.updatedAt]);
  const children=source.messages[index].branchPoint?
    work.history.tasks.filter(task=>task.branchOf===id&&task.branchPoint===source.messages[index].branchPoint)
      .map(({id,title})=>({id,title})):[];
  return {id,index,turn,reference,stamp,options,start,effort:source.effort||'',children};
}

function fork(work,request={}){
  const data=preview(work,request);
  if(request.stamp!==data.stamp)throw new Error('对话、工作区或可用模型已变化，请重新选择分支。');
  const target=Number.isSafeInteger(request.route)&&data.options[request.route];
  const effort=request.effort||'';
  if(!target||effort&&!target.efforts.includes(effort))throw new Error('请选择可用的模型与推理强度。');
  const reference=typeof request.reference==='string'?request.reference.trim():'';
  if(!reference||reference.length>MAX_REFERENCE)throw new Error('请保留 1 至 5,000 字符的上下文。');
  if(work.api?.apiKey&&reference.includes(work.api.apiKey))throw new Error('引用中包含已配置的 API 密钥，请删除后再继续。');
  const old=work.current;
  const {provider,model}=target;
  if(request.allowWrite===true&&provider==='agy')throw new Error('此模型仅支持只读工作区。');
  const branchPoint=old.messages[request.index].branchPoint||randomUUID();
  const options={provider,model,mode:request.allowWrite===true?'workspace-write':'read-only',cwd:old.cwd,
    prefetch:old.prefetch||'adaptive',taskType:'auto',gitHistory:false,
    branchOf:old.id,branchPoint,branchTurn:data.turn,rootBinding:rootBinding(old.cwd),
    ...(provider==='api'?{apiOrigin:new URL(work.api.endpoint).origin,apiBinding:apiBinding(work.api)}:{}),
    ...(effort?{effort}:{})};
  const tasks=work.history.tasks.slice();
  const point=old.messages[request.index];
  const previous=point.branchPoint;
  const draft=work.makeTask(options,old.title);
  draft.status='draft';
  draft.messages=[{role:'reference',text:reference}];
  point.branchPoint=branchPoint;
  try{work.save();}catch(e){
    work.history.tasks=tasks;work.activeId=old.id;
    if(previous)point.branchPoint=previous;
    else delete point.branchPoint;
    throw e;
  }
  work.clearDraft();
  return draft.id;
}
module.exports={excerpt,preview,fork,apiBinding,rootBinding};
