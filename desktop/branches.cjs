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
  const turns=[];
  for(const m of entries){
    if(m.role==='omitted'&&m.dialogue&&turns.length)turns.push('[…]');
    if(['user','assistant','reference'].includes(m.role)&&typeof m.text==='string'&&m.text.trim()){
      turns.push(m.role+': '+m.text);
    }
  }
  if(!turns.length)return '';
  const length=turns.reduce((n,s)=>n+1+s.length,-1);
  if(length<=max)return turns.join('\n');
  const mark='\n[…]\n';
  const first=safeHead(turns[0],Math.min(700,Math.floor(max*.2)));
  const size=max-first.length-mark.length;
  const end=[];
  // Do not concatenate as many as 240 long replies to return 5,000 units.
  for(let i=turns.length-1,n=0;i>=0&&n<size;i--){
    end.push(safeTail(turns[i],size));
    n+=turns[i].length+(i<turns.length-1?1:0);
  }
  return first+mark+safeTail(end.reverse().join('\n'),size);
}
// The user can narrow an overlong branch before sharing anything. Search
// just the visible prefix, including incomplete exchanges as individual
// messages so a tool event can never become part of the handoff.
function byTopic(entries,topic){
  const {SessionHistory}=require('./context.cjs');
  const rows=[];
  let turn=0;
  for(const entry of entries){
    if(entry.role==='omitted'&&Number.isSafeInteger(entry.turns))turn+=entry.turns;
    if(entry.role==='user'&&!entry.steered)turn++;
    if(!['user','assistant','reference'].includes(entry.role)||typeof entry.text!=='string'||!entry.text.trim())continue;
    rows.push({turn,role:entry.role,text:entry.text});
  }
  const chosen=new Map();
  let room=MAX_REFERENCE;
  function add(i,start,size){
    if(chosen.has(i)||chosen.size===6||room<100)return;
    const row=rows[i],prefix=(row.turn?'#'+row.turn+' ':'')+row.role+': ';
    const body=row.text;
    const allowance=Math.min(size,room-prefix.length-10);
    let from=Math.max(0,Math.min(start,body.length-allowance));
    if(/[\uDC00-\uDFFF]/.test(body[from]))from--;
    const part=safeHead(body.slice(from,from+allowance),allowance);
    const line=prefix+(from?'… ':'')+part+(from+part.length<body.length?' …':'');
    chosen.set(i,line);
    room-=line.length+2;
  }
  // Literal matches handle IDs, punctuation, short names and the middle of a
  // long reply. Unicode case folding must not move offsets in the source.
  const literal=new RegExp(topic.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&'),'iu');
  for(let i=rows.length-1;i>=0&&chosen.size<6&&room>=100;i--){
    const pos=rows[i].text.search(literal);
    if(pos>=0)add(i,pos-260,1100);
  }
  if(!chosen.size){
    const session=new SessionHistory();
    // Bound indexing on the main process even for 240 long messages.
    const cap=Math.min(8000,Math.floor(320000/Math.max(1,rows.length)));
    for(const {role,text} of rows){
      const s=safeHead(text,cap);
      session.remember(session.live,role==='user'?s:'',role==='user'?'':s);
    }
    for(const hit of session.recoverTopic(topic,{visible:0,limit:4700})){
      add(hit.turn-1,hit.offset,hit.content.length);
    }
  }
  if(!chosen.size)return '';
  // Include a brief matching exchange's other speaker if there is room.
  for(const i of [...chosen.keys()]){
    const row=rows[i],j=i+(row.role==='user'?1:-1);
    if(row.turn&&rows[j]?.turn===row.turn&&rows[j].role!==row.role&&rows[j].text.length<=Math.min(700,room-45)){
      add(j,0,700);
    }
  }
  return [...chosen.keys()].sort((a,b)=>a-b).map(i=>chosen.get(i)).join('\n\n');
}

// Reuse the branch editor for restarts. An older task can be restored
// before its provider reconnects. Keep its route fixed and read-only.
function restorePreview(work,{id}){
  const t=work.current;
  if(!t||!id||id!==t.id||!t.cwd||t.provider==='local'||['draft','running'].includes(t.status)){
    throw new Error('该记录不能恢复为新任务。');
  }
  const note=require('./turn-budget.cjs').recovery(t);
  const body=excerpt(t.messages,MAX_REFERENCE-note.length);
  const reference=note+body;
  if(!body)throw new Error('没有可恢复的对话。');
  const length=textSize(t.messages);
  const stamp=digest([id,t.updatedAt,reference,t.provider,t.model,t.effort,rootBinding(t.cwd),apiBinding(work.api)]);
  return {restore:true,id,stamp,reference,clipped:length+note.length>MAX_REFERENCE,model:t.model||t.provider};
}

function restoredText(work,input){
  const view=restorePreview(work,input||{id:work.current?.id});
  if(!input)return view.reference;
  if(!input.stamp||input.stamp!==view.stamp)throw new Error('对话、工作区或可用模型已变化，请重新选择分支。');
  const text=typeof input.reference==='string'?input.reference.trim():'';
  if(!text||text.length>MAX_REFERENCE)throw new Error('请保留 1 至 5,000 字符的上下文。');
  if(work.api?.apiKey&&text.includes(work.api.apiKey))throw new Error('引用中包含已配置的 API 密钥，请删除后再继续。');
  return text;
}

function textSize(messages){
  return messages.reduce((n,m)=>['user','assistant','reference'].includes(m.role)&&m.text?.trim()?n+m.role.length+3+m.text.length:n,-1);
}

function match(work,request){
  const data=request.restore?restorePreview(work,request):preview(work,request);
  if(request.stamp!==data.stamp)throw new Error('对话、工作区或可用模型已变化，请重新选择分支。');
  const topic=typeof request.topic==='string'?request.topic.trim():'';
  if(!topic||topic.length>256||!data.clipped)return '';
  const messages=work.current.messages;
  return byTopic(data.restore?messages:messages.slice(0,data.index+(data.revise?0:1)),topic);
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

function preview(work,{id,index,revise=false}={}){
  work.idle();
  const source=work.current;
  const point=source?.messages[index];
  const edit=revise===true;
  if(!source||!source.cwd||source.id!==id||source.provider==='local'||source.status==='running'||source.status==='draft'||
     !Number.isSafeInteger(index)||index<0||point?.role!==(edit?'user':'assistant')||!point.text||
     (edit&&(point.steered||typeof point.text!=='string'||point.text.length>64000))){
    throw new Error('请选择已完成的回复，再创建分支。');
  }
  const options=routes(work);
  if(!options.length)throw new Error('请先连接要使用的模型。');
  // Editing an earlier request uses only the preceding visible exchanges.
  // The original question is for the local composer, never the reference.
  const visible=source.messages.slice(0,index+(edit?0:1));
  const original=edit?{text:point.text,format:point.format||'',attachments:point.attachments?.length||0}:undefined;
  const reference=excerpt(visible);
  const start=options.findIndex(m=>m.provider===source.provider && m.model===source.model);
  const turn=visible.reduce((n,m)=>n+(m.role==='user'&&!m.steered?1:
    m.role==='omitted'&&Number.isSafeInteger(m.turns)?m.turns:0),edit?1:0);
  const stamp=digest([id,index,reference,original,options,apiBinding(work.api),rootBinding(source.cwd),source.updatedAt]);
  const children=source.messages[index].branchPoint?
    work.history.tasks.filter(task=>task.branchOf===id&&task.branchPoint===source.messages[index].branchPoint)
      .map(({id,title})=>({id,title})):[];
  const length=textSize(visible);
  return {id,index,turn,reference,stamp,options,start,effort:source.effort||'',children,clipped:length>MAX_REFERENCE,
    ...(edit?{revise:true,original}:{})};
}

function fork(work,request={}){
  const data=preview(work,request);
  if(request.stamp!==data.stamp)throw new Error('对话、工作区或可用模型已变化，请重新选择分支。');
  const target=Number.isSafeInteger(request.route)&&data.options[request.route];
  const effort=request.effort||'';
  if(!target||effort&&!target.efforts.includes(effort))throw new Error('请选择可用的模型与推理强度。');
  const reference=typeof request.reference==='string'?request.reference.trim():'';
  const blank=!!data.revise&&!data.reference;
  if(blank?reference!=='':!reference||reference.length>MAX_REFERENCE)throw new Error('请保留 1 至 5,000 字符的上下文。');
  if(work.api?.apiKey&&reference.includes(work.api.apiKey))throw new Error('引用中包含已配置的 API 密钥，请删除后再继续。');
  const old=work.current;
  const {provider,model}=target;
  if(request.allowWrite===true&&provider==='agy')throw new Error('此模型仅支持只读工作区。');
  const branchPoint=old.messages[request.index].branchPoint||randomUUID();
  const options={provider,model,mode:request.allowWrite===true?'workspace-write':'read-only',cwd:old.cwd,
    prefetch:old.prefetch||'adaptive',taskType:'auto',gitHistory:false,
    branchOf:old.id,branchPoint,branchTurn:data.turn-(data.revise?1:0),rootBinding:rootBinding(old.cwd),
    ...(blank?{noExcerpt:true}:{}),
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
module.exports={excerpt,byTopic,match,preview,fork,apiBinding,rootBinding,restorePreview,restoredText};
