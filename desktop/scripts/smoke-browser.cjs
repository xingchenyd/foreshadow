'use strict';

// A real sandboxed Electron viewer, with an ephemeral npm development
// server and temporary mock pages. No user account, app profile or model.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const net=require('node:net');
const assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const {BrowserDesk}=require('../browser.cjs');

function freePort(){
  return new Promise((resolve,reject)=>{
    const s=net.createServer();
    s.once('error',reject);
    s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>resolve(port));});
  });
}
async function smoke(root){
  const {app,BrowserWindow,dialog}=require('electron');
  await app.whenReady();
  assert.equal(app.getPath('userData'),path.join(root,'profile'));
  const cwd=path.join(root,'fixture');
  const owner=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  const approved=[];
  const workspace={cwd,ensureFree(){}};
  const desk=new BrowserDesk({owner:()=>owner,workspace:()=>workspace});
  const run=(action,arg={})=>desk.handle({action,...arg});
  const port=await freePort();
  dialog.showMessageBox=async(_win,request)=>{
    approved.push(request.message);
    const okay=request.detail.includes('127.0.0.1:'+port)||request.detail.includes('node preview.cjs');
    return {response:okay?1:0};
  };
  try{
    assert.equal((await run('scripts'))[0].name,'dev');
    let s=(await run('start',{name:'dev',folder:'',port})).servers[0];
    for(let n=0;n<60&&s.status==='starting';n++){
      await wait(200);s=(await run('status')).servers[0];
    }
    assert.equal(s.status,'ready',s.log);
    await run('preview',{id:s.id});
    await run('focus');await wait(200);
    assert.equal(await desk.page.win.webContents.executeJavaScript('typeof window.foreshadow'),'undefined');
    assert.equal(await desk.page.win.webContents.executeJavaScript('typeof require'),'undefined');
    const material=await run('extract');
    assert.match(material.text,/公开材料/);
    assert(!material.text.includes('hidden'));
    await desk.page.win.webContents.executeJavaScript('window.getSelection().selectAllChildren(document.querySelector("h1"))');
    assert.equal((await run('extract',{selection:true})).text,'公开材料');
    await run('find',{query:'示例'});
    const grant=await run('grant');
    const page=desk.bind(grant.ticket,cwd);
    assert.match(JSON.parse(await page({action:'read'})).text,/示例/);
    assert.equal(JSON.parse(await page({action:'find',query:'示例'})).match,5);
    const links=JSON.parse(await page({action:'links'})).links;
    assert.deepEqual(links,[{index:1,label:'第二页'}]);
    const next=JSON.parse(await page({action:'follow',index:1}));
    assert.match(next.text,/另一段内容/);
    assert.equal(approved.length,3);
    page.dispose();
    await assert.rejects(page({action:'read'}));
    await run('stop',{id:s.id});
    assert.equal((await run('status')).servers[0].status,'stopped');
    assert.equal((await run('status')).page,null);
    console.log('Browser passed: explicit npm service, isolated page, selection, search, one-turn read, approved follow, revoke and stop.');
  }finally{
    await desk.close();owner.destroy();
  }
}

