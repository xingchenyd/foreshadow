'use strict';

// A no-account, loopback-only UI exercise for the two-agent workflow.
// Optional first argument: a packaged Foreshadow Agent executable.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {_electron}=require('playwright-core');

const desktop=path.resolve(__dirname,'..');
const parent=fs.realpathSync.native(os.tmpdir());
const dir=fs.mkdtempSync(path.join(parent,'foreshadow-jobs-'));
const profile=path.join(dir,'profile'),project=path.join(dir,'workspace');
const errors=[],calls=[],pair=[],foreground=[];
const endpoint='/v1/chat/completions';
const server=http.createServer(async(req,res)=>{
  const chunks=[];
  for await(const c of req)chunks.push(c);
  const payload=JSON.parse(Buffer.concat(chunks));
  const text=payload.messages.at(-1).content;
  calls.push({text,tools:payload.tools.map(t=>t.function.name)});
  const answer=content=>res.end(JSON.stringify({choices:[{message:{role:'assistant',content}}]}));
  if(text.startsWith('Read-only independent')||text.startsWith('Independent read-only')){
    pair.push(()=>answer(text.startsWith('Independent')?'review-verified':'analysis-verified'));
    return;
  }
  if(text.startsWith('Synthesize'))return answer('synthesis-verified');
  if(text.includes('hold UI lane')){
    foreground.push(()=>answer('lane finished'));
    return;
  }
  if(text.startsWith('wait')&&calls.length===4)return; // Cancel this request from the UI.
  answer('continued');
});
let app,page;
const $=selector=>page.locator(selector);
const click=selector=>$(selector).first().click();
const get=()=>page.evaluate(()=>window.foreshadow.getState());
async function until(check){
  for(let i=0;i<225;i++){
    if(errors.length)throw new Error(errors[0]);
    const s=await get();
    if(check(s))return s;
    await delay(60);
  }
  throw new Error('Timed out: '+check+' ('+(await $('#jobIssue').textContent())+')');
}
async function boot(){
  const env={...process.env,FORESHADOW_CODEX_PATH:path.join(dir,'no-codex'),NO_PROXY:'127.0.0.1'};
  delete env.ELECTRON_RUN_AS_NODE;
  const exe=process.argv[2];
  app=await _electron.launch({executablePath:exe?path.resolve(exe):require('electron'),
    args:[...(exe?[]:[desktop]),'--user-data-dir='+profile],env});
  page=await app.firstWindow();page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
  await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=(_win,cfg)=>/关闭|Quit/.test(cfg.title)?1:0;});
  await until(s=>s.cwd===project&&s.connection.error);
}
async function connect(){
  await click('#connections');
  await $('#endpoint').fill('http://127.0.0.1:'+server.address().port+endpoint);
  await $('#apiModel').fill('offline-check');
  await click('#saveApi');
  await until(s=>s.api.ready);
  await $('#settings').waitFor({state:'hidden'});
}
async function run(){
  fs.mkdirSync(profile);fs.mkdirSync(project);
  fs.writeFileSync(path.join(profile,'history.json'),JSON.stringify({cwd:project,tasks:[]}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  await boot();await connect();
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(790,585));
  await $('#prompt').fill('Review this project');
  await click('#jobsOpen');
  assert.equal(await $('#jobText').inputValue(),'Review this project');
  await $('#jobTeam').check();
  assert(await $('#jobsDialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert(await $('#jobAdd').isDisabled());
  await $('#jobConsent').check();await click('#jobAdd');
  await until(s=>s.jobs.items.length===1);
  assert.equal(calls.length,0);
  await click('#jobToggle');
  await until(s=>s.activeCount===2&&pair.length===2);
  pair[0]();await delay(130);
  assert.equal(calls.length,2);
  pair[1]();
  const result=await until(s=>s.jobs.items[0].status==='completed');
  assert.equal(result.activeId,null);
  assert.equal(calls.length,3);
  assert.match(calls[2].text,/analysis-verified/);assert.match(calls[2].text,/review-verified/);
  assert.equal(result.jobs.items[0].refs.length,3);
  await click('.compare-job');
  await $('.job-comparison[open]').waitFor();
  assert.equal(await $('.compare-grid section').count(),3);
  assert.match(await $('.compare-grid').innerText(),/synthesis-verified/);
  await page.keyboard.press('Escape');
  await $('#jobList .job-link').nth(2).click();
  await until(s=>s.messages.some(m=>m.text==='synthesis-verified'));
  await page.keyboard.press('Control+j');
  await $('#jobText').fill('wait for cancellation');
  await click('#jobAdd');
  const second=await until(s=>s.jobs.items[1]?.status==='running'&&calls.length===4);
  const id=second.jobs.items[1].id;
  await click('.job-item[data-status="running"] .job-remove');
  const saved=await until(s=>s.jobs.items[1].status==='interrupted');
  if(saved.jobs.persistent){
    await app.close();app=null;
    await boot();
    assert.equal((await get()).jobs.armed,false);
    await connect();
    await click('#languageToggle');
    await click('#jobsOpen');
    assert.equal(await $('#jobHeading').innerText(),'Task queue');
    assert.equal(calls.length,4);
  }
  await click('.job-item:is([data-status="interrupted"],[data-status="paused"]) .job-link:has(+ .job-remove)');
  if(saved.jobs.persistent)await click('#jobToggle');
  await until(s=>s.jobs.items.some(item=>item.id===id&&item.status==='completed'));
  assert.equal(calls.length,5);
  assert(await $('#jobsDialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
  for(const call of calls)assert(call.tools.every(t=>['list_dir','read_file','grep_search'].includes(t)));
  await click('#jobDismiss');
  await click('#newTask');
  await until(s=>!s.activeId);
  const attach=async(name,text)=>{
    await $('#attachmentPicker').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(text)});
    await page.waitForFunction(name=>[...document.querySelectorAll('.material-view')].some(b=>b.textContent.includes(name)),name);
  };
  const source='snapshot-queued-for-one-turn';
  await attach('agenda.txt',source);
  await $('#prompt').fill('Summarize the meeting notes');
  await click('#jobsOpen');
  assert.equal(await $('#jobText').inputValue(),'');
  assert(!await $('#jobAttach').isChecked());
  await $('#jobAttach').check();
  assert(await $('#jobTeam').isDisabled());
  assert.equal(await $('#jobText').inputValue(),'Summarize the meeting notes');
  await click('#jobToggle'); // pause before transferring the text copy
  await until(s=>!s.jobs.armed);
  await click('#jobAdd');
  const packet=await until(s=>s.jobs.items.some(i=>i.fileNames?.includes('agenda.txt')));
  assert(!JSON.stringify(packet).includes(source));
  assert.equal(calls.length,5);
  const withFile=packet.jobs.items.find(i=>i.fileNames);
  assert.equal(withFile.status,'waiting');
  await page.waitForFunction(()=>document.querySelector('#jobAttach')?.checked===false);
  assert.equal(await $('.job-files').innerText(),'agenda.txt');
  assert(await $('#jobsDialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
  if(process.env.FS_LAYOUT_DIR)await page.screenshot({path:path.join(process.env.FS_LAYOUT_DIR,'jobs-added.png')});
  if(packet.jobs.persistent){
    await app.close();app=null;
    await boot();await connect();
    await click('#jobsOpen');
    await click('.reattach-job');
    assert(await $('#jobIssue').isVisible());
    assert.equal(calls.length,5);
    await click('#jobDismiss');
    await attach('agenda.txt',source);
    await click('#jobsOpen');await $('#jobAttach').check();
    await click('.reattach-job');
    await until(s=>s.jobs.items.some(i=>i.id===withFile.id&&i.status==='waiting'));
  }
  await click('#jobToggle');
  const finished=await until(s=>s.jobs.items.some(i=>i.id===withFile.id&&i.status==='completed'));
  assert.equal(calls.length,6);
  assert(calls[5].text.includes(source));
  assert(!JSON.stringify(finished).includes(source));
  await click('#jobDismiss');
  await click('#newTask');
  for(const n of [1,2]){
    await $('#prompt').fill('hold UI lane '+n);
    await click('#send');
    await until(s=>s.activeCount===n&&s.busy&&foreground.length===n);
    await click('#newTask');
    await until(s=>!s.activeId&&!s.busy);
  }
  await $('#prompt').fill('continue when I choose');
  assert(await $('#send').isDisabled());
  await $('#prompt').press('Enter');
  assert.equal(await $('#prompt').inputValue(),'continue when I choose');
  assert.equal(calls.length,8);
  assert(await $('#warning[data-capacity]').isVisible());
  foreground[0]();
  await until(s=>s.activeCount===1);
  await page.waitForFunction(()=>!document.querySelector('#send').disabled);
  assert(await $('#warning').isHidden());
  foreground[1]();
  await until(s=>s.activeCount===0);
  assert.equal(await $('#prompt').inputValue(),'continue when I choose');
  assert.equal(calls.length,8);
  await click('#send');
  await until(s=>s.activeId&&!s.busy&&s.messages.some(m=>m.text==='continued'));
  assert.equal(calls.length,9);
  assert.deepEqual(errors,[]);
  console.log('Queue passed: composing during concurrent turns, staged read-only pair, synthesis, cancellation, explicit resume, verified text attachment and '+(saved.jobs.persistent?'cold restart':'memory-only mode')+'.');
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{
  server.closeAllConnections();
  server.close();
  await app?.close().catch(()=>{});
  assert.equal(path.dirname(fs.realpathSync.native(dir)),parent);
  assert(path.basename(dir).startsWith('foreshadow-jobs-'));
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
});
