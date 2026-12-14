'use strict';
const {BrowserWindow,session}=require('electron');
const {randomUUID}=require('node:crypto');
const {previewFile}=require('./project.cjs');

// A separate in-memory site, no preload or Node bridge. Serve just the
// generated web assets captured at the moment the user chooses Preview.
const windows=new Set();
async function previewSite(cwd,entry,outputs) {
  const id=randomUUID();
  const root='foreshadow-preview://project/';
  const partition=session.fromPartition('preview-'+id,{cache:false});
  const available=new Map();
  const types={html:'text/html',htm:'text/html',css:'text/css',js:'text/javascript',mjs:'text/javascript',json:'application/json',svg:'image/svg+xml'};
  let size=0;
  for(const name of [entry,...outputs.filter(p=>p!==entry)]){
    const ext=name.split('.').at(-1).toLowerCase();
    if(!Object.hasOwn(types,ext)||size>=4*1024*1024)continue;
    const data=await previewFile(cwd,name).catch(()=>null);
    if(!data || data.truncated)continue;
    available.set(name,{content:data.content,type:types[ext]});
    size+=Buffer.byteLength(data.content);
  }
  if(!available.has(entry)) throw new Error('页面已移动、过大或无法预览。');
  partition.setPermissionCheckHandler(()=>false);
  partition.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  partition.on('will-download',e=>e.preventDefault());
  partition.webRequest.onBeforeRequest((d,done)=>done({cancel:!d.url.startsWith(root)&& !d.url.startsWith('data:')}));
  partition.protocol.handle('foreshadow-preview',req=>{
    let resource;
    try {resource=available.get(decodeURIComponent(new URL(req.url).pathname.slice(1)));}catch{}
    if(!resource||!req.url.startsWith(root)) return new Response('Not found',{status:404});
    return new Response(resource.content,{headers:{
      'Content-Type':resource.type+'; charset=utf-8',
      'X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"
    }});
  });
  const win=new BrowserWindow({width:1050,height:740,title:'Foreshadow · '+entry,autoHideMenuBar:true,
    webPreferences:{session:partition,contextIsolation:true,sandbox:true,nodeIntegration:false,webviewTag:false,disableDialogs:true}});
  windows.add(win);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.on('page-title-updated',e=>e.preventDefault());
  win.once('closed',()=>{windows.delete(win);partition.protocol.unhandle('foreshadow-preview');available.clear();});
  try {await win.loadURL(root+entry.split('/').map(encodeURIComponent).join('/'));}catch(err){win.destroy();throw err;}
}
module.exports={previewSite,closePreviews:()=>{for(const win of windows)win.destroy();}};
