'use strict';
// No model unless --live provider is passed. Use only the packaged synthetic demo.
const { _electron }=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
async function smoke(argv){
  const arg=argv.indexOf('--live'),provider=arg<0?null:argv[arg+1];
  if(arg>=0)assert(['codex','agy'].includes(provider));
  const desktop=path.resolve(__dirname,'..'),binary=argv[0]&&!argv[0].startsWith('--')?path.resolve(argv[0]):null;
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'foreshadow-iso-smoke-')));
  const profile=path.join(dir,'profile'),dest=path.join(dir,'summary.json');
  const env={...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  if(!provider)env.FORESHADOW_CODEX_PATH=path.join(dir,'absent');
  const app=await _electron.launch({executablePath:binary||require('electron'),
    args:[...(binary?[]:[desktop]),'--user-data-dir='+profile],env,timeout:45000});
  let page;
  try{
    page=await app.firstWindow();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
    await app.evaluate(({dialog},{live,dest})=>{
      dialog.showMessageBox=async(_win,options)=>{
        const sample=options.detail.includes('data/orders.csv')&&options.detail.includes('summary.json');
        return {response:live&&sample?1:0};
      };
      dialog.showSaveDialog=async()=>({filePath:dest,canceled:false});
    },{live:!!provider,dest});
    const click=selector=>page.locator(selector).first().click();
    const state=()=>page.evaluate(()=>window.foreshadow.isolated({action:'list'}));
    await click('#executionOpen');
    await click('#isolatedOpen');
    await click('#isolatedNew');
    await click('#isolatedDemo');
    assert.match(await page.inputValue('#isolatedGoal'),/summary.json/);
    assert.match(await page.inputValue('#isolatedFiles [data-content]'),/books,120/);
    const src=await page.inputValue('#isolatedGoal');
    assert(!src.includes('Initial read-only snapshot'));
    const sample=await page.inputValue('#isolatedFiles [data-content]');
    const attach=()=>click('#isolatedPreview');
    await attach();
    const expanded=await page.inputValue('#isolatedGoal');
    assert.equal(expanded,require('../ui/input-preview.js')(src,{'data/orders.csv':sample}));
    assert(expanded.includes('books,120'));
    await click('#isolatedUndoPreview');
    assert.equal(await page.inputValue('#isolatedGoal'),src);
    await attach();
    assert.equal(await page.inputValue('#isolatedGoal'),expanded);
    await page.fill('#isolatedGoal','Check carefully. '+expanded);
    await page.fill('#isolatedFiles [data-content]',sample+'\n');
    assert.equal(await page.inputValue('#isolatedGoal'),'Check carefully. '+src);
    await page.fill('#isolatedFiles [data-content]',sample);
    await page.fill('#isolatedGoal',src);
    await attach();
    assert.equal(await page.inputValue('#isolatedGoal'),expanded);
    if(provider)await page.selectOption('#isolatedProvider',provider);
    assert.deepEqual((await state()).items,[]);
    const evidence=process.env.FORESHADOW_SMOKE_OUTPUT;
    if(evidence)await page.screenshot({path:path.join(evidence,'task-'+(provider||'preview')+'.png')});
    await click('#isolatedStart');
    await pause(650);
    if(!provider){
      assert.deepEqual(await state(),{busy:false,items:[]});
      console.log('Declined native confirmation leaves no task.');return;
    }
    let s=await state();
    const until=Date.now()+640000;
    while(s.busy&&Date.now()<until){await pause(1600);s=await state();}
    assert.equal(s.items.length,1);assert.equal(s.items[0].provider,provider);
    const rec=s.items[0];
    console.log('end',JSON.stringify(rec));
    assert.equal(rec.phase,'done');
    await click('#isolatedRefresh');
    const out=page.locator('[data-export-name]').first();
    await out.fill('summary.json');await click('[data-action="export"]');
    for(let n=0;n<100&&!fs.existsSync(dest);n++)await pause(300);
    const summary=JSON.parse(fs.readFileSync(dest,'utf8'));
    const nums=JSON.stringify(summary);
    assert(nums.includes('200')&&nums.includes('35')&&nums.includes('235'),nums);
    const ledger=JSON.parse(fs.readFileSync(path.join(profile,'isolated',rec.id,'job.json'),'utf8'));
    const r=ledger.sessions.at(-1);
    console.log('export verified',JSON.stringify(summary),'sends',r.sends,'tokens',r.tokens);
    if(evidence)await page.screenshot({path:path.join(evidence,'finished-'+provider+'.png')});
    await click('[data-action="dispose"]');
    for(let n=0;n<80&&(await state()).items.length;n++)await pause(250);
    assert.equal((await state()).items.length,0);
    assert.deepEqual(errors,[]);
  }catch(err){
    if(page)console.error('UI status',await page.locator('#isolatedError').textContent({timeout:1000}).catch(()=>'missing'));
    throw err;
  }finally{
    await app.close();
    const base=fs.realpathSync.native(os.tmpdir());
    if(path.dirname(dir)===base&&path.basename(dir).startsWith('foreshadow-iso-smoke-')&&
      !fs.readdirSync(path.join(profile,'isolated')).length)fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
    else console.log('Retained interrupted QA directory',dir);
  }
}
smoke(process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1;});
