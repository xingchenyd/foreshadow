'use strict';
// Private throwaway history for renderer and navigation regression testing.
// No account or remote model. A web citation must not start a network request.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {_electron}=require('playwright-core');
const desktop=path.resolve(__dirname,'..');
const temp=fs.realpathSync.native(os.tmpdir());
const root=fs.mkdtempSync(path.join(temp,'fs-reply-test-'));
const cwd=path.join(root,'项目材料');
const profile=path.join(root,'profile');
fs.mkdirSync(cwd);fs.mkdirSync(profile);
const source='范围与口径\n二月确认 12 份\n三月确认 15 份\n已完成';
fs.writeFileSync(path.join(cwd,'月报.md'),source);
const text=['## 复核进度','',
  '共收到 **27 份**。请查看[原始记录](月报.md#L2-L3)和[参考说明](https://example.org/reference)。','',
  '| 月份 | 数量 |','|---|---:|','| 二月 | 12 |','| 三月 | 15 |','',
  '1. 确认统计口径','2. 合并两个月的数据','',
  '- [x] 数据已核对','- [ ] 补充来源','',
  '> 本地验收用例，未对外发送。','',
  '\x60\x60\x60txt','12 + 15 = 27','\x60\x60\x60','',
  '![image](https://example.org/pixel.png) <b>text only</b>'].join('\n');
const meta={id:'render-local',title:'汇总前两个月的数据',mode:'read-only',cwd,provider:'codex',model:'',prefetch:'adaptive',
  updatedAt:Date.now(),status:'completed',messages:[{role:'user',text:'帮我核对两个月的记录，并标出来源。'},{role:'assistant',text}]};
const long={...meta,id:'long-reply',title:'年报整理记录',updatedAt:meta.updatedAt-1,
  messages:[{role:'user',text:'按月核对年报材料，逐项记录依据。'},
    ...['a','b','c'].map(id=>({role:'tool',name:'read_file',status:'done',id,detail:id+'.txt',source:'direct_execution'})),
    {role:'assistant',text:Array.from({length:48},(_,i)=>'### Section '+i+'\n\nThe **reported** values for this part are based on last year’s filing.').join('\n\n')}]};
fs.writeFileSync(path.join(profile,'history.json'),JSON.stringify({cwd,tasks:[meta,long]}));
let app;
async function main(){
  const env={...process.env,FORESHADOW_CODEX_PATH:path.join(root,'absent')};
  delete env.ELECTRON_RUN_AS_NODE;
  const packaged=!!process.argv[2];
  app=await _electron.launch({executablePath:packaged?path.resolve(process.argv[2]):require('electron'),
    args:[...(packaged?[]:[desktop]),'--user-data-dir='+profile],env});
  const page=await app.firstWindow();
  const $=s=>page.locator(s);
  page.setDefaultTimeout(10000);
  const faults=[],network=[];
  page.on('request',req=>{if(/^https?:/.test(req.url()))network.push(req.url());});
  page.on('pageerror',e=>faults.push(e.message));
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,200));});
  const shot=async name=>{
    if(process.env.FS_LAYOUT_DIR)await page.screenshot({path:path.join(process.env.FS_LAYOUT_DIR,name+'.png')});
  };
  await $('#prompt').waitFor();
  await page.waitForFunction(()=>document.querySelector('.group-rows button'));
  await shot('start');
  await page.evaluate(()=>window.foreshadow.openTask('render-local'));
  await $('.chat-table').waitFor();
  assert.equal(await $('.chat-table tbody .cell-right').count(),2);
  assert.equal(await $('.assistant .code pre').textContent(),'12 + 15 = 27');
  assert.equal(await $('.assistant ol li').count(),2);
  assert.equal(await $('.assistant .md-task.checked').count(),1);
  assert.equal(await $('.assistant blockquote').count(),1);
  assert.equal(await $('.answer-body :is(img,b,a,iframe,script)').count(),0);
  assert.match(await $('.answer-body').textContent(),/<b>text only<\/b>/);
  assert.equal(await $('.answer-link').count(),2);
  await shot('reply');
  await $('.answer-link').first().click();
  await $('#fileBody mark').waitFor();
  assert.equal(await $('#fileBody .source').textContent(),source);
  assert.equal(await $('#fileBody mark').textContent(),'二月确认 12 份\n三月确认 15 份\n');
  await shot('lines');
  // Below 1100px the inspector occupies the chat area. Follow the same
  // close and reopen path as a user on a small display.
  const narrow=await page.evaluate(()=>matchMedia('(max-width: 1099px)').matches);
  if(narrow)await $('#closeInspector').click();
  await $('.answer-link').last().click();
  assert.equal(await $('#browseUrl').inputValue(),'https://example.org/reference');
  await page.keyboard.press('Escape');
  await $('#themeToggle').click();
  await $('#languageToggle').click();
  await $('.chat-table').waitFor();
  if(narrow)await $('.answer-link').first().click();
  await $('#fileBody mark').waitFor();
  assert.equal(await $('#fileBody .source').getAttribute('data-range'),'#L2-L3');
  await shot('light');
  if(narrow)await $('#closeInspector').click();
  const open=id=>page.evaluate(id=>window.foreshadow.openTask(id),id);
  const end=()=>page.evaluate(()=>{const e=document.getElementById('stream');return e.scrollHeight-e.scrollTop-e.clientHeight<2;});
  await open('long-reply');
  const section=$('.answer-body h3').nth(21);
  await section.waitFor();
  await page.waitForFunction(()=>{const e=document.getElementById('stream');return e.scrollHeight-e.scrollTop-e.clientHeight<2;});
  await $('.read-group > summary').click();
  await section.evaluate(e=>e.scrollIntoView({block:'start'}));
  await $('#latest').waitFor();
  const position=()=>section.evaluate(e=>e.getBoundingClientRect().top-document.getElementById('stream').getBoundingClientRect().top);
  const at=await position();
  await open('render-local');
  await $('.chat-table').waitFor();
  await open('long-reply');
  await section.waitFor();
  const painted=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  await painted();
  assert(Math.abs((await position())-at)<3,'restore the paragraph being read on return');
  assert(await $('.read-group').evaluate(e=>e.open),'retain expanded reads');
  await $('#latest').click();
  assert(await end());
  await open('render-local');
  await $('.chat-table').waitFor();
  await open('long-reply');
  await section.waitFor();
  await painted();
  assert(await end(),'after jumping to the latest reply, keep following across switches');
  assert.deepEqual(faults,[]);
  assert.deepEqual(network,[]);
  console.log('Reply UI passed on offline history, local file range, inert markup, URL preview, task reading position, EN and ZH.');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  await app?.close().catch(()=>{});
  assert.equal(path.dirname(fs.realpathSync.native(root)),temp);
  assert(path.basename(root).startsWith('fs-reply-test-'));
  fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
});
