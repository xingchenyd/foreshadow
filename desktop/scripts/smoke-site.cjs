'use strict';
// Keep tests on the checked-out Pages files, even for media and fonts. No
// live services, sign-in or requests to the download links are needed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright-core');
const root=fs.realpathSync(path.resolve(__dirname,'../../site'));
const origin='https://foreshadow.test';
const mime={'.mp4':'video/mp4','.vtt':'text/vtt','.woff2':'font/woff2'};
const failure=[];
async function serve(route){
  const req=route.request(),url=new URL(req.url());
  try{
    assert.equal(url.origin,origin);
    const file=fs.realpathSync(path.resolve(root,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname))));
    assert(file.startsWith(root+path.sep)&&fs.statSync(file).isFile());
    const type=mime[path.extname(file)];
    if(type==='video/mp4'){
      const body=fs.readFileSync(file),range=req.headers().range?.match(/^bytes=(\d+)-(\d*)$/);
      if(range){
        const start=Number(range[1]),end=range[2]?Math.min(Number(range[2]),body.length-1):body.length-1;
        assert(start>=0&&start<=end);
        return route.fulfill({status:206,body:body.subarray(start,end+1),contentType:type,
          headers:{'Accept-Ranges':'bytes','Content-Range':'bytes '+start+'-'+end+'/'+body.length}});
      }
    }
    return route.fulfill({path:file,...(type?{contentType:type}:{})});
  }catch(e){failure.push(e.message);return route.abort();}
}
async function inspectR2(page,offline){
  const cases=['public','transfer','learn','series','repair','packing'];
  const locator=s=>page.locator(s);
  const earlier=await locator('#v2Rows').innerText();
  assert.equal(await locator('#r2Rows details').count(),cases.length);
  for(const doc of ['AGENT_V2_R2','KEV_R2']){
    assert.equal(await locator('.r2-links a[href$="/docs/'+doc+'.zh-CN.md"]').count(),1);
  }
  const first=locator('#r2Rows summary').first();
  await first.focus();
  await page.keyboard.press('Enter');
  await locator('[data-r2-model=agy]').click();
  assert.equal(await locator('#r2Rows details[open]').count(),1);
  assert.equal(await locator('#v2Rows').innerText(),earlier);
  for(const width of [1360,768,420,320]){
    await page.setViewportSize({width,height:980});
    for(const lang of ['zh-CN','en']){
      if(await locator('html').getAttribute('lang')!==lang)
        await locator(offline?'#language':'#langToggleBtn').evaluate(button=>button.click());
      await page.evaluate(()=>document.fonts.ready);
      for(const theme of ['dark','light']){
        if(await locator('html').getAttribute('data-theme')!==theme)
          await locator(offline?'#theme':'#themeToggleBtn').evaluate(button=>button.click());
        const problems=await page.evaluate(({cases,lang,theme})=>{
          const errors=[];
          const panel=document.querySelector('#r2Panel');
          if(document.documentElement.lang!==lang||document.documentElement.dataset.theme!==theme)errors.push('switch');
          const rows=[...panel.querySelectorAll('details')];
          if(rows.some((e,i)=>e.dataset.r2Study!==cases[i]))errors.push('study order');
          for(const item of rows)if(!item.open)item.querySelector('summary').click();
          const pick=attr=>{
            const button=panel.querySelector('['+attr+']');
            button.click();
            if(button.getAttribute('aria-pressed')!=='true')errors.push(attr);
          };
          const axes=['pass','ms','tokens'];
          const value=(v,k)=>k==='pass'?v.pass+' / '+v.n:k==='ms'?(v.ms/1000).toFixed(3)+' s':v.tokens.toLocaleString('en-US');
          for(const provider of ['codex','agy']){
            pick('data-r2-model='+provider);
            for(const metric of axes){
              pick('data-r2-axis='+metric);
              for(const study of cases){
                const item=panel.querySelector('[data-r2-study='+study+']');
                const source=window.foreshadowR2[provider][study];
                const arms=item.querySelectorAll('.r2-arm');
                if(!item.open||arms.length!==2)errors.push(study+' disclosure');
                for(const [i,key] of ['a','b'].entries()){
                  const data=source[key];
                  const ratio=data[metric]/(metric==='pass'?data.n:Math.max(1,source.a[metric],source.b[metric]));
                  const width=parseFloat(arms[i].querySelector('i').style.width);
                  if(!Number.isFinite(width)||Math.abs(width/100-ratio)>.00001)errors.push(study+' scale');
                  if(arms[i].querySelector('.r2-number').textContent!==value(data,metric))errors.push(study+' '+metric);
                  const table=item.querySelector('tbody').rows;
                  if(axes.some((m,j)=>table[j].cells[i+1].textContent!==value(data,m)))errors.push(study+' details');
                }
              }
              if(/undefined|NaN|Infinity/.test(panel.innerText))errors.push('missing measurements');
              if(!panel.innerText.includes(lang==='en'?'Draft review':'初稿修正'))errors.push('study labels');
              const nodes=[panel,...panel.querySelectorAll('summary,.v2-switch,.r2-arm,.r2-detail,table,th,td')];
              if(nodes.some(el=>el.scrollWidth>el.clientWidth+2))errors.push(metric+' overflow');
            }
          }
          return errors;
        },{cases,lang,theme});
        assert.deepEqual(problems,[],[offline?'offline':'site',width,lang,theme,problems].join(' '));
      }
    }
  }
  console.log(offline?'offline':'site','2.0.1 comparisons passed across 4 widths, 2 languages and 2 themes');
}
async function inspect(page){
  const $=s=>page.locator(s);
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>failure.push(e.message));
  await page.route('**/*',serve);
  await page.goto(origin+'/?lang=zh-CN',{waitUntil:'domcontentloaded'});
  await page.evaluate(()=>document.fonts.ready);
  for(const [width,lang] of [[1280,'zh-CN'],[320,'en']]){
    await page.setViewportSize({width,height:900});
    if(await $('html').getAttribute('lang')!==lang)await $('#langToggleBtn').click();
    assert.equal(await $('html').getAttribute('lang'),lang);
    const report=require('../../scripts/bench/report.cjs').summarize(require('../../docs/agent-v2-trials.json'));
    for(const provider of ['codex','agy']){
      await $('[data-v2-model='+provider+']').click();
      for(const axis of ['score','time','tokens']){
        await $('[data-v2-axis='+axis+']').click();
        const d=report[provider];
        const rows=await readTrialRows();
        const expected=d.pairs.map(t=>(axis==='score'?[t.old,t.next]:t[axis]).map(x=>
          axis==='time'?(x/1000).toFixed(1)+' s':axis==='score'?x.toFixed(3):x.toLocaleString('en-US')));
        assert.deepEqual(rows,expected);
        assert.equal(await $('#execution-v2').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
        assert.deepEqual(await $('#execution-v2 .v2-row, #execution-v2 .v2-switch, #v2Values').evaluateAll(
          nodes=>nodes.filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className)),[]);
      }
      assert((await $('#v2Learning').textContent()).includes(report[provider].series.tokens.toFixed(2)+'%'));
      assert((await $('#v2Caption').textContent()).includes(lang==='en'?'Strict passes':'严格通过数'));
      const retest=await $('#v2Retest').textContent();
      assert(retest.includes(lang==='en'?'Lite':'轻量'));
      for(const row of report[provider].lite)assert(retest.includes(row.score.toFixed(2)));
    }
    async function readTrialRows(){
      return $('#v2Rows .v2-row').evaluateAll(nodes=>nodes.map(el=>Array.from(el.querySelectorAll('output span'),e=>e.textContent)));
    }
    await $('[data-period="4"]').click();
    assert.equal(await $('[data-measure=estimate]').textContent(),'0.74452 / 3.79792');
    await $('[data-period="3"]').click();
    assert.equal(await $('[data-measure=fresh]').textContent(),'515');
    assert.equal(await $('[data-measure=share]').textContent(),'28.5%');
    for(const item of await $('[data-screen]').all()){
      await item.click();
      await page.waitForFunction(()=>document.querySelector('#preview img').naturalWidth>0);
    }
    assert.equal(await $('#highlights button').count(),4);
    // The language switch must leave this as an in-page jump. Reloading
    // would discard the selected comparison and reset the visitor's position.
    const archLink=$('#nav a[href="#architectures"]');
    assert.equal(await archLink.count(),1);
    const before=await page.evaluate(()=>[location.search,performance.timeOrigin]);
    if(await $('#navToggle').isVisible())await $('#navToggle').click();
    await archLink.click();
    await page.waitForURL(url=>url.hash==='#architectures');
    assert.deepEqual(await page.evaluate(()=>[location.search,performance.timeOrigin]),before);
    for(const version of ['0.12.0','0.12.2']){
      assert.equal(await $('#architectures a[href$="agent-v'+version+'"]').count(),1);
    }
    assert.equal(await $('#architectures .route-links a[href^="#"]').count(),2);
    assert.equal(await $('a[href*="/download/agent-v0.12.2/"][href$=".zip"]').count(),4);
    assert.equal(await $('#learning a[href$="agent-v0.12.1"]').count(),1);
    assert.equal(await $('#scheduleRows article').count(),2);
    for(const [selection,values] of [['1',['+16.74%','25.828 s → 19.423 s']],['0',['11.230 s → 9.095 s','18,397 → 16,597']],['total',['−5.30%','−22.35%','−10.13%','34,958 → 32,911']]]){
      const button=$('[data-queue="'+selection+'"]');
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'),'true');
      const body=await $('#scheduleRows').innerText();
      for(const v of values)assert(body.includes(v),v);
      assert(body.includes('11.934 s')&&body.includes('18.105 s'));
      assert(body.includes(lang==='en'?'Case 3':'第三题'));
      assert.deepEqual(await $('.paths article,#adaptive article,#queueChoice,.queue-measure,.route-links').evaluateAll(nodes=>
        nodes.filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className)),[]);
    }
    if(!await $('#learning').evaluate(el=>el.open))await $('#learning summary').click();
    assert.equal(await $('#learningRows > div').count(),2);
    assert.match(await $('#learningRows').innerText(),/31,900 → 31,709/);
    assert.match(await $('#learningRows').innerText(),/26\.547 s → 24\.096 s/);
    for(const key of ['repair','tableCheck','pin','articles']){
      await $('#highlights [data-study="'+key+'"]').click();
      assert.equal(await $('#trialTask').inputValue(),key);
      assert.equal(await $('[data-run=codex]').getAttribute('aria-pressed'),'true');
      assert.equal(await $('button[data-metric=tokens]').getAttribute('aria-pressed'),'true');
    }
    for(const provider of ['codex','agy']){
      await $('[data-run="'+provider+'"]').click();
      const result=await page.evaluate(provider=>{
        const {studies,gates}=window.trialData;
        const p=document.querySelector('#trialTask');
        const issues=[];
        const keys=Object.keys(studies).filter(k=>studies[k][provider]);
        if(!keys.length||keys.length!==p.options.length)issues.push('Missing studies');
        for(const key of keys){
          const data=studies[key][provider];
          p.value=key;
          p.dispatchEvent(new Event('change'));
          const metric=k=>document.querySelector('[data-metric="'+k+'"]');
          const cell=id=>document.querySelector('#trialRows tr[data-metric="'+id+'"]');
          const section=document.querySelector('#trials');
          if(!cell(data.f1?'f1':'correct'))issues.push(key+' quality');
          if(!!section.querySelector('.trial-decision')!==(typeof gates?.[provider]?.[key]==='boolean'))issues.push(key+' decision');
          if(!!cell('credits')!==(provider==='codex')||metric('credits').hidden!==(provider==='agy'))issues.push(key+' prices');
          for(const axis of (provider==='codex'?['ms','tokens','credits']:['ms','tokens'])){
            metric(axis).click();
            const left=data.left[axis],right=data.right[axis],delta=100*(right/left-1);
            const expected=(delta>0?'+':delta<0?'−':'')+Math.abs(delta).toFixed(2)+'%';
            if(document.querySelector('#trialGist strong').textContent!==expected)issues.push(key+' '+axis);
            const out=data.outcomes[axis==='credits'||axis==='ms'&&provider==='codex'?'credits':'tokens'];
            const detail=document.querySelector('#trialBars p small').innerText;
            if(!detail.startsWith(out.fasterLowerNoLoss+'/'+data.pairs))issues.push(key+' outcomes');
            if(axis!=='ms'&&out.positiveBase&&!detail.includes(out.atLeast150+'/'+out.positiveBase))issues.push(key+' threshold');
            if(/undefined|NaN|Infinity/.test(section.innerText))issues.push(key+' missing number');
          }
          const nodes=[document.documentElement,...section.querySelectorAll('.version-evidence,#highlights,#learningRows,.trial-body,#trialMeasure,#trialBars,table')];
          if(nodes.some(e=>e.scrollWidth>e.clientWidth+2))issues.push(key+' horizontal overflow');
        }
        return {issues,comparisons:keys.length};
      },provider);
      assert.deepEqual(result.issues,[]);
      console.log(lang,width,provider,result.comparisons,'comparisons');
    }
  }
  await inspectR2(page,false);
  assert.deepEqual(failure,[]);
}
async function run(){
  const channel=process.env.FORESHADOW_BROWSER||(process.platform==='win32'?'msedge':'chrome');
  const browser=await chromium.launch({channel,headless:true});
  try{
    const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'});
    await inspect(page);
    await page.close();
    const report=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'});
    report.on('pageerror',e=>failure.push(e.message));
    await report.route('**/*',route=>{failure.push('offline network request');return route.abort();});
    await report.setContent(require('../../scripts/bench/standalone.cjs').render());
    await report.evaluate(()=>document.fonts.ready);
    await inspectR2(report,true);
    assert.deepEqual(failure,[]);
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
