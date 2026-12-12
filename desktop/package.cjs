'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Resvg } = require('@resvg/resvg-js');
const manifest = require('./package.json');

async function build() {
  const {packager} = await import('@electron/packager');
  const {default: makeIco} = await import('png-to-ico');
  const runtime = path.resolve(__dirname,'..','dist');
  if (!fs.existsSync(path.join(runtime,'cli.js'))) throw new Error('Run npm run build in the repository root first.');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(),'fs-agent-pkg-'));
  try {
    const source = path.join(stage,'app');
    const dist = path.join(stage,'dist');
    fs.mkdirSync(source);
    for (const file of ['api.cjs','providers.cjs','context.cjs','codex.cjs','demo.cjs','main.cjs','preload.cjs','prefetch.cjs',
      'review.cjs','workspace.cjs','project.cjs','storage.cjs','workbench.cjs','ui']) {
      fs.cpSync(path.join(__dirname,file),path.join(source,file),{recursive:true});
    }
    fs.cpSync(runtime,dist,{recursive:true,filter:file => fs.statSync(file).isDirectory() || file.endsWith('.js')});
    const {scripts,devDependencies,...production} = manifest;
    fs.writeFileSync(path.join(source,'package.json'),JSON.stringify(production));
    const icon = path.join(stage,'agent.ico');
    const svg = fs.readFileSync(path.join(source,'ui','logo.svg'));
    const frames = [16,24,32,48,64,128,256].map(value =>
      new Resvg(svg,{fitTo:{mode:'width',value}}).render().asPng());
    fs.writeFileSync(icon,await makeIco(frames));
    const folders = await packager({
      dir:source, name:manifest.productName, electronVersion:devDependencies.electron,
      out:path.resolve(__dirname,'dist'), platform:'win32',arch:'x64',icon,
      asar:true,overwrite:true,prune:false,appVersion:manifest.version,
      extraResource:[dist,path.join(__dirname,'..','LICENSE')],
      win32metadata:{CompanyName:manifest.author,ProductName:manifest.productName}
    });
    console.log('Windows x64:', folders.join(', '));
  } finally {
    if (path.dirname(stage) === os.tmpdir() && path.basename(stage).startsWith('fs-agent-pkg-')) {
      fs.rmSync(stage,{recursive:true,force:true});
    }
  }
}
build().catch(error => { console.error(error); process.exitCode = 1; });
