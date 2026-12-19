'use strict';
// Exercise the unpacked native macOS bundle using an isolated profile and fixtures.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {_electron}=require('playwright-core');
const {productName,version}=require('../package.json');
assert.equal(process.platform,'darwin','Run the packaged macOS checks on a Mac.');
const desktop=path.resolve(__dirname,'..');
const bundle=path.resolve(process.argv[2]||path.join(desktop,'dist',productName+'-darwin-'+process.arch,productName+'.app'));
const contents=path.join(bundle,'Contents'),resources=path.join(contents,'Resources');
const executablePath=path.join(contents,'MacOS',productName);
const plist=key=>execFileSync('/usr/bin/plutil',['-extract',key,'raw','-o','-',path.join(contents,'Info.plist')],{encoding:'utf8'}).trim();
assert.equal(plist('CFBundleIdentifier'),'dev.foreshadow.agent');
assert.equal(plist('CFBundleShortVersionString'),version);
assert.equal(plist('CFBundleExecutable'),productName);
const icns=plist('CFBundleIconFile').replace(/\.icns$/,'')+'.icns';
assert.equal(icns,'Foreshadow.icns');
assert.equal(fs.readFileSync(path.join(resources,icns)).subarray(0,4).toString(),'icns');
for(const rel of ['app.asar','dist/cli.js','agents/ocr/eng.traineddata.gz','agents/ocr/chi_sim.traineddata.gz','agents/cmaps/UniGB-UCS2-H.bcmap','agents/THIRD-PARTY-NOTICES.txt','agents/LICENSE.electron.txt']){
  assert(fs.statSync(path.join(resources,rel)).isFile(),rel);
}
execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',bundle],{stdio:'inherit'});
const expected=process.arch==='arm64'?'arm64':'x86_64';
const canvas=path.join(resources,'agents','node_modules','@napi-rs','canvas-darwin-'+process.arch,'skia.darwin-'+process.arch+'.node');
for(const binary of [executablePath,canvas]){
  const archs=execFileSync('/usr/bin/lipo',['-archs',binary],{encoding:'utf8'}).trim().split(/\s+/);
  assert.deepEqual(archs,[expected]);
}
const temp=fs.realpathSync.native(os.tmpdir());
const root=fs.mkdtempSync(path.join(temp,'foreshadow-mac-'));
const profile=path.join(root,'profile');
let app;
async function run(){
  const env={...process.env,FORESHADOW_CODEX_PATH:path.join(root,'absent'),FORESHADOW_AGY_PATH:path.join(root,'absent')};
  delete env.ELECTRON_RUN_AS_NODE;
  // Load the native addon using the bundled Node engine, independent of the checkout.
  execFileSync(executablePath,['-e',[
    'const {createCanvas}=require(process.argv[1]);',
    'if(createCanvas(5,5).toBuffer("image/png").length<50)throw Error("canvas PNG")'
  ].join(''),path.join(resources,'agents','node_modules','@napi-rs','canvas')],{
    cwd:root,env:{...env,ELECTRON_RUN_AS_NODE:'1'},stdio:'inherit',timeout:30000
  });
  app=await _electron.launch({executablePath,env,args:['--user-data-dir='+profile]});
  const page=await app.firstWindow();
  page.setDefaultTimeout(20000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const native=await app.evaluate(({app,Menu})=>({
    profile:app.getPath('userData'),packaged:app.isPackaged,version:app.getVersion(),
    menu:Boolean(Menu.getApplicationMenu()?.getMenuItemById('foreshadow-main'))
  }));
  assert.deepEqual(native,{profile,packaged:true,version,menu:true});
  const prompt=page.locator('#prompt');
  await prompt.waitFor();
  await page.waitForFunction(async()=>Boolean((await window.foreshadow.getState()).connection.error));
  await prompt.fill('Mac draft 草稿');
  await page.keyboard.press('Meta+k');
  await page.locator('#quickQuery').waitFor();
  await page.keyboard.press('Escape');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
  async function visibility(visible){
    for(let i=0;i<60;i++){
      const shown=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0]?.isVisible());
      if(shown===visible)return;
      await delay(60);
    }
    throw Error('Expected visible='+visible);
  }
  await visibility(false);
  await app.evaluate(({app})=>{app.emit('activate');});
  await visibility(true);
  assert.equal(await prompt.inputValue(),'Mac draft 草稿');
  await prompt.fill('');
  await page.locator('#connections').click();
  await page.locator('#demo').click();
  await page.waitForFunction(async()=>{
    const s=await window.foreshadow.getState();
    return !s.busy&&s.messages.filter(m=>m.role==='tool'&&m.name==='read_file'&&m.status==='done').length===2;
  });
  assert.deepEqual(errors,[]);
  console.log('macOS '+process.arch+' passed native package, icon, canvas, shortcuts, window restore and offline MCP checks.');
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{
  try{await app?.close();}
  finally{
    assert.equal(path.dirname(fs.realpathSync.native(root)),temp);
    assert(path.basename(root).startsWith('foreshadow-mac-'));
    fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
  }
});
