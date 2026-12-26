'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {cases}=require('./journey-cases.cjs');

test('journeys have distinct IDs, safe paths, reproducible public inputs and private scorers',()=>{
  assert.equal(cases.length,12);
  const digest=require('node:crypto').createHash('sha256').update(JSON.stringify(cases)).digest('hex');
  assert.equal(digest,'0196e7390f559b73b8105f753445a5a561e664e0ad851285bc08da9aa8f2ca62');
  assert.equal(new Set(cases.map(c=>c.id)).size,cases.length);
  for(const c of cases){
    assert.match(c.id,/^[a-z][a-z0-9-]+$/);
    assert.ok(c.instruction.includes('SPEC.md'));
    assert.ok(c.files['SPEC.md'].length>150);
    for(const [path,text] of Object.entries(c.files)){
      assert.match(path,/^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)?$/);
      assert.equal(typeof text,'string');
      assert.ok(!text.includes('\r'));
      assert.ok(![c.verify,c.oracle].includes(text));
    }
    assert.ok(c.verify.startsWith('set -eu\n'));
    assert.ok(c.oracle.startsWith('set -eu\n'));
  }
});

// Run these only against our own fixture programs, never a provider response.
// No host mounts, credentials or network. A fresh /work for every scenario.
const mutations={
  'outage-timeline':"sed -i 's/for kind in .*/for kind in [k]:/' outage.py",
  'dependency-release':"sed -i 's/SystemExit(9)/SystemExit(0)/' release.py",
  'page-sync':"sed -i 's/range(2)/range(3)/' sync.py",
  'ticket-pipeline':"sed -i 's/ROUND_HALF_UP/ROUND_HALF_EVEN/g' money.py",
  'batch-checkpoint':"sed -i 's/if used>=/if used>/' batch.py",
  'depot-schedule':"sed -i 's/^deadline=.*/deadline=88/' plan.py",
  'archive-recovery':"sed -i 's/SystemExit(7)/SystemExit(0)/' recover.py",
  'dispatch-reconcile':"sed -i 's/range(3)/range(4)/' notify.py",
  'stock-migration':"sed -i 's/if old!=(k,n)/if False/' reconcile.py",
  'asset-build':"sed -i \"s/open('w')/open('a')/\" build.py",
  'meter-revisions':"echo pass > meter.py",
  'ledger-resume':"sed -i 's/if i==int/if False and i==int/' resume.py",
};
if(process.env.FORESHADOW_JOURNEY_DOCKER==='1'){
  const env=require('./journey-env.cjs');
  for(const c of cases)test('container negative controls and oracle '+c.id,async()=>{
    assert.ok(mutations[c.id]);
    for(const [mode,script,pass] of [
      ['empty','',false],['oracle',c.oracle,true],['mutation',c.oracle+mutations[c.id]+'\n',false]
    ]){
      const h=await env.prepare(c);
      try{
        if(script){
          const p=spawnSync('docker',['exec','-i',h.container,'bash','-e','-s'],{
            input:script,encoding:'utf8',timeout:45000,windowsHide:true});
          assert.equal(p.status,0,[c.id,mode,p.error,p.stdout,p.stderr].join('\n'));
        }
        const verdict=await env.grade(h,c);
        assert.equal(verdict.pass,pass,c.id+' '+mode+' '+verdict.detail);
        // Refuse to count a verifier timeout or infrastructure failure as a negative control.
        if(!pass)assert.match(verdict.detail,/AssertionError|FileNotFoundError/);
      }finally{
        await env.cleanup(h);
      }
    }
  });
}
