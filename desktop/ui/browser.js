'use strict';
function createBrowserDesk({$,el,icon,bridge,warn,errorText,tasks,controls}){
  const en=()=>document.documentElement.lang==='en';
  const tr=(zh,english)=>en()?english:zh;
  let current,provider,ticket=null,poll,waiting=false,selected='page',lastServer='';
  const ask=(action,args={})=>bridge.browser({action,en:en(),...args});
  const launcher=el('button','icon-button');
  launcher.id='browseWorkspace';
  launcher.type='button';
  launcher.append(icon('globe'));
  $('toggleTerminal').before(launcher);
  const badge=el('button','reader-badge'); badge.hidden=true;
  $('composer').prepend(badge);
  const dlg=el('dialog','reader-dialog');
  dlg.id='browserDialog';dlg.setAttribute('aria-labelledby','readerTitle');
  document.body.append(dlg);
  const status=el('p','reader-message');
  status.setAttribute('role','status');
  function note(message=''){status.hidden=!message;status.textContent=message;}
  async function act(next){
    if(waiting)return;
    waiting=true;dlg.classList.add('working');note();
    try{await next();}catch(err){if(dlg.open)note(errorText(err));else warn(errorText(err));}
    finally{waiting=false;dlg.classList.remove('working');}
  }
  const button=(id,label,next,css='')=>{
    const btn=el('button',css,label);
    btn.type='button';btn.id=id;btn.onclick=()=>act(next);
    return btn;
  };
  function field(id,label){
    const input=el('input');input.type='text';input.id=id; input.placeholder=label;input.ariaLabel=label;input.autocomplete='off';input.spellcheck=false;
    return input;
  }
  function row(...children){const line=el('div','reader-row');line.append(...children);return line;}
  function sync(view,choice){
    const id=view.activeId||'';
    if(ticket&&(view.cwd!==ticket.cwd ||id!==ticket.id||choice.provider!==ticket.provider||choice.model!==ticket.model)){
      ticket=null;
    }
    provider=choice;current=view;
    launcher.title=launcher.ariaLabel=tr('浏览网页与启动本地服务','Web and local servers');
    badge.hidden=!ticket;
    badge.textContent=ticket?tr('本轮网页 · ','Web for this turn · ')+ticket.origin+'  ×':'';
    badge.title=tr('取消网页授权','Revoke web access');
    launcher.classList.toggle('sharing',!!ticket);
  }
  function clear(){ticket=null;badge.hidden=true;launcher.classList.remove('sharing');}
  badge.onclick=()=>act(async()=>{await ask('revoke');clear();});
  function show(address=''){
    lastServer='';note();
    const heading=el('h3','',tr('网页与服务','Web and local servers'));heading.id='readerTitle';
    const close=el('button','icon-button');close.append(icon('close'));close.ariaLabel=tr('关闭','Close');close.onclick=()=>dlg.close();
    const head=row(icon('globe'),heading,close);
    const page=el('section'),services=el('section');
    const pageTab=button('browsePageTab',tr('浏览网页','Web page'),()=>tab('page'));
    const serviceTab=button('browseServiceTab',tr('本地服务','Local servers'),()=>tab('services'));
    const tabs=row(pageTab,serviceTab);tabs.classList.add('reader-tabs');
    const url=field('browseUrl','https://…');url.maxLength=2048;
    if(address){url.value=address;selected='page';}
    const go=button('browseOpen',tr('打开','Open'),async()=>{
      let value=url.value.trim();
      if(!value.includes('://'))value=(/^(localhost|127\.0\.0\.1):/.test(value)?'http://':'https://')+value;
      note(tr('正在打开临时窗口…','Opening a temporary window…'));
      clear();update(await ask('open',{url:value}));note();
    },'reader-primary');
    url.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)go.click();};
    const intro=el('p','reader-description',tr('打开公开 HTTPS 页面或本机网址。独立临时窗口不共享已有浏览器数据。','Open a public HTTPS page or local address in a separate temporary window.'));
    const tools=el('div','reader-box');tools.hidden=true;
    const title=el('strong','ellipsis'),source=el('p','ellipsis reader-description');
    const jump=button('browseFocus',tr('显示窗口','Show window'),()=>ask('focus'));
    const closePage=button('browseClose',tr('关闭网页','Close page'),async()=>{update(await ask('close'));clear();});
    const query=field('browseQuery',tr('查找页面文字','Find on page'));query.maxLength=96;
    const find=button('browseFind',tr('查找','Find'),()=>ask('find',{query:query.value}));
    query.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)find.click();};
    async function attach(selection){
      const view=current;
      const {text,source,cut,host}=await ask('extract',{selection});
      if(current.activeId!==view.activeId||view.cwd!==current.cwd)throw new Error(tr('请重新选择任务。','Task changed.'));
      if($('attach').disabled)throw new Error(tr('请先新建可编辑的任务。','Create an editable task first.'));
      const filename=(selection?'selection-':'web-')+host.slice(0,55)+'.txt';
      const body=source+'\n\n'+text+(cut?tr('\n[仅取前 80,000 字符]','\n[Excerpt up to 80,000 characters]'):'');
      dlg.close();
      await tasks.add([new File([body],filename,{type:'text/plain'})]);
    }
    const all=button('browseAttach',tr('添加网页正文','Attach text'),()=>attach(false));
    const selectedText=button('browseSelection',tr('添加选中文字','Attach selection'),()=>attach(true));
    const allow=button('browseGrant',tr('本轮允许浏览','Allow for this turn'),async()=>{
      if(!current.cwd||$('composer').hidden||provider.provider==='local'||current.busy){
        throw new Error(tr('请先进入可发送任务的工作区。','Choose a workspace with an editable task.'));
      }
      const id=current.activeId||'',cwd=current.cwd;
      const grant=await ask('grant');
      if(cwd!==current.cwd||id!==(current.activeId||'')){await ask('revoke');return;}
      ticket={...grant,cwd,id,provider:provider.provider,model:provider.model};
      controls();dlg.close();$('prompt').focus();
    },'reader-primary');
    const revoke=button('browseRevoke',tr('取消网页授权','Revoke access'),async()=>{update(await ask('revoke'));clear();});
    const desc=el('p','reader-description',tr('正文可作为附件核对后发送。授权仅限本轮读取、查找和列出链接。每次打开同源链接都需确认。','Review text before sending as an attachment. One-turn access covers reading, finding and listing links. Each same-site link needs separate approval.'));
    tools.append(row(title,jump,closePage),source,row(query,find,
      button('browseBack',tr('后退','Back'),async()=>{clear();await ask('back');}),
      button('browseReload',tr('刷新','Reload'),async()=>{clear();await ask('reload');})),
      row(all,selectedText,allow,revoke),desc);
    page.append(intro,row(url,go),tools);
    const scripts=el('select');scripts.id='serverScript';scripts.ariaLabel=tr('启动脚本','Launch script');
    const port=field('serverPort',tr('端口','Port'));port.type='number';port.min=1024;port.max=65535;port.value='5173';
    const cmd=el('code','reader-cmd');
    const launch=button('serverStart',tr('启动','Start'),async()=>{
      const script=items[Number(scripts.value)];
      update(await ask('start',{folder:script.folder,name:script.name,port:Number(port.value)}));
    },'reader-primary');
    let items=[];
    scripts.onchange=()=>{
      const item=items[Number(scripts.value)];
      launch.disabled=!item;scripts.disabled=!item;port.disabled=!item;
      cmd.textContent=item?item.cmd:tr('未发现可启动的 npm 脚本。可在网页标签中输入已运行的本机网址。','No supported npm scripts. Open a running local URL in Web page.');
    };
    const list=el('div','reader-services');
    services.append(el('p','reader-description',tr('从项目目录或常见前后端子目录启动 npm 脚本。每次启动都需确认，最多同时运行两项。','Start npm scripts in this project or common subfolders. Each launch needs approval. Up to two can run.')),
      row(scripts,port,launch),cmd,list);
    async function tab(id){
      selected=id;note();
      page.hidden=id!=='page';services.hidden=id!=='services';
      pageTab.setAttribute('aria-selected',String(!page.hidden));serviceTab.setAttribute('aria-selected',String(!services.hidden));
      if(!services.hidden){
        launch.disabled=true;
        items=await ask('scripts');
        scripts.replaceChildren(...items.map((s,i)=>new Option((s.folder||'.')+' / npm run '+s.name,i)));
        scripts.onchange();
      }else url.focus();
      update(await ask('status'));
    }
    function update(state){
      const p=state.page;
      if(ticket&&!p?.shared)clear();
      tools.hidden=!p;
      if(p){
        title.textContent=p.title||p.origin;
        source.textContent=p.location||p.origin;
        allow.hidden=p.shared;revoke.hidden=!p.shared;
        all.disabled=selectedText.disabled=allow.disabled=!!p.loading||!p.visible;
      }
      const next=JSON.stringify(state.servers);
      if(next===lastServer)return;
      lastServer=next;
      list.replaceChildren();
      for(const s of state.servers){
        const box=el('div','reader-box');
        const label=el('strong','ellipsis',(s.folder?s.folder+' / ':'')+s.name+' · '+s.port);label.title=s.cwd;
        const states={starting:tr('启动中','Starting'),ready:tr('就绪','Ready'),waiting:tr('等待端口','Waiting for port'),stopping:tr('停止中','Stopping'),stopped:tr('已停止','Stopped')};
        const summary=row(label,el('span','reader-state',states[s.status]||s.status));
        if(!['stopped','stopping'].includes(s.status)){
          const preview=button('preview-'+s.port,tr('预览','Preview'),async()=>{clear();update(await ask('preview',{id:s.id}));});
          preview.disabled=s.status==='starting';
          summary.append(preview,button('stop-'+s.port,tr('停止','Stop'),async()=>update(await ask('stop',{id:s.id}))));
        }
        box.append(summary);
        if(s.log){
          const log=el('pre','reader-log',s.log);
          box.append(log);requestAnimationFrame(()=>log.scrollTop=log.scrollHeight);
        }
        list.append(box);
      }
    }
    dlg.replaceChildren(head,tabs,page,services,status);
    dlg.showModal();
    void act(()=>tab(selected));
    poll=setInterval(()=>{if(!waiting&&dlg.open)ask('status').then(update).catch(()=>{});},900);
  }
  dlg.addEventListener('close',()=>clearInterval(poll));
  launcher.onclick=()=>{if(current&&!dlg.open)show();};
  function suggest(address){
    if(!current||waiting||dlg.open||document.querySelector('dialog[open]'))return;
    // Populate the review field only. Opening or sharing still needs a
    // distinct user gesture through the existing web controls.
    show(address);
  }
  return {sync,ticket:()=>ticket?.ticket,clear,suggest};
}
