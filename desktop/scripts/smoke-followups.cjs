'use strict';

// Loopback-only test. Hold real UI turns open while the user edits follow-ups.
const { _electron }=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {setTimeout:delay}=require('node:timers/promises');
const desktop=path.resolve(__dirname,'..');
const parent=fs.realpathSync.native(os.tmpdir());
const tmp=fs.mkdtempSync(path.join(parent,'fs-follow-smoke-'));
const profile=path.join(tmp,'profile'),cwd=path.join(tmp,'project');
const errors=[],calls=[],release=[];
const server=http.createServer(async(req,res)=>{
  const chunks=[];
  for await(const c of req)chunks.push(c);
  const {messages}=JSON.parse(Buffer.concat(chunks));
  const goal=messages.at(-1).content;
  calls.push(goal);
  release.push(()=>res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'ok'}}]})));
});
let app,page;
const $=selector=>page.locator(selector);
const click=selector=>$(selector).first().click();
async function until(test){
  for(let i=0;i<180;i++){
    assert.deepEqual(errors,[]);
    const state=await page.evaluate(()=>window.foreshadow.getState());
    if (test(state))return state;
    await delay(60);
  }
  throw new Error(String(test)+' '+await $('#warningText').textContent());
}
async function run() {
  fs.mkdirSync(profile);fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(profile,'history.json'),JSON.stringify({cwd,tasks:[]}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const env={...process.env,FORESHADOW_CODEX_PATH:path.join(tmp,'no-codex'),NO_PROXY:'127.0.0.1'};
  delete env.ELECTRON_RUN_AS_NODE;
  const exe=process.argv[2];
  app=await _electron.launch({executablePath:exe?path.resolve(exe):require('electron'),
    args:[...(exe?[]:[desktop]),'--user-data-dir='+profile],env});
  page=await app.firstWindow();page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
  await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;});
  await until(s=>s.cwd===cwd&&s.connection.error);
  await click('#connections');
  await $('#endpoint').fill('http://127.0.0.1:'+server.address().port+'/v1/chat/completions');
  await $('#apiModel').fill('loopback');
  await click('#saveApi');
  await until(s=>s.api.ready);
  await $('#settings').waitFor({state:'hidden'});
  const prompt=$('#prompt');
  await prompt.fill('梳理采购计划中各组的交付节点。');
  await click('#send');
  await until(s=>s.busy && calls.length===1);
  await $('#turnClock').waitFor();
  const started=await $('#turnClock').textContent();
  assert.match(started,/^\d+:\d{2}$/);
  await $('#queueMessage').waitFor({state:'visible'});
  assert(await $('#steerMessage').isHidden());
  for (const [i,text] of ['将日期和负责人合并到表格中。','标记仍缺报价的采购项。','临时草稿'].entries()){
    await prompt.fill(text);
    if(i===0)await prompt.press('Enter');
    else await click('#queueMessage');
    await until(s=>s.followUps.items.length===i+1);
    await page.waitForFunction(()=>document.getElementById('prompt').value==='');
  }
  await click('[data-follow="up"]:enabled');
  await click('#followList li:last-child [data-follow="remove"]');
  await click('[data-follow="edit"]');
  await $('#followText').fill('核对预算总额与报价单。');
  await click('#followSave');
  await $('#followEditor').waitFor({state:'hidden'});
  const checked=await until(s=>s.followUps.reason==='paused' && s.followUps.items.length===2);
  assert.equal(checked.followUps.items[0].text,'核对预算总额与报价单。');
  assert.equal(checked.followUps.items[1].text,'将日期和负责人合并到表格中。');
  await click('#followToggle');
  await until(s=>!s.followUps.reason);
  if(process.env.FS_FOLLOW_SHOTS)await page.screenshot({path:path.join(process.env.FS_FOLLOW_SHOTS,'queued.png')});
  await click('#languageToggle');
  assert.equal(await $('#queueMessage').innerText(),'Queue ↵');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(790,590));
  await delay(250);
  assert(await $('#followUps').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert(await $('#send').isVisible());
  if(process.env.FS_FOLLOW_SHOTS)await page.screenshot({path:path.join(process.env.FS_FOLLOW_SHOTS,'queued-small.png')});
  assert.equal(calls.length,1);
  await page.waitForFunction(t=>document.querySelector('#turnClock').textContent!==t,started);
  release[0]();await until(s=>calls.length===2 && s.followUps.items.length===1);
  assert.equal(calls[1],checked.followUps.items[0].text);
  // The local server can observe the next request before the renderer receives
  // its turn ID. Wait for the visible queue to advance before pressing Stop.
  await page.waitForFunction(()=>document.querySelectorAll('#followList li').length===1);
  await click('#send');
  await until(s=>!s.busy && s.followUps.reason==='stop');
  await $('#turnClock').waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.getElementById('followToggle').textContent.trim()==='Resume');
  assert.equal(calls.length,2);
  await click('#followToggle');
  await until(()=>calls.length===3);
  assert.equal(calls[2],checked.followUps.items[1].text);
  release[2]();
  await until(s=>!s.busy && s.followUps.items.length===0);
  assert.equal(calls.length,3);
  // Hold a source, then stage a different unapproved file while a follow-up
  // waits. Only the first source may be carried into the next model request.
  const attach=async(name,text)=>{
    await $('#attachmentPicker').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(text)});
    await page.waitForFunction(name=>[...document.querySelectorAll('.material-view')].some(b=>b.textContent.includes(name)),name);
  };
  await attach('record.txt','合同编号 CN-9284。');
  await click('.retain-material');
  await prompt.fill('核对合同。');await click('#send');
  await until(s=>s.busy&&s.followUps.pinCount===1&&calls.length===4);
  await page.waitForFunction(()=>document.getElementById('followHint').textContent.includes('With pinned files'));
  await prompt.fill('请提取编号。');await prompt.press('Enter');
  await until(s=>s.followUps.items[0]?.pinned);
  assert(await $('.follow-pin').isVisible());
  await attach('later.txt','unshared-draft');
  await prompt.fill('not sent');
  assert(await $('#queueMessage').isDisabled());
  release[3]();
  await until(s=>s.busy&&s.followUps.items.length===0&&calls.length===5);
  assert(calls[4].includes('请提取编号')&&calls[4].includes('CN-9284'));
  assert(!calls[4].includes('unshared-draft'));
  assert.equal(await prompt.inputValue(),'not sent');
  await click('#attachments .material-chip:last-child .remove-material');
  await prompt.fill('核对编号。');await click('#queueMessage');
  await until(s=>s.followUps.items.length===1);
  await click('.retain-material');
  await $('.retain-material').waitFor({state:'detached'});
  release[4]();
  await until(s=>!s.busy&&s.followUps.items[0]?.missing);
  assert.equal(calls.length,5);
  assert(await $('#followToggle').isHidden());
  await click('[data-follow="edit"]');
  assert.equal(await $('#followSave').textContent(),'Save as text');
  await click('#followSave');
  await until(s=>s.followUps.items.length===1&&!s.followUps.items[0].pinned);
  assert.equal(calls.length,5);
  await click('#followToggle');
  await until(()=>calls.length===6);
  assert.equal(calls[5],'核对编号。');
  release[5]();
  await until(s=>!s.busy&&!s.followUps.items.length);
  assert.deepEqual(errors,[]);
  console.log('Follow-ups passed on local loopback: queue, edit, reorder, remove, pause, stop, resume, pinned source, unpin, EN/ZH.');
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{
  server.closeAllConnections();server.close();
  await app?.close().catch(()=>{});
  assert.equal(path.dirname(fs.realpathSync.native(tmp)),parent);
  assert(path.basename(tmp).startsWith('fs-follow-smoke-'));
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5});
});
