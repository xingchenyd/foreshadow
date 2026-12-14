
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {test}=require('node:test');
const {BrowserDesk,browserTool,safePage,allowedRequest,viewText,linkList,scriptsFor,launchArgs}=require('../browser.cjs');

function fixture(t,consent=true){
  // Match the canonical workspace path used by the desktop folder picker.
  const cwd=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'foreshadow-reader-unit-')));
  const owner={isDestroyed:()=>false};
  const project={cwd,ensureFree(){}};
  let here='https://example.org/docs';
  const navigate=url=>{here=url;};
  const win={isDestroyed:()=>false,isMinimized:()=>false,isVisible:()=>true,loadURL:navigate,destroy(){},webContents:{
    isDestroyed:()=>false,getURL:()=>here,getTitle:()=>'',isLoadingMainFrame:()=>false,
    executeJavaScriptInIsolatedWorld:async()=>({text:'Visible text',links:[{label:'Next',href:'https://example.org/next'}]})
  }};
  const dialog={showMessageBox:async()=>({response:consent?1:0})};
  const browser=new BrowserDesk({owner:()=>owner,workspace:()=>project,electron:{dialog}});
  browser.page={win,url:new URL(here),cwd};
  t.after(async()=>{await browser.close();fs.rmSync(cwd,{recursive:true,force:true});});
  return {browser,cwd,win,navigate,project};
}

test('Reader accepts HTTPS and explicit loopback development addresses only',()=>{
  assert.equal(safePage('https://example.org/docs').host,'example.org');
  assert.equal(safePage('http://127.0.0.1:5173/').port,'5173');
  for(const url of ['http://example.org','file:///tmp/index.html','http://127.0.0.1/','https://10.0.0.1/','https://box.local/','https://foo:bar@example.org/','https://example.org/login','https://example.org/checkout','https://example.org/?token=value','https://example.org/%E7%99%BB%E5%BD%95']){
    assert.throws(()=>safePage(url));
  }
  assert.throws(()=>safePage('https://other.org/docs','https://example.org'));
  assert.equal(browserTool.name,'browse_page');
});
test('Reader filters subframes, non-read web requests, cross-site destinations and private links',()=>{
  const root=new URL('https://example.org/docs');
  const check=(url,resourceType='mainFrame',method='GET')=>allowedRequest({url,resourceType,method},root);
  assert(check(root.href));
  assert(!check(root.href,'mainFrame','POST'));
  assert(!check(root.href,'subFrame'));
  assert(!check(root.href,'xhr','POST'));
  assert(!check('https://other.org/a','image'));
  assert(!check('http://127.0.0.1:9999/','xhr'));
  const links=linkList({links:[
    {href:'https://example.org/guides',label:'Guides'},{href:'https://example.org/guides',label:'Repeat'},
    {href:'https://example.org/a?data=1',label:'Param'},{href:'https://example.org/order',label:'Order'},
    {href:'https://other.org',label:'Other'}
  ]},root);
  assert.deepEqual(links,[{index:1,label:'Guides',url:'https://example.org/guides'}]);
});
test('Visible text has bounded chunks, literal find and explicit result offsets',()=>{
  const data={text:'a'.repeat(4000)+'汉字样例',cut:true};
  assert.equal(viewText(data,{action:'read'}).next,3500);
  assert.equal(viewText(data,{action:'read',offset:3500}).next,null);
  assert.equal(viewText(data,{action:'find',query:'汉字'}).match,4000);
  assert.equal(viewText(data,{action:'find',query:'a.*'}).found,false);
  assert.throws(()=>viewText(data,{action:'find',query:''}));
  assert.throws(()=>viewText(data,{action:'read',offset:5000}));
});
test('Browser access is opt-in and bound to one project, one visible page and one turn',async t=>{
  const {browser,cwd,win}=fixture(t);
  assert.equal(browser.bind(null,cwd),undefined);
  assert.throws(()=>browser.bind('unknown',cwd));
  const {ticket}=await browser.handle({action:'grant'});
  assert.throws(()=>browser.bind(ticket,'another-project'));
  const call=browser.bind(ticket,cwd);
  assert.throws(()=>browser.bind(ticket,cwd));
  assert.equal(JSON.parse(await call({action:'read'})).text,'Visible text');
  await assert.rejects(call({action:'follow',index:1}));
  assert.equal(JSON.parse(await call({action:'links'})).links[0].label,'Next');
  assert.equal(JSON.parse(await call({action:'follow',index:1})).source,'https://example.org/next');
  win.isMinimized=()=>true;
  await assert.rejects(call({action:'read'}));
  win.isMinimized=()=>false;
  call.dispose();
  await assert.rejects(call({action:'read'}));
  assert.equal(browser.status().page.shared,false);
});
test('No reads are allowed after refusal, revocation or unconfirmed page changes',async t=>{
  const no=fixture(t,false);
  await assert.rejects(no.browser.handle({action:'grant'}));
  const {browser,cwd,navigate}=fixture(t);
  const ticket=await browser.handle({action:'grant'});
  const call=browser.bind(ticket.ticket,cwd);
  await browser.handle({action:'revoke'});
  await assert.rejects(call({action:'read'}));
  const next=browser.bind((await browser.grant(false)).ticket,cwd);
  navigate('https://example.org/another');
  await assert.rejects(next({action:'read'}));
});
test('Dev service discovery handles root and conventional client/server folders without launching arbitrary command strings',async t=>{
  const {cwd,browser}=fixture(t,false);
  fs.mkdirSync(path.join(cwd,'backend'));
  fs.writeFileSync(path.join(cwd,'package.json'),JSON.stringify({scripts:{dev:'vite',build:'node build.js','dev && x':'foo',start:'x\ny'}}));
  fs.writeFileSync(path.join(cwd,'backend/package.json'),JSON.stringify({scripts:{start:'node server.js'}}));
  assert.deepEqual(await scriptsFor(cwd),[{folder:'',name:'dev',cmd:'vite'},{folder:'backend',name:'start',cmd:'node server.js'}]);
  assert.deepEqual(launchArgs('vite',5173),['--host','127.0.0.1','--port','5173','--strictPort']);
  assert.throws(()=>launchArgs('next dev',25));
  assert.throws(()=>launchArgs('vite --host 0.0.0.0',5000));
  await assert.rejects(browser.handle({action:'start',folder:'..',name:'dev',port:5100}));
  await assert.rejects(browser.handle({action:'start',folder:'',name:'dev',port:5100}));
  assert.deepEqual(browser.status().servers,[]);
});
