'use strict';
// A synthetic model on loopback. No credentials, user workspaces or installed Codex.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const assert=require('node:assert/strict');
const { _electron }=require('playwright-core');
const {exportDocument}=require('../exports.cjs');
const {extractMaterial}=require('../materials.cjs');
const desktop=path.resolve(__dirname,'..');
// macOS may expose TMPDIR under /var, an alias for /private/var.
// Use a canonical fixture path, as the attachment reader rejects links.
const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'foreshadow-delivery-'));
const profile=path.join(root,'profile');
const calls=[];
let app;
const server=http.createServer(async(req,res)=>{
  const chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  const request=JSON.parse(Buffer.concat(chunks));
  calls.push(request);
  const answer=msg=>res.end(JSON.stringify({choices:[{message:{role:'assistant',...msg}}]}));
  const call=(name,args)=>answer({tool_calls:[{id:'t'+calls.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  if(calls.length===1) return call('read_material',{id:'M2',offset:2480,length:100});
  if(calls.length===2) return answer({content:'# 月报\n\n|实验室|到场率|\n|---|---|\n|东区|90%|\n|西区|75%|'});
  if(calls.length===3) return call('write_file',{path:'index.html',content:'<!doctype html><link rel="stylesheet" href="app.css"><button>预约</button><output>0</output><script>document.querySelector("button").onclick=()=>document.querySelector("output").value++</script>'});
  if(calls.length===4) return call('write_file',{path:'app.css',content:'body{color:blue}'});
  return answer({content:'预约页面已生成。'});
});

async function run(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const env={...process.env,FORESHADOW_CODEX_PATH:path.join(root,'absent'),NO_PROXY:'127.0.0.1'};
  delete env.ELECTRON_RUN_AS_NODE;
  const executablePath=process.argv[2] ? path.resolve(process.argv[2]) : require('electron');
  const args=[...(process.argv[2]?[]:[desktop]),'--user-data-dir='+profile];
  app=await _electron.launch({executablePath,args,env});
  const page=await app.firstWindow();
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await app.evaluate(({app,dialog},dir)=>{
    app.setPath('documents',dir);
    dialog.showMessageBoxSync=(_win,cfg)=>cfg.message.includes('API')||cfg.title.includes('关闭')?1:0;
  },root);
  const $=selector=>page.locator(selector);
  await $('#connections').click();
  await $('#endpoint').fill('http://127.0.0.1:'+server.address().port+'/v1/chat/completions');
  await $('#apiModel').fill('offline');
  await $('#saveApi').click();
  await $('#outputFormat').selectOption('docx');
  await $('#attachmentPicker').setInputFiles([
    {name:'月报.docx',mimeType:'application/octet-stream',buffer:await exportDocument('docx','## 数据\n东区到场 72 人，预约 80 人。','素材')},
    {name:'附录.txt',mimeType:'text/plain',buffer:Buffer.from('附录'.repeat(1250)+'西区预约40人，到场30人。')}
  ]);
  await $('.material-chip').nth(1).waitFor();
  await $('.material-view').first().click();
  assert.match(await $('.material-body').innerText(),/东区到场/);
  await page.keyboard.press('Escape');
  await $('#prompt').fill('统计两个场地的到场率');
  await $('#send').click();
  // Export completion and the asynchronous Markdown render can arrive in
  // either order. Require both the artifact and the exact rendered rows.
  await $('.message.artifact').waitFor();
  await $('.chat-table tr').nth(2).waitFor();
  assert.equal(await $('.chat-table tr').count(),3);
  assert.equal(calls.length,2);
  assert(!JSON.stringify(calls[0]).includes('西区预约'));
  assert.match(calls[1].messages.at(-1).content,/西区预约/);
  const file=await $('.message.artifact strong').innerText();
  const data=await extractMaterial(path.join(root,'Foreshadow','Exports',file));
  assert.match(data.text,/90%/);
  assert(!fs.readFileSync(path.join(profile,'history.json'),'utf8').includes('西区预约'));
  await $('#newTask').click();
  await $('#createFolder').click();
  await $('#mode').selectOption('workspace-write');
  await $('#prompt').fill('建立预约小应用');
  await $('#send').click();
  await $('.open-web').waitFor();
  const event=app.waitForEvent('window');
  await $('.open-web').click();
  const win=await event;
  await win.locator('button').click();
  assert.equal(await win.locator('output').innerText(),'1');
  assert.equal(await win.evaluate(()=>getComputedStyle(document.body).color),'rgb(0, 0, 255)');
  assert.equal(await win.evaluate(()=>typeof window.foreshadow),'undefined');
  assert.equal(calls.length,5);
  assert.deepEqual(errors,[]);
  console.log('Delivery passed: isolated workspace, DOCX, long attachment, auto-export, web build, interactive preview.');
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(()=>{});
  server.close();
  if(path.dirname(root)===os.tmpdir() && path.basename(root).startsWith('foreshadow-delivery-')){
    fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
  }
});