async function integrated(root,exe){
  const { _electron }=require('playwright-core');
  const http=require('node:http');
  const profile=path.join(root,'profile'),cwd=path.join(root,'fixture');
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile,'history.json'),JSON.stringify({cwd,tasks:[]}));
  const port=await freePort(), calls=[];
  const model=http.createServer(async(req,res)=>{
    const parts=[];for await (const c of req)parts.push(c);
    const body=JSON.parse(Buffer.concat(parts));
    calls.push(body);
    const call=args=>({tool_calls:[{id:'b'+calls.length,type:'function',function:{name:'browse_page',arguments:JSON.stringify(args)}}]});
    const actions=[{action:'read'},{action:'links'},{action:'follow',index:1}];
    const answer=actions[calls.length-1]?call(actions[calls.length-1]):{content:'Page read complete.'};
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{message:{role:'assistant',...answer}}]}));
  });
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
  const env={...process.env,NO_PROXY:'127.0.0.1',FORESHADOW_CODEX_PATH:path.join(root,'absent')};
  delete env.ELECTRON_RUN_AS_NODE;
  let app,page;
  try{
    const args=[...(exe?[]:[path.resolve(__dirname,'..')]),'--user-data-dir='+profile];
    app=await _electron.launch({executablePath:exe?path.resolve(exe):require('electron'),args,env});
    page=await app.firstWindow();page.setDefaultTimeout(8500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
    await app.evaluate(({dialog},port)=>{
      dialog.showMessageBox=async(_win,req)=>({response:req.detail.includes('127.0.0.1:'+port)||req.detail.includes('node preview.cjs')?1:0});
      dialog.showMessageBoxSync=()=>1;
    },port);
    const $=s=>page.locator(s);
    const click=sel=>$(sel).click();
    await click('#connections');
    await $('#endpoint').fill('http://127.0.0.1:'+model.address().port+'/v1/chat/completions');
    await $('#apiModel').fill('browser-fixture');
    await click('#saveApi');
    await click('#browseWorkspace');
    await click('#browseServiceTab');
    await $('#serverPort').fill(String(port));
    await click('#serverStart');
    await page.locator('.reader-state').filter({hasText:'就绪'}).waitFor();
    const event=app.waitForEvent('window',{timeout:7500});
    await click('#preview-'+port);
    const preview=await event;
    await preview.locator('h1').waitFor({timeout:5000});
    assert.equal(await preview.evaluate(()=>typeof window.foreshadow),'undefined');
    await click('#browsePageTab');
    await click('#browseAttach');
    await $('.material-view').waitFor();
    await click('.material-view');
    assert.match(await $('.material-body').innerText(),/公开材料/);
    await page.keyboard.press('Escape');
    await click('#browseWorkspace');
    await click('#browseGrant');
    await $('.reader-badge').waitFor();
    await $('#prompt').fill('Read the selected page only.');
    await click('#send');
    await page.getByText('Page read complete.',{exact:false}).first().waitFor();
    assert.equal(calls.length,4);
    assert(calls[0].tools.some(t=>t.function.name==='browse_page'));
    assert.match(calls[1].messages.at(-1).content,/公开材料/);
    assert.match(calls[2].messages.at(-1).content,/第二页/);
    assert.match(calls[3].messages.at(-1).content,/另一段内容/);
    assert.equal(await page.evaluate(async()=> (await window.foreshadow.browser({action:'status'})).page.shared),false);
    await click('#browseWorkspace');
    await click('#browseServiceTab');
    await click('#stop-'+port);
    await page.locator('.reader-state').filter({hasText:'已停止'}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('Browser UI passed: npm script, preview, attach, single-turn consent, model read, approved follow and stop.');
  }catch(err){
    if(page)console.error(await page.evaluate(()=>[document.querySelector('.reader-message')?.textContent,document.querySelector('#warningText')?.textContent,document.querySelector('.reader-log')?.textContent]).catch(()=>[]));
    throw err;
  }finally{
    model.closeAllConnections();model.close();
    if(app)await app.close();
  }
}
if(process.versions.electron){
  const {app}=require('electron');
  const dir=process.argv.find(v=>v.startsWith('--fixture=')).slice('--fixture='.length);
  smoke(dir).then(()=>app.exit(0)).catch(err=>{console.error(err);app.exit(1);});
}else{
  const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'foreshadow-browser-'));
  const fixture=path.join(root,'fixture');
  fs.mkdirSync(fixture);
  fs.writeFileSync(path.join(fixture,'package.json'),JSON.stringify({private:true,scripts:{dev:'node preview.cjs'}}));
  fs.writeFileSync(path.join(fixture,'preview.cjs'),[
    "const http=require('node:http');",
    "const a='<h1>公开材料</h1><p>示例</p><p hidden>hidden</p><a href=\"/guide\">第二页</a><a href=\"/login\">登录</a><a href=\"https://example.org/\">Other</a>';",
    "const b='<main>另一段内容</main>';",
    "http.createServer((req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(req.url==='/guide'?b:a);}).listen(Number(process.env.PORT),process.env.HOST);"
  ].join('\n'));
  const env={...process.env,NO_PROXY:'127.0.0.1'};
  delete env.ELECTRON_RUN_AS_NODE;
  (async()=>{
    if(process.argv[2]==='--isolated'){
      const run=require('node:child_process').spawnSync(require('electron'),[__filename,'--fixture='+root,'--user-data-dir='+path.join(root,'profile')],{stdio:'inherit',env});
      process.exitCode=run.status??1;
    }else await integrated(root,process.argv[2]);
  })().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>{
    if(path.dirname(root)===fs.realpathSync.native(os.tmpdir())&&path.basename(root).startsWith('foreshadow-browser-')){
      fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
    }
  });
}
