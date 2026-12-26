'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const manifest = require('./package.json');

const appFiles = [
  'context-policy.cjs', 'held-document.cjs', 'utility.cjs', 'execution.cjs', 'turn-budget.cjs', 'isolated.cjs', 'terminal.cjs', 'terminal-job.cjs', 'long-task.cjs', 'delivery.cjs', 'verification.cjs', 'source-pack.cjs', 'usage.cjs', 'source-windows.cjs',
  'preparation.cjs', 'history.cjs', 'task-list.cjs', 'branches.cjs', 'anticipation.cjs', 'path-forecast.cjs',
  'evidence.cjs', 'table-grid.cjs', 'table-focus.cjs', 'table-tool.cjs', 'recall.cjs', 'jobs.cjs', 'followups.cjs', 'browser.cjs',
  'focus.cjs', 'api.cjs', 'api-stream.cjs', 'api-files.cjs', 'deliverables.cjs', 'web-preview.cjs',
  'providers.cjs', 'context.cjs', 'codex.cjs', 'agy.cjs', 'demo.cjs',
  'main.cjs', 'stream.cjs', 'preload.cjs', 'prefetch.cjs', 'review.cjs',
  'workspace.cjs', 'project.cjs', 'storage.cjs', 'workbench.cjs', 'collection.cjs',
  'linked-passages.cjs', 'ui'
];
const workerFiles = [
  'prepare-worker.cjs', 'context-policy.cjs', 'linked-passages.cjs', 'evidence.cjs', 'table-grid.cjs', 'table-focus.cjs', 'materials.cjs', 'workbook-values.cjs',
  'exports.cjs', 'exports', 'THIRD-PARTY-NOTICES.txt'
];
module.exports={appFiles,workerFiles};

async function makeIcons(stage,source,mac) {
  const { Resvg } = require('@resvg/resvg-js');
  const svg = fs.readFileSync(path.join(source,'ui','logo.svg'));
  const raster = value => new Resvg(svg,{fitTo:{mode:'width',value}}).render().asPng();
  fs.writeFileSync(path.join(source,'ui','logo.png'),raster(512));
  if(!mac){
    const {default: makeIco} = await import('png-to-ico');
    const icon = path.join(stage,'Foreshadow-'+manifest.version+'.ico');
    fs.writeFileSync(icon,await makeIco([16,24,32,48,64,128,256].map(raster)));
    return icon;
  }
  const set=path.join(stage,'agent.iconset');
  fs.mkdirSync(set);
  for(const size of [16,32,128,256,512]){
    const base=path.join(set,'icon_'+size+'x'+size);
    fs.writeFileSync(base+'.png',raster(size));
    fs.writeFileSync(base+'@2x.png',raster(size*2));
  }
  const icon=path.join(stage,'agent.icns');
  execFileSync('/usr/bin/iconutil',['--convert','icns','--output',icon,set]);
  return icon;
}

