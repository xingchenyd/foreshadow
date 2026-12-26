'use strict';
// Build one offline, bilingual comparison page from the published site assets.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../../site');
const read=f=>fs.readFileSync(path.join(dir,f),'utf8');
function render(){
  const page=read('index.html');
  const start=key=>page.indexOf('<section id="'+key+'"');
  assert(start('architectures')>0&&start('execution-v2')>start('architectures')&&start('demo')>start('execution-v2'));
  const earlier=page.slice(start('architectures'),start('execution-v2')).replace(/href="#(trials|adaptive)"/g,'href="https://xingchenyd.github.io/foreshadow/#$1"');
  const results=page.slice(start('execution-v2'),start('demo')).replace('系列 ↑','系列 ↓').replace('results ↑','results ↓');
  const font=fs.readFileSync(path.join(dir,'fonts/foreshadow-sc.woff2')).toString('base64');
  const css=['styles','optics','trials','execution'].map(f=>read(f+'.css')).join('\n')
    .replace(/url\("\.\/fonts\/foreshadow-sc.woff2[^"]*"\)/,'url("data:font/woff2;base64,'+font+'")');
  const script=['r2-data','r2-view','execution-data','execution'].map(f=>read(f+'.js')).join('\n;\n');
  const copyright=read('fonts/OFL.txt');
  return '<!doctype html><html lang="zh-CN" data-theme="dark"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Foreshadow Agent 2.0.1 · 实测对照</title>'+
    '<style>'+css+'\n.offline-nav{display:flex;align-items:center;gap:18px;padding:20px 0}.offline-nav strong{margin-right:auto}.offline-nav button{font:14px var(--body)}.chapter{padding-block:clamp(42px,4vw,72px)}.v2-surface{margin-top:24px}'+
    '@media(max-width:450px){.offline-nav{gap:10px;font-size:14px}}'+
    '</style></head><body><div class="wrap offline-nav"><strong>Foreshadow · 2.0.1</strong>'+
    '<button id="language">中文 / EN</button><button id="theme"><span class="zh">换色</span><span class="en">Theme</span></button></div>'+
    '<main>'+results+earlier+'</main><script>'+script+
    '\nconst root=document.documentElement;document.querySelector("#language").onclick=()=>{root.lang=root.lang==="en"?"zh-CN":"en"};'+
    'document.querySelector("#theme").onclick=()=>{root.dataset.theme=root.dataset.theme==="dark"?"light":"dark"};</script>'+
    '<script type="text/plain" id="noto-license">'+copyright+'</script></body></html>';
}
if(require.main===module)fs.writeFileSync(process.argv[2],render());
module.exports={render};
