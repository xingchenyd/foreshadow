'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {render,groupRows}=require('./long-view.cjs');

// Unit-test receipts exist in memory only. No demo data goes into render().
function row(arm,extra={}) {
  return {
    id:'unit-case',suite:'journey',provider:'codex',arm,rep:1,budget:360000,maxTurns:14,
    pass:true,stop:'done',ms:20000,errors:0,commands:1,sends:2,forced:0,restarts:0,tokens:55,
    ...extra
  };
}
const pair = (base={},guard={}) => [row('base',base),row('guard',guard)];

test('per-task rates, cutoff passes and failed costs use the right denominators',()=>{
  const rows=[
    ...pair({pass:false,stop:'deadline',ms:360000},{errors:1,stop:'deadline',ms:360001}),
    ...pair({rep:2,stop:'turns'},{rep:2}),
    ...pair({id:'other'},{id:'other',pass:false,tokens:null,reported:20}),
    row('base',{id:'lonely'})
  ];
  const {groups,unmatched}=groupRows({rows});
  assert.equal(unmatched,1);
  const [g]=groups;
  assert.equal(g.tasks,2);
  assert.equal(g.pairs.length,3);
  assert.equal(g.base.rate,.75);
  assert.equal(g.guard.rate,.5);
  assert.equal(g.base.perPass,200000);
  assert.equal(g.guard.time,400001);
  assert.equal(g.base.cap,1);
  assert.equal(g.guard.afterError,1);
  assert.deepEqual(g.base.segments,[2,0,0,1]);
  assert.deepEqual(g.guard.segments,[1,1,1,0]);
  assert.equal(g.counts.gain,1);
  assert.equal(g.counts.loss,1);
  assert.equal(g.counts.timed,1);
  assert.equal(g.full,2);
  assert.equal(g.base.tokens,110);
  assert.equal(g.guard.tokens,110);
  assert.match(render({rows}),/−25\.0/);
});

test('absent metering never becomes a zero bill, no passes means no cost per pass',()=>{
  const rows=pair({pass:false,tokens:null},{pass:false});
  const [g]=groupRows({rows}).groups;
  for (const a of ['base','guard']) {
    assert.equal(g[a].perPass,null);
    assert.equal(g[a].tokens,null);
  }
  assert.equal(g.full,0);
  const html=render({rows});
  assert.doesNotMatch(html,/undefined|NaN|Infinity|−0\.0/);
  assert.doesNotMatch(html,/data-suite="(tb|reset|pressure)"/);
});

test('invalid or mismatched receipts fail closed',()=>{
  assert.throws(()=>render({rows:[]}));
  assert.throws(()=>render({rows:[row('base')]}));
  assert.throws(()=>render({rows:[...pair(),row('guard')]}),/Duplicate/);
  for(const extra of [
    {controller:'different'},{model:'different'},{goalHash:'different'},{budget:100},
    {maxTurns:12},{pass:'yes'},{tokens:-20},{ms:NaN},{forced:1},{id:'</summary>'},
    {provider:'constructor'},{stop:'__proto__'},{stop:'done<script>'},{suite:'other'}
  ]) assert.throws(()=>render({rows:pair(extra)}));
});

test('raw trace fields, local locations and client text stay out of the offline page',()=>{
  const hidden='sensitive-private-field';
  const secret={goal:hidden,details:hidden,path:hidden,credits:hidden,when:hidden,model:hidden,
    rows:[{timed:true,text:hidden,command:'</script><script>'+hidden},{answer:hidden}]};
  const html=render({rows:pair(secret,secret)});
  assert.match(html,/Shell timeout flags/);
  assert.doesNotMatch(html,/sensitive-private-field|https?:|file:|<script\s+src|\s+href=|@import|url\(/i);
  assert.equal(html.match(/<script>/g).length,1);
  assert.equal(html.match(/<\/script>/g).length,1);
  assert.match(html,/default-src 'none'/);
});

class Element {
  constructor(dataset={}){this.dataset=dataset;this.attrs={};this.lang='zh-CN';}
  addEventListener(type,callback){assert.equal(type,'click');this.click=callback;}
  setAttribute(name,value){this.attrs[name]=value;}
}
test('inline interactions select the right model, suite and filter without a browser',()=>{
  const rows=['tb','reset','pressure','journey'].flatMap(suite=>pair({suite},{suite}));
  rows.push(...pair({provider:'agy',suite:'reset',forced:1,restarts:1,pass:false},
    {provider:'agy',suite:'reset',forced:1,restarts:1}));
  const html=render({rows});
  const elements=(attr,field)=>Array.from(html.matchAll(new RegExp('data-'+attr+'="([^"]+)"','g')),
    m=>new Element({[field]:m[1]}));
  const controls={
    '[data-provider]':elements('provider','provider'),
    '[data-suite]':elements('suite','suite'),
    '[data-panel]':elements('panel','panel')
  };
  const panels=controls['[data-panel]'];
  assert.equal(panels.length,5);
  assert.equal((html.match(/<details class="pair"/g)||[]).length,5);
  for(const panel of panels){
    const filters=['all','gain','timed','loss'].map(filter=>new Element({filter}));
    const pairs=[new Element({outcome:'gain',timed:'false'}),new Element({outcome:'loss',timed:'true'})];
    panel.querySelectorAll=sel=>sel==='[data-filter]'?filters:pairs;
  }
  const doc=new Element({theme:'dark'});
  const ids={themeToggleBtn:new Element(),langToggleBtn:new Element()};
  const document={documentElement:doc,querySelectorAll:k=>controls[k],getElementById:id=>ids[id]};
  vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{document},{timeout:3000});
  const active=()=>panels.filter(p=>!p.hidden).map(p=>p.dataset.panel);
  assert.deepEqual(active(),['codex/tb']);
  controls['[data-suite]'].find(el=>el.dataset.suite==='pressure').click();
  assert.deepEqual(active(),['codex/pressure']);
  controls['[data-provider]'][1].click();
  assert.deepEqual(active(),['agy/reset']);
  assert.equal(controls['[data-suite]'][0].disabled,true);
  const selected=panels.find(p=>!p.hidden);
  const filters=selected.querySelectorAll('[data-filter]');
  const visible=()=>selected.querySelectorAll('.pair').filter(el=>!el.hidden).map(el=>el.dataset.outcome);
  filters[1].click();
  assert.deepEqual(visible(),['gain']);
  filters[2].click();
  assert.deepEqual(visible(),['loss']);
  filters[0].click();
  assert.deepEqual(visible(),['gain','loss']);
  ids.langToggleBtn.click();ids.themeToggleBtn.click();
  assert.equal(doc.lang,'en');
  assert.equal(doc.dataset.theme,'light');
  assert.match(document.title,/Long-task comparison/);
  assert.deepEqual(active(),['agy/reset']);
});
