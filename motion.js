'use strict';

(() => {
  const one = s => document.querySelector(s);
  const all = s => [...document.querySelectorAll(s)];
  const root = document.documentElement;
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const animate = (node, frames, duration = 480, delay = 0) => {
    if (!node || media.matches || !node.animate) return;
    node.animate(frames,{duration,delay,easing:'cubic-bezier(.19,.73,.22,1)',fill:'backwards'});
  };
  function enter(node, delay=0, distance=14) {
    animate(node,[{opacity:0,transform:'translateY('+distance+'px)'},{opacity:1,transform:'none'}],620,delay);
  }

  // The lettering stays in the DOM as selectable, accessible text.
  const first=one('#title .zh').firstChild;
  const characters=[...first.textContent].map(char=>{
    const glyph=document.createElement('span');
    glyph.className='letter';glyph.textContent=char;
    return glyph;
  });
  first.replaceWith(...characters);
  function revealHeading(){
    if(document.documentElement.lang==='en') enter(one('.pitch h1'),60,22);
    else characters.forEach((glyph,index)=>enter(glyph,50+index*46,22));
    enter(one('.intro'),210);
  }
  revealHeading();
  enter(one('.eyebrow'));
  enter(one('.pitch .actions'),295);
  enter(one('.pitch .meta'),345);
  animate(one('.optic'),[{opacity:0,transform:'translateY(26px) scale(.92)'},{opacity:1,transform:'none'}],1120);
  const reveal=new IntersectionObserver(entries=> {
    for(const entry of entries) if(entry.isIntersecting) {
      enter(entry.target,20,22);
      reveal.unobserve(entry.target);
    }
  },{threshold:.08});
  all('.chapter .kicker, .chapter h2, .example, .setup, .steps, .choice, .gallery figure').forEach(node=>reveal.observe(node));

  // Active underline follows the actual button, including wrapped rows and language changes.
  const sliders=all('.experiments,.cmds').map(parent=>{
    const line=document.createElement('span');
    line.className='slider';line.ariaHidden='true';parent.append(line);
    function move(){
      const current=parent.querySelector('[aria-pressed=true]');
      line.style.width=current.offsetWidth+'px';
      const distance=current.offsetTop+current.offsetHeight-parent.clientHeight;
      line.style.transform='translate('+current.offsetLeft+'px,'+distance+'px)';
    }
    parent.addEventListener('click',move);
    new ResizeObserver(move).observe(parent);
    return move;
  });
  function realign(){sliders.forEach(fn=>fn());}
  document.fonts.ready.then(realign);
  one('#langToggleBtn').addEventListener('click',()=>{
    realign();revealHeading();
    animate(one('#langToggleBtn'),[{transform:'rotateY(90deg)'},{transform:'rotateY(0)'}],365);
  });
  const navigation=all('#nav a[href^="#"]');
  const sections=all('main>section');
  function currentSection(){
    const focused=sections.findLast(section=>section.getBoundingClientRect().top<innerHeight*.4);
    for(const a of navigation) a.classList.toggle('current',a.hash==='#'+focused?.id);
  }
  window.addEventListener('scroll',currentSection,{passive:true});
  window.addEventListener('resize',currentSection);
  currentSection();

  const snippet=one('#snippet');
  function showCode(){
    const tab=snippet.dataset.stage==='0'?'.cart':'.price';
    enter(snippet.querySelector(tab+' code'),0,7);
    enter(one('#stageLabel'),20,5);
    animate(snippet.querySelector(tab),[{opacity:.24,transform:'translateX(8px)'},{opacity:1,transform:'none'}],440);
  }
  all('[data-step],#next').forEach(b=>b.addEventListener('click',showCode));
  all('[data-screen]').forEach(b=>b.addEventListener('click',()=>{
    enter(b.querySelector('.desc'),20,7);enter(one('#summary'),20,5);
    const img=one('#preview img');
    img.decode().then(()=>animate(img,[{opacity:.18,transform:'scale(.982)'},{opacity:1,transform:'none'}],440)).catch(()=>{});
  }));
  // Proportions stay within comparable rows. Never put seconds and
  // token counts on the same numeric scale.
  for(const panel of all('[data-result]')){
    const grouped=Number(panel.dataset.result)<3;
    const rows=[...panel.querySelectorAll('tbody tr')];
    const number=cell=>Number.parseFloat(cell.textContent.replaceAll(',',''));
    const base=Math.max(1,...rows.map(row=>number(row.cells[1])));
    for(const row of rows){
      const [,a,b]=row.cells;
      const peak=grouped?base:Math.max(number(a),number(b),1);
      for(const cell of grouped?[a]:[a,b]){
        cell.classList.add('meter-cell');
        const fill=document.createElement('i');
        fill.setAttribute('aria-hidden','true');
        fill.style.width=100*number(cell)/peak+'%';
        cell.append(fill);
      }
    }
  }
  all('[data-experiment]').forEach(b=>b.addEventListener('click',()=>{
    const view=one('[data-result]:not([hidden])');
    enter(view.firstElementChild,0,10);
    [...view.querySelectorAll('tr')].forEach((row,i)=>enter(row,30*i,6));
    enter(view.querySelector('.note'),100,4);
  }));
  all('[data-cfg-key]').forEach(b=>b.addEventListener('click',()=>enter(one('#cfgCodeBlock'),0,8)));
  const copied=one('#copyCfgBtn');
  new MutationObserver(()=>{
    const ok=['已复制','Copied'].includes(one('#copyLabel').textContent);
    copied.classList.toggle('success',ok);
    if(ok) enter(one('#copyLabel'),0,4);
  }).observe(one('#copyLabel'),{childList:true});
  // A quiet, directional click response. Avoid changing a control's hit area.
  all('nav a,.actions a,.util button,.choice button,.steps button,.text-link,.cmds button,.experiments button').forEach(node=>{
    node.addEventListener('pointerdown',()=>{
      animate(node,[{scale:'1'},{scale:'.971',offset:.36},{scale:'1'}],310);
    });
  });

  // An illustration only. No simulated performance counters or model calls.
  const hero=one('.hero'), visual=one('.visual'), optic=one('.prism');
  const canvas=one('.traces'),ctx=canvas.getContext('2d');
  const play=one('.toggle-motion'), beats=all('[data-beat]');
  let visible=true, stopped=media.matches, phase=0, progress=0, age=0;
  let w=0,h=0, cx=0,cy=0, unit=0, frame=0, last=0, mouseX=0,mouseY=0,dx=0,dy=0;
  function progressBar(){
    visual.style.setProperty('--roll',stopped ? 1 : .05+.95*progress);
  }
  function updatePhase(next){
    phase=next;
    visual.dataset.phase=next;
    beats.forEach((b,i)=>b.setAttribute('aria-pressed',String(next===i)));
    progressBar();
  }
  function updatePlay(){
    root.classList.toggle('stopped',stopped);
    play.setAttribute('aria-label',stopped?'播放动效 / Play motion':'暂停动效 / Pause motion');
    if(stopped){
      mouseX=mouseY=dx=dy=0;
      optic.style.removeProperty('--rx');optic.style.removeProperty('--ry');
    }
    progressBar();schedule();
  }
  function schedule(){
    cancelAnimationFrame(frame);last=0;
    if(!document.hidden && visible && !stopped) frame=requestAnimationFrame(loop);
    else if(visible) draw(age);
  }
  play.onclick=()=>{stopped=!stopped;updatePlay();};
  beats.forEach((b,i)=>b.onclick=()=>{
    progress=0;updatePhase(i);
    selectStep(i);showCode();
    if(!stopped) animate(one('.optic'),[{scale:'.975'},{scale:'1'}],520);
    draw(age);
  });
  media.addEventListener('change',()=>{
    stopped=media.matches;
    mouseX=mouseY=0;
    optic.style.removeProperty('--rx');optic.style.removeProperty('--ry');
    updatePlay();
  });
  document.addEventListener('visibilitychange',schedule);
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;schedule();}).observe(hero);
  hero.addEventListener('pointermove',event=>{
    if(stopped||event.pointerType!=='mouse')return;
    const box=hero.getBoundingClientRect();
    mouseX=(event.clientX-box.left)/box.width*2-1;
    mouseY=(event.clientY-box.top)/box.height*2-1;
    optic.style.setProperty('--rx',(-mouseY*8).toFixed(2)+'deg');
    optic.style.setProperty('--ry',(mouseX*11).toFixed(2)+'deg');
  });
  hero.addEventListener('pointerleave',()=>{
    mouseX=mouseY=0;
    optic.style.setProperty('--rx','0deg');
    optic.style.setProperty('--ry','0deg');
  });
  function resize(){
    const dpr=Math.min(window.devicePixelRatio||1,1.5);
    const a=hero.getBoundingClientRect(),b=one('.optic').getBoundingClientRect();
    w=a.width;h=a.height;
    cx=b.left-a.left+b.width/2;cy=b.top-a.top+b.height/2;
    unit=b.width/720;
    if(!ctx) return;
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    draw(age);
  }
  new ResizeObserver(resize).observe(hero);
  new ResizeObserver(resize).observe(visual);
  one('#themeToggleBtn').addEventListener('click',()=>draw(age));
  one('#langToggleBtn').addEventListener('click',resize);

  // Analytic curves are sampled in the mark's coordinate system. Rendering
  // pauses out of view and uses a fixed per-frame geometry budget on mobile.
  const rand=i=>{const v=Math.sin(i*729.317+13.7)*7503.3;return v-Math.floor(v);};
  const stars=Array.from({length:216},(_,i)=>[rand(i*3),rand(i*3+1),rand(i*3+2)]);
  function draw(t){
    if(!ctx||!unit)return;
    const light=root.dataset.theme==='light', narrow=w<=800;
    ctx.clearRect(0,0,w,h);
    ctx.save();
    ctx.translate(cx+dx*11,cy+dy*8);
    ctx.scale(unit,unit);
    ctx.globalCompositeOperation=light?'source-over':'lighter';
    const start=narrow?-568:-730,end=775;
    const paint=ctx.createLinearGradient(start,0,end,0);
    const ink=light?'41,90,245':'39,104,254';
    for(const [at,a] of [[0,0],[.12,.24],[.27,.75],[.5,1],[.72,.8],[1,0]]){
      paint.addColorStop(at,'rgba('+ink+','+a+')');
    }
    const pulse=Math.sin(t*.65);
    for(let n=0;n<2;n++){
      const lines=n===0?46:35;
      function y(x,q){
        const a=x/290;
        const warp=Math.sin(a*1.46+t*.39+q*.75+n*2)*27;
        return (n===0?24:-14)-x*.27+warp+q*(64+45*Math.sin(a*1.83+q*.32+t*.36+n*2))
            + (n===0?72:-68)*Math.cos(a*1.08+t*.23+n*2.1)+dy*q*12;
      }
      ctx.strokeStyle=paint;
      for(let i=0;i<lines;i++){
        const q=(i/lines-.5)*2;
        ctx.beginPath();
        for(let x=start;x<=end;x+=15)ctx.lineTo(x,y(x,q));
        ctx.globalAlpha=(i%9===0 ? .48:.15)*(light ? .64:.9);
        ctx.lineWidth=(i%9===0?1.1:.61);
        ctx.stroke();
      }
      for(let i=0;i<43;i++){
        const q=rand(i+n*110)*2-1;
        const u=(rand(i+25)+t*(.048+rand(i+3)*.064))%1;
        const x=start+(end-start)*u, len=10+rand(110+i)*127;
        ctx.beginPath();
        for(let k=0;k<=8;k++)ctx.lineTo(x-len+k*len/8,y(x-len+k*len/8,q));
        ctx.lineWidth=.7+rand(i+19)*1.15;ctx.globalAlpha=Math.sin(u*Math.PI)*.69;
        ctx.stroke();
        ctx.fillStyle=light?'#1f69f5':'#87dcff';
        ctx.fillRect(x,y(x,q),1.95,1.95);
      }
    }
    ctx.fillStyle=light?'#164ddb':'#93dfff';
    for(const [a,b,c] of stars){
      const x=(a-.5)*1250;
      const y=(b-.5)*547-x*.23;
      const opacity=(.53+.45*Math.sin(t*(1+c)+a*173))*(1-Math.abs(a-.5)*2);
      ctx.globalAlpha=opacity*(light ? .55:1);
      ctx.fillRect(x+pulse*c*9,y+qDrift(b,t),c*2+.35,c*2+.35);
    }
    ctx.restore();
  }
  function qDrift(b,t){return Math.cos(b*224+t*.5)*6;}
  function loop(now){
    if(stopped||!visible||document.hidden)return;
    frame=requestAnimationFrame(loop);
    if(last && now-last<30)return;
    const dt=last?Math.min(.4,(now-last)/1000):0;
    last=now;age+=dt;progress+=dt/3.25;
    if(progress>=1){progress-=1;updatePhase((phase+1)%3);}
    dx+=(mouseX-dx)*.09;dy+=(mouseY-dy)*.09;
    progressBar();draw(age);
  }
  resize();updatePlay();
})();
