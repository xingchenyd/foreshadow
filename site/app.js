'use strict';
const $ = selector => document.querySelector(selector);
const html = document.documentElement;
const legacy = ['#bento','#simulator','#visualizations','#algebra','#repo-timings','#tokens'];
if (legacy.includes(location.hash)) location.replace('#trials');

let english = false;
let stage = 0;
let copied;
const captions = [
  ['找到依赖文件 price.ts','Found a dependency, price.ts'],
  ['正在本地预读 price.ts','Reading price.ts locally'],
  ['请求 price.ts，缓存命中','price.ts requested · cache hit']
];
function selectStep(n) {
  stage = n;
  $('#snippet').dataset.stage = n;
  document.querySelectorAll('[data-step]').forEach(button =>
    button.setAttribute('aria-pressed', String(Number(button.dataset.step) === n)));
  $('#stageLabel').textContent = captions[n][Number(english)];
  $('#next .zh').textContent = n === 2 ? '重新演示' : '下一步';
  $('#next .en').textContent = n === 2 ? 'Replay' : 'Next';
}
function resetCopy() {
  clearTimeout(copied);
  $('#copyLabel').textContent = english ? 'Copy' : '复制';
}
function language(en) {
  english = en;
  html.lang = en ? 'en' : 'zh-CN';
  document.title = en ? 'Foreshadow · An agent harness that reads ahead' : 'Foreshadow · 预测式上下文与本地 Agent 底座';
  $('#themeToggleBtn').ariaLabel = en ? 'Toggle theme' : '切换配色';
  $('#navToggle').ariaLabel = en ? 'Menu' : '菜单';
  document.querySelectorAll('a.lab').forEach(link => {
    const url = new URL(link.href);
    if (en) url.searchParams.set('lang','en');
    else url.searchParams.delete('lang');
    link.href = url.href;
  });
  const still=name=>'./screenshots/'+name+(en?'-en':'')+'-012.png';
  const player=$('#recording');
  player.poster=still('workspace');
  $('#ctxShot').href=$('#ctxShot img').src=still('forecast4');
  for(const track of player.textTracks)track.mode=track.language===(en?'en':'zh-CN')?'showing':'disabled';
  renderCapture();
  window.renderTrials?.();
  selectStep(stage);
  resetCopy();
}
function save(key, value) {
  try { localStorage.setItem('foreshadow.'+key,value); } catch { /* Storage is optional. */ }
}
function load(key) {
  try { return localStorage.getItem('foreshadow.'+key); } catch { return null; }
}
$('#langToggleBtn').onclick = () => { language(!english); save('lang',html.lang); };
$('#themeToggleBtn').onclick = () => {
  html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark';
  save('theme',html.dataset.theme);
};
if (load('theme') === 'light') html.dataset.theme = 'light';
const lang = new URLSearchParams(location.search).get('lang') || load('lang');
language(lang === 'en');
function menu(open) {
  $('#nav').classList.toggle('open',open);
  $('#navToggle').setAttribute('aria-expanded',String(open));
}
$('#navToggle').onclick = () => menu(!$('#nav').classList.contains('open'));
document.addEventListener('click',event => { if (!event.target.closest('#navToggle')) menu(false); });
document.addEventListener('keydown',event => { if (event.key === 'Escape') menu(false); });
document.querySelectorAll('[data-step]').forEach(b => { b.onclick = () => selectStep(Number(b.dataset.step)); });
$('#next').onclick = () => selectStep((stage+1)%3);
function switchPanel(trigger, target, show) {
  const buttons = [...document.querySelectorAll(trigger)];
  const panels = [...document.querySelectorAll(target)];
  buttons.forEach((button,index) => {
    button.onclick = () => {
      buttons.forEach(b => b.setAttribute('aria-pressed',String(b === button)));
      panels.forEach((panel,i) => { panel.hidden = i !== index; });
      if (show) show(panels[index], button);
    };
  });
}
function renderCapture() {
  const button = $('[data-screen][aria-pressed="true"]');
  const panel=$('[data-image]:not([hidden])').dataset;
  const image=english&&panel.english||panel.image;
  $('#summary').textContent = button.querySelector('.desc .'+(english?'en':'zh')).textContent;
  for (const img of document.querySelectorAll('#preview img, #zoom img')) {
    img.src = './screenshots/'+image+'.png';
    img.alt = 'Foreshadow Agent · '+button.querySelector('strong').innerText;
  }
}
switchPanel('[data-screen]', '[data-image]', renderCapture);
renderCapture();
$('#preview').onclick = () => $('#zoom').showModal();
$('#zoom').onclick = () => $('#zoom').close();

const args = ['/absolute/path/to/foreshadow/dist/cli.js','direct','--workspace','/absolute/path/to/project'];
const direct = 'node '+args.join(' ');
const configs = {
  build:['git clone --branch agent-v0.12.2 https://github.com/xingchenyd/foreshadow.git','cd foreshadow','npm ci','npm run build'].join('\n'),
  direct,
  adaptive:direct+' --prefetch adaptive --task-type auto --stats',
  smart:direct+' --prefetch smart --task-type test --stats',
  json:JSON.stringify({mcpServers:{foreshadow:{command:'node',args:[...args,'--prefetch','adaptive']}}},null,2),
  codex:'codex mcp add foreshadow -- '+direct+' --prefetch adaptive',
  off:direct+' --prefetch off'
};
const commands = document.querySelectorAll('[data-cfg-key]');
commands.forEach(b => {
  b.onclick = () => {
    commands.forEach(btn => btn.setAttribute('aria-pressed',String(btn === b)));
    $('#cfgCodeBlock').textContent = configs[b.dataset.cfgKey];
    $('#cfgCodeBlock').parentElement.scrollTop = 0;
    resetCopy();
  };
});
commands[0].click();
$('#copyCfgBtn').onclick = async () => {
  resetCopy();
  try {
    await navigator.clipboard.writeText($('#cfgCodeBlock').textContent);
    $('#copyLabel').textContent = english ? 'Copied' : '已复制';
  } catch {
    const range = document.createRange();
    range.selectNodeContents($('#cfgCodeBlock'));
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    $('#copyLabel').textContent = english ? 'Press Ctrl+C' : '请按 Ctrl+C';
  }
  copied = setTimeout(resetCopy,2400);
};
const movie = $('#recording');
const chapters = Array.from(document.querySelectorAll('[data-seek]'));
function showChapter(){
  const t = Math.floor(movie.currentTime);
  $('#clock').textContent = '00:'+String(t).padStart(2,'0');
  const current = chapters.findLast(button=>Number(button.dataset.seek)<=movie.currentTime+.005);
  for(const button of chapters)button.setAttribute('aria-pressed',String(button===current));
}
for (const button of chapters) button.onclick = () => {
  movie.currentTime = Number(button.dataset.seek);
  showChapter();
  movie.play().catch(()=>movie.focus());
};
movie.addEventListener('timeupdate',showChapter);
movie.addEventListener('seeked',showChapter);
