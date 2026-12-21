'use strict';

// Verify a freshly built or re-extracted bundle on its native OS. Reopen
// app.asar through Electron itself, using the Node runtime in the app.
// No GUI, account, workspace, Playwright profile or network is needed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const desktop=path.resolve(__dirname,'..');
const {productName,version}=require('../package.json');
const {appFiles,workerFiles}=require('../package.cjs');
const mac=process.platform==='darwin';
const folder=productName+'-'+process.platform+'-'+process.arch;
const input=process.argv[2]||path.join(desktop,'dist',folder,mac?productName+'.app':'');
const bundle=path.resolve(input);
const resources=path.join(bundle,...(mac?['Contents','Resources']:['resources']));
const exe=path.join(bundle,...(mac?['Contents','MacOS',productName]:[productName+'.exe']));

function compare(source,copy){
  const stat=fs.lstatSync(source);
  assert(!stat.isSymbolicLink(),source);
  if(stat.isDirectory()){
    for(const filename of fs.readdirSync(source))compare(path.join(source,filename),path.join(copy,filename));
  }else{
    assert(stat.isFile()&&fs.readFileSync(source).equals(fs.readFileSync(copy)),copy);
  }
}
function verify(){
  const asar=path.join(resources,'app.asar');
  const agents=path.join(resources,'agents');
  const {scripts,devDependencies,private:isPrivate,...manifest}=require('../package.json');
  assert.equal(process.versions.electron,devDependencies.electron);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(asar,'package.json'),'utf8')),manifest);
  for(const name of appFiles)compare(path.join(desktop,name),path.join(asar,name));
  for(const name of workerFiles)compare(path.join(desktop,name),path.join(agents,name));
  const dist=path.join(desktop,'..','dist');
  const js=dir=>fs.readdirSync(dir,{recursive:true}).filter(f=>f.endsWith('.js')).sort();
  const runtime=js(dist);
  assert(runtime.includes('cli.js')&&runtime.includes(path.join('mcp','direct.js')));
  assert.deepEqual(js(path.join(resources,'dist')),runtime);
  for(const rel of runtime)compare(path.join(dist,rel),path.join(resources,'dist',rel));
  for(const rel of ['marked/lib/marked.umd.js','eventsource-parser/package.json','eventsource-parser/dist/index.js']){
    compare(path.join(desktop,'node_modules',rel),path.join(asar,'node_modules',rel));
  }
  for(const rel of ['ocr/chi_sim.traineddata.gz','ocr/eng.traineddata.gz','cmaps/UniGB-UCS2-H.bcmap']){
    assert(fs.statSync(path.join(agents,rel)).size>0,rel);
  }
  const icon=path.join(resources,mac?'Foreshadow.icns':'Foreshadow-'+version+'.ico');
  assert(fs.statSync(icon).size>0);
  // Load both trees without relying on the checkout for application modules.
  require(path.join(asar,'api-stream.cjs'));
  require(path.join(asar,'anticipation.cjs'));
  require(path.join(agents,'context-policy.cjs'));
  const canvas=require(path.join(agents,'node_modules','@napi-rs','canvas'));
  assert(canvas.createCanvas(5,5).toBuffer('image/png').length>50);
}
if(process.versions.electron){
  verify();
}else{
  assert(mac||process.platform==='win32','Run on Windows or macOS');
  const env={...process.env,ELECTRON_RUN_AS_NODE:'1'};
  delete env.NODE_PATH;
  execFileSync(exe,[__filename,bundle],{env,cwd:bundle,stdio:'inherit',timeout:30000,windowsHide:true});
  console.log(productName,version,process.platform,process.arch,'package matches the checkout');
}
