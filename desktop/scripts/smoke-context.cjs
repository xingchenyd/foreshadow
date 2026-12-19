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
  const answer=msg=>res.end(JSON.stringify({usage:{prompt_tokens:201,completion_tokens:16,prompt_tokens_details:{cached_tokens:120}},choices:[{message:{role:'assistant',...msg}}]}));
  return answer({content:calls.length===3?'先前段落。'.repeat(1500)+'待核对的交付批次是 HX-772。'+'后续段落。'.repeat(1400):'查阅完毕。'});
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
  await $('#prompt').fill('从本次会议纪要中找到星河小组约定的实际交付日期');
  await $('#anticipate').click();
  await $('#anticipationConfirm').click();
  await $('#prefetchOptions').click();
  await $('#cacheWeight').selectOption('0.1');
  await $('#applyPrefetch').click();
  await $('#attachmentPicker').setInputFiles([{name:'纪要.txt',mimeType:'text/plain',
    buffer:Buffer.from('本周例会分组记录，流程汇总及其它讨论事项。\n'.repeat(8200)+'\n星河小组约定的实际交付日期为十月二日。\n'+'随附记录。'.repeat(260))}]);
  await $('.retain-material').click();
  // Wait for actual local completion. No timer or provider call can fake a hit.
  await $('#anticipate[data-ready="1"]').waitFor();
  assert.equal(calls.length,0);
  await $('#anticipate').click();
  assert.equal(await $('#anticipate[data-ready]').count(),0);
  await $('#anticipate').click();
  await $('#anticipationConfirm').click();
  await $('#anticipate[data-ready="1"]').waitFor();
  assert.equal(calls.length,0);
  await $('#send').click();
  await $('.message.assistant').first().waitFor();
  await page.waitForFunction(()=>document.querySelector('#anticipationTrail')?.textContent.includes('本轮已结束'));
  assert.equal(calls.length,1);
  const staged=await page.evaluate(async()=> (await window.foreshadow.getState()).anticipation.prepared);
  assert.equal(staged?.[0]?.kind,'index');
  assert.equal(staged[0].early,true);
  assert.equal(await $('#anticipate[data-ready]').count(),0);
  assert(JSON.stringify(calls[0]).includes('十月二日'));
  assert.equal(await $('.retain-material[aria-pressed=true]').count(),1);
  await $('#anticipationTrail').click();
  await $('.ap-policy').waitFor();
  assert.match(await $('.ap-policy').innerText(),/10%/);
  await $('.ap-excerpts summary').click();
  await $('.ap-pieces pre').first().waitFor();
  assert((await $('.ap-pieces').textContent()).includes('十月二日'));
  if(process.env.EXCERPTS_CAPTURE)await page.screenshot({path:process.env.EXCERPTS_CAPTURE});
  assert.equal(calls.length,1);
  assert(!JSON.stringify(await page.evaluate(()=>window.foreshadow.getState())).includes('十月二日'));
  await $('.ap-excerpts summary').click();
  await $('.ap-pieces pre').first().waitFor({state:'detached'});
  if(process.env.FORECAST_CAPTURE)await page.screenshot({path:process.env.FORECAST_CAPTURE});
  await page.keyboard.press('Escape');
  await $('#prompt').fill('再核对星河小组约定的实际交付日期');
  await $('#send').click();
  await page.waitForFunction(()=>document.querySelectorAll('.message.assistant').length===2);
  assert.equal(calls.length,2);
  await page.waitForFunction(async()=>!(await window.foreshadow.getState()).busy);
  await $('#stats').click();
  await $('#turnUsage summary').click();
  await $('#meterTotals td').first().waitFor();
  assert.deepEqual(await $('#meterTotals td').allTextContents(),['402','240','32','434','2']);
  assert.equal(await $('#meterRows tr').count(),2);
  if(process.env.METER_CAPTURE)await page.screenshot({path:process.env.METER_CAPTURE});
  await page.keyboard.press('Escape');
  const thread=calls[1].messages;
  assert(!JSON.stringify(thread.slice(0,-1)).includes('十月二日'));
  assert(thread.at(-1).content.includes('十月二日'));
  await $('.retain-material').click();
  assert.equal(await $('.material-chip').count(),0);
  await $('#prompt').fill('只看过去的对话');
  await $('#send').click();
  await page.waitForFunction(()=>document.querySelectorAll('.message.assistant').length===3);
  assert(!JSON.stringify(calls[2]).includes('十月二日'));
  assert(!fs.readFileSync(path.join(profile,'history.json'),'utf8').includes('十月二日'));
  // Fork one answer, review its visible text and start a separate
  // thread. Verify nothing is sent at creation, including the attachment.
  await page.waitForFunction(async()=>!(await window.foreshadow.getState()).busy);
  await $('#switchModel').click();
  await $('.fork-search input').fill('HX-772');
  await $('.fork-search input').press('Enter');
  await $('.fork-search button').last().waitFor();
  assert.match(await $('#forkReference').inputValue(),/HX-772/);
  assert.equal(calls.length,3);
  await $('.fork-search button').last().click();
  assert.doesNotMatch(await $('#forkReference').inputValue(),/HX-772/);
  await page.keyboard.press('Escape');
  await $('.fork-answer').first().click();
  await $('.fork-dialog[open]').waitFor();
  assert.equal(await $('.fork-permission input').isChecked(),false);
  assert.equal(await $('.fork-search').isVisible(),false);
  assert(!(await $('#forkReference').inputValue()).includes('再核对'));
  await $('#forkReference').fill('approved context');
  await $('.fork-dialog .primary').click();
  await $('.fork-source').waitFor();
  assert.equal(calls.length,3);
  assert.equal(await $('.material-chip').count(),0);
  await $('#prompt').fill('a different task');
  await $('#send').click();
  await $('.message.assistant').waitFor();
  assert.equal(calls.length,4);
  assert.match(JSON.stringify(calls[3]),/approved context/);
  assert.doesNotMatch(JSON.stringify(calls[3]),/十月二日|再核对/);
  await $('.fork-source summary').click();
  await $('.fork-parent').click();
  await page.waitForFunction(()=>document.querySelectorAll('.message.assistant').length===3);
  assert.deepEqual(errors,[]);
  console.log('Context UI passed: 4 turns, early index, visible fork, bounded selection, rate, opt-in pin and release, no stored excerpt.');
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(()=>{});
  server.close();
  if(path.dirname(root)===os.tmpdir() && path.basename(root).startsWith('foreshadow-delivery-')){
    fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
  }
});