async function build() {
  const platform=process.argv[2]||process.platform;
  const mac=platform==='darwin';
  const arch=process.arch;
  if(platform!==process.platform || !(mac?['arm64','x64'].includes(arch):platform==='win32'&&arch==='x64')){
    throw new Error('Use a native Windows x64 or macOS arm64/x64 host with matching Node.js and desktop dependencies.');
  }
  const {packager} = await import('@electron/packager');
  const runtime = path.resolve(__dirname,'..','dist');
  if (!fs.existsSync(path.join(runtime,'cli.js'))) throw new Error('Run npm run build in the repository root first.');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(),'fs-agent-pkg-'));
  try {
    const source = path.join(stage,'app');
    const dist = path.join(stage,'dist');
    fs.mkdirSync(source);
    for (const file of appFiles) {
      fs.cpSync(path.join(__dirname,file),path.join(source,file),{recursive:true});
    }
    const lexer='node_modules/marked/lib/marked.umd.js';
    fs.mkdirSync(path.dirname(path.join(source,lexer)),{recursive:true});
    fs.copyFileSync(path.join(__dirname,lexer),path.join(source,lexer));
    const parser='node_modules/eventsource-parser';
    for(const file of ['dist','package.json','LICENSE']){
      fs.cpSync(path.join(__dirname,parser,file),path.join(source,parser,file),{recursive:true});
    }
    fs.cpSync(runtime,dist,{recursive:true,filter:file => fs.statSync(file).isDirectory() || file.endsWith('.js')});
    // PDF and Office parsing runs in a worker outside the Electron archive.
    const agents=path.join(stage,'agents');
    fs.mkdirSync(agents);
    const packages=Object.entries(require('./package-lock.json').packages)
      .filter(([file,pkg])=>file.startsWith('node_modules/')&&!pkg.dev&&!pkg.devOptional&&!pkg.optional).map(([file])=>file);
    const ocr=path.join(agents,'ocr');
    fs.cpSync(path.join(__dirname,'ocr'),ocr,{recursive:true});
    for(const resource of ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
      '@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz','@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz']){
      fs.copyFileSync(path.join(__dirname,'node_modules',resource),path.join(ocr,path.basename(resource)));
    }
    packages.push('node_modules/@napi-rs/canvas-'+(mac?'darwin-'+arch:'win32-x64-msvc'));
    fs.cpSync(path.join(__dirname,'node_modules','pdfjs-dist','cmaps'),path.join(agents,'cmaps'),{recursive:true});
    for (const file of [...workerFiles,...packages.filter(p=>!p.includes('tesseract'))]) {
      fs.cpSync(path.join(__dirname,file),path.join(agents,file),{recursive:true});
    }
    const {scripts,devDependencies,...production} = manifest;
    fs.writeFileSync(path.join(source,'package.json'),JSON.stringify(production));
    const icon=await makeIcons(stage,source,mac);
    // No developer account or provisioning profile is used in this public preview.
    const entitlements=path.join(stage,'preview.plist');
    if(mac)fs.writeFileSync(entitlements,'<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict/></plist>');
    const folders = await packager({
      dir:source, name:manifest.productName, electronVersion:devDependencies.electron,
      out:path.resolve(__dirname,'dist'), platform,arch,icon,
      asar:true,overwrite:true,prune:false,appVersion:manifest.version,
      extraResource:[dist,agents,path.join(__dirname,'..','LICENSE'),...(mac?[]:[icon])],
      ...(mac ? {
        appBundleId:'dev.foreshadow.agent', appCategoryType:'public.app-category.productivity',
        extendInfo:{CFBundleIconFile:'Foreshadow.icns'},
        // The Mac archive only contains the .app. Keep notices shipped beside
        // Electron's original bundle inside our signed Resources as well.
        afterExtract:[async({buildPath})=>{
          fs.copyFileSync(path.join(__dirname,'node_modules','electron','LICENSE'),path.join(agents,'LICENSE.electron.txt'));
          const chromium=path.join(buildPath,'LICENSES.chromium.html');
          if(fs.existsSync(chromium))fs.copyFileSync(chromium,path.join(agents,'LICENSES.chromium.html'));
        }],
        darwinDarkModeSupport:true,
        osxSign:{
          identity:'-',identityValidation:false,continueOnError:false,
          preAutoEntitlements:false,preEmbedProvisioningProfile:false,
          optionsForFile:()=>({timestamp:'none',hardenedRuntime:false,entitlements})
        }
      } : {win32metadata:{CompanyName:manifest.author,ProductName:manifest.productName}})
    });
    if(mac){
      const app=path.join(folders[0],manifest.productName+'.app');
      const installedIcon=path.join(app,'Contents','Resources','Foreshadow.icns');
      if(!fs.readFileSync(installedIcon).equals(fs.readFileSync(icon)))throw new Error('Packaged app icon mismatch.');
      execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',app],{stdio:'inherit'});
    }
    console.log(platform,arch,folders.join(', '));
  } finally {
    if (path.dirname(stage) === os.tmpdir() && path.basename(stage).startsWith('fs-agent-pkg-')) {
      fs.rmSync(stage,{recursive:true,force:true});
    }
  }
}
if(require.main===module)build().catch(error => { console.error(error); process.exitCode = 1; });
