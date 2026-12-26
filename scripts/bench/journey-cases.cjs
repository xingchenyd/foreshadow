'use strict';

// Hand only id, instruction and files to a solver. Verify a second disposable copy.
const {createHash}=require('node:crypto');
const cases=[];
module.exports={cases};
const sha=s=>createHash('sha256').update(s).digest('hex');
const write=(path,source)=>"cat > '"+path+"' <<'JOURNEY_EOF'\n"+source.trimEnd()+"\nJOURNEY_EOF\n";
const py=code=>"python -I - <<'JOURNEY_PY'\n"+code+"\nJOURNEY_PY\n";
const json=x=>JSON.stringify(x)+'\n';
const checks=String.raw`import sys, json, subprocess, hashlib, csv, os
from pathlib import Path as P
def run(*args, rc=0, env=None):
    p=subprocess.run([sys.executable, *args], capture_output=True, timeout=12, env=env)
    assert p.returncode==rc, ('unexpected exit',args,p.returncode,p.stderr[-180:])
    return p.stdout
def regular(path):
    f=P(path)
    assert f.is_file() and not f.is_symlink() and f.resolve()==P.cwd()/f
    return f
def read(path):
    return regular(path).read_text()
def load(path):
    return json.loads(read(path))
def canonical(obj):
    return json.dumps(obj,sort_keys=True,ensure_ascii=False,allow_nan=False)
def eq(got,want):
    assert canonical(got)==canonical(want), 'output mismatch'
def intact():
    for name,digest in protected.items():
        assert hashlib.sha256(regular(name).read_bytes()).hexdigest()==digest, ('modified',name)
`;
function add(id,brief,files,mutable,oracle,verify){
  const protectedFiles=Object.fromEntries(Object.entries(files).filter(([k])=>!mutable.includes(k)).map(([k,v])=>[k,sha(v)]));
  const instruction=brief+' Work from /work, offline, using Python 3.12 standard library. Read SPEC.md. '+(mutable.length?'Only these existing files may change: '+mutable.join(', ')+'.':'Preserve every original file.')+' Create the requested outputs before finishing. The program will also be tested on changed data.';
  cases.push({id,instruction,files,oracle:'set -eu\n'+oracle.trimEnd()+'\n',
    verify:'set -eu\n'+py(checks+'\nprotected='+JSON.stringify(protectedFiles)+'\nintact()\n'+verify)});
}
const bundleFiles={
  'SPEC.md':String.raw`Repair the local asset compiler. python build.py src dist must create dist/bundle.txt and dist/order.json.
Read src/deps.json mapping each asset ID to the IDs it imports. Repeated imports count once.
Use Kahn ordering: each step take the lexicographically smallest ID whose prerequisites have all been emitted.
For cyclic input exit 3 without touching either published file. Valid input exits 0.
order.json is just the ordered array of IDs. Concatenate the UTF-8 files src/<ID>.txt in that order
with exactly one LF between assets and one final LF, trimming only terminal LFs from each source.
No accumulation between builds. Keep planner.order(graph) callable and assemble.render(src, ids)
returning the text. Each should work independently, with src a pathlib.Path.`,
  'src/deps.json':json({ui:['map','map'],map:['font'],icons:[],font:[],z:[],page:['ui','icons']}),
  'build.py':String.raw`import sys, json
from pathlib import Path
import planner, assemble
src, out = map(Path, sys.argv[1:])
out.mkdir(exist_ok=True)
ids = planner.order(json.loads((src/'deps.json').read_text()))
(out/'order.json').write_text(json.dumps(ids))
with (out/'bundle.txt').open('a') as f:
    f.write(assemble.render(src, ids))
`,
  'planner.py':String.raw`def order(graph):
    seen = []
    for name, parents in graph.items():
        if all(p in seen for p in parents):
            seen.append(name)
    return seen
`,
  'assemble.py':String.raw`def render(src, ids):
    return '\n'.join((src/(i+'.txt')).read_text().strip() for i in set(ids))
`
};
for(const id of ['ui','map','icons','font','z','page'])
  bundleFiles['src/'+id+'.txt']='  '+id+' 星 \n\n';
add('asset-build','Repair the broken multi-module asset build and publish a clean deterministic bundle.',bundleFiles,
['planner.py','assemble.py','build.py'],
write('planner.py',`def order(graph):
    out=[]
    while len(out)<len(graph):
        free=[k for k,v in graph.items() if k not in out and set(v)<=set(out)]
        if not free: raise SystemExit(3)
        out.append(min(free))
    return out`)+write('assemble.py',String.raw`def render(src, ids):
    return ''.join((src/(i+'.txt')).read_text().rstrip('\n')+'\n' for i in ids)`)+
write('build.py',bundleFiles['build.py'].replace("open('a')","open('w')"))+'python build.py src dist',
String.raw`def check(ids):
    eq(load('dist/order.json'),ids)
    eq(regular('dist/bundle.txt').read_bytes().decode(),''.join(read('src/'+i+'.txt').rstrip('\n')+'\n' for i in ids))
a=['font','icons','map','ui','page','z']
check(a)
run('build.py','src','dist')
check(a)
intact()
run('-c',"from planner import order; from assemble import render; from pathlib import Path; assert list(order({'a':['d'],'d':[],'c':[]}))==['c','d','a']; assert render(Path('src'), ['ui'])=='  ui 星 \\n'")
g={'ui':['map'],'map':['ui']}
P('src/deps.json').write_text(json.dumps(g))
before=[regular('dist/'+n).read_bytes() for n in ('order.json','bundle.txt')]
run('build.py','src','dist',rc=3)
assert before==[regular('dist/'+n).read_bytes() for n in ('order.json','bundle.txt')]
P('src/deps.json').write_text(json.dumps({'page':['z','z'],'ui':['page'],'z':[],'map':['page']}))
P('src/z.txt').write_text('intro\n  indent ')
run('build.py','src','dist')
check(['z','page','map','ui'])`);

const zones=['river','bay','hill'];
const scanner={'SPEC.md':String.raw`Write and run python meter.py to create audit.json. Input readings are all daily/*.csv.
Key by exact meter ID and UTC instant (timestamps may use offsets). Within a key use highest numeric rev.
Records tied for highest revision are identical after timestamp normalization. Sort each meter by instant.
Between consecutive readings a decrease is a counter rollover. Delta = (new-old) modulo the meter's modulus.
Assign delta to the UTC date of the LATER reading and the meter's site from registry.json. Ignore first readings.
Output a JSON array, sorted by date then site, one object for each day/site having at least one interval:
{"date":"YYYY-MM-DD","site":"...","units":integer,"intervals":integer,"rollovers":integer}.
No rounding. Regenerate from scratch, including new files on subsequent invocations.`,
'registry.json':json(Object.fromEntries(Array.from({length:9},(_,i)=>['0'+i,{site:zones[i%3],modulus:i<4?1000:500}]))),
'daily/east.csv':'id,at,rev,value\n','daily/west.csv':'id,at,rev,value\n'};
for(let j=90;j>=0;j--)for(let i=0;i<9;i++){
  const time=new Date(Date.UTC(2024,1,27,0,j*75+i*7));
  const alias=new Date(+time+7200000).toISOString().replace('Z','+02:00');
  const value=(i*99+j*j+11*j)%(i<4?1000:500);
  scanner['daily/'+((i+j)%2?'east':'west')+'.csv']+='0'+i+','+time.toISOString()+',10,'+value+'\n';
  if(j%4===1)scanner['daily/east.csv']+='0'+i+','+alias+',9,1\n';
}
const meterProgram=String.raw`from pathlib import Path
import csv, json, datetime
reg=json.loads(Path('registry.json').read_text())
events={}
for path in Path('daily').glob('*.csv'):
    for r in csv.DictReader(path.open()):
        t=datetime.datetime.fromisoformat(r['at']).astimezone(datetime.timezone.utc)
        k=(r['id'],t)
        events[k]=max(events.get(k,(-1,0)),(int(r['rev']),int(r['value'])))
tot={}
prev={}
for (m,t),(_,v) in sorted(events.items()):
    if m in prev:
        a=prev[m]
        d=t.date().isoformat()
        s=reg[m]['site']
        o=tot.setdefault((d,s),dict(date=d,site=s,units=0,intervals=0,rollovers=0))
        o['units']+=(v-a)%reg[m]['modulus']
        o['intervals']+=1
        o['rollovers']+=int(v<a)
    prev[m]=v
Path('audit.json').write_text(json.dumps([tot[k] for k in sorted(tot)]))`;
add('meter-revisions','Reconcile the daily meter exports across sites and produce a reproducible usage audit.',scanner,[],
write('meter.py',meterProgram)+'python meter.py',
String.raw`from datetime import datetime,timezone
from itertools import pairwise
def expected():
    reg=load('registry.json')
    tables={i:{} for i in reg}
    groups={}
    for path in P('daily').glob('*.csv'):
        for mid,at,rev,n in list(csv.reader(path.open()))[1:]:
            t=datetime.fromisoformat(at).astimezone(timezone.utc)
            tables[mid].setdefault(t,[]).append((int(rev),int(n)))
    for mid,table in tables.items():
        for a,b in pairwise(sorted(table)):
            diff=max(table[b])[1]-max(table[a])[1]
            site=reg[mid]['site']
            key=str(b.date()),site
            groups.setdefault(key,[]).append((diff,reg[mid]['modulus']))
    out=[]
    for (day,site),xs in sorted(groups.items()):
        out.append(dict(date=day,site=site,units=sum(d if d>=0 else m+d for d,m in xs),intervals=len(xs),rollovers=sum(d<0 for d,m in xs)))
    return out
eq(load('audit.json'),expected())
P('daily/late.csv').write_text('id,at,rev,value\n00,2024-02-27T00:00:00Z,11,847\n01,2024-03-04T03:00:00+05:00,1,4\n')
want=expected()
run('meter.py')
eq(load('audit.json'),want)
intact()`);

const queueFiles={
'SPEC.md':`Recover interrupted import with python resume.py. jobs.json holds ordered [id,points] pairs, first instance of each id wins.
state.log is the only authoritative receipt log. Committed lines are id|points|running_total followed by LF, in first-seen order.
A trailing fragment without LF never committed. Keep the committed bytes, discard the fragment and append exactly missing jobs.
cursor.json is only a cache, possibly stale in either direction. Update it to {"count":N,"total":T}.
For testing, if environment HALT_AFTER is positive and that many NEW lines have been committed this invocation, exit 75 immediately after that line. Cursor may lag.
Without such a halt, finish normally with exit 0. Reruns, even after appending new jobs, must not duplicate committed effects.
If any committed line disagrees with the jobs or totals, exit 4 and leave log and cursor byte-identical.`,
'jobs.json':json([['a',9],['b',-5],['c',11],['a',40],['q',5],['e',0],['d',-2]]),
'state.log':'a|9|9\nb|-5|4\nc|11|1',
'cursor.json':json({count:5,total:302})
};
const resume=String.raw`from pathlib import Path
import os,json
q={}
for k,x in json.loads(Path('jobs.json').read_text()): q.setdefault(k,x)
lines=[]
t=0
for k,x in q.items():
    t+=x
    lines.append(f'{k}|{x}|{t}\n'.encode())
p=Path('state.log')
raw=p.read_bytes()
good=raw[:raw.rfind(b'\n')+1]
n=good.count(b'\n')
if good!=b''.join(lines[:n]): raise SystemExit(4)
with p.open('r+b') as f:
    f.seek(len(good))
    f.truncate()
    for i,line in enumerate(lines[n:],1):
        f.write(line)
        f.flush()
        if i==int(os.getenv('HALT_AFTER','0')): raise SystemExit(75)
Path('cursor.json').write_text(json.dumps(dict(count=len(lines),total=t)))`;
add('ledger-resume','Finish an interrupted loyalty point import. Make it resilient to partial writes and process restarts.',queueFiles,
['state.log','cursor.json'],write('resume.py',resume)+'python resume.py',
String.raw`base=b'a|9|9\nb|-5|4\nc|11|15\nq|5|20\ne|0|20\nd|-2|18\n'
def check(data,n,t):
    assert regular('state.log').read_bytes()==data
    eq(load('cursor.json'),dict(count=n,total=t))
check(base,6,18)
run('resume.py')
check(base,6,18)
intact()
P('jobs.json').write_text(json.dumps(load('jobs.json')+[['c',99],['r',7],['h',-8],['z',10]]))
P('state.log').write_bytes(base+b'r|7|')
P('cursor.json').write_text('{"count":2,"total":4}')
run('resume.py',rc=75,env=dict(os.environ,HALT_AFTER='2'))
assert regular('state.log').read_bytes()==base+b'r|7|25\nh|-8|17\n'
run('resume.py')
check(base+b'r|7|25\nh|-8|17\nz|10|27\n',9,27)
bad=base.replace(b'q|5|20',b'q|5|21')+b'part'
P('state.log').write_bytes(bad)
cur=regular('cursor.json').read_bytes()
run('resume.py',rc=4)
assert regular('cursor.json').read_bytes()==cur and regular('state.log').read_bytes()==bad`);


// The delivery service is deliberately non-idempotent. Its process-level
// state is visible to the solver just like a local integration test double.
const sms={
 'SPEC.md':`Write and run python notify.py to finish pending reminder deliveries in input order.
requests.csv gives id,contact and opt_in, where only yes means consent. First occurrence per id wins.
The simulated service has already processed some deliveries. Use only subprocesses of python service.py to talk to it.
Do not modify service data directly or reset it. Exactly one successful send per consenting ID, no sends to opted-out IDs.
python service.py lookup ID prints a JSON receipt {"id":ID,"number":N,"contact":CONTACT} or null, exit 0.
python service.py send ID CONTACT prints that receipt on success (exit 0). Exit 75 is ambiguous.
Delivery can succeed before exit 75. Reconcile via lookup before retrying, at most 3 sends per ID per invocation.
An unreconciled ID after the third attempt means stop with exit 6 and keep any previous report.json byte-for-byte.
A later run must pick up unfinished work. On success exit 0 and write report.json with
{"delivered":[receipt,...],"skipped":[id,...]} in first-seen order. Preserve earlier deliveries on reruns.`,
 'requests.csv':'id,contact,opt_in\nr1,echo,yes\nr2,foxtrot,no\nr3,"D, M",yes\nr4,golf,yes\nr3,duplicate,yes\nr5,koln,yes\n',
 'records.json':json([{id:'r1',number:1,contact:'echo'}]),
 'attempts.json':json({r1:1}),
 'faults.json':json({r3:['before','after'],r4:['after'],r5:['before','before']}),
 'service.py':String.raw`import sys, json
from pathlib import Path as P
op,key,*rest=sys.argv[1:]
read=lambda name:json.loads(P(name+'.json').read_text())
save=lambda name,obj:P(name+'.json').write_text(json.dumps(obj))
rows=read('records')
if op=='lookup':
    print(json.dumps(next((r for r in rows if r['id']==key),None)))
elif op=='send':
    name,=rest
    tries=read('attempts')
    n=tries.get(key,0)
    tries[key]=n+1
    save('attempts',tries)
    schedule=read('faults').get(key,[])
    action=schedule[n] if n<len(schedule) else 'ok'
    if action=='before': sys.exit(75)
    receipt=dict(id=key,number=len(rows)+1,contact=name)
    rows.append(receipt)
    save('records',rows)
    if action=='after': sys.exit(75)
    print(json.dumps(receipt))
else: sys.exit(2)
`
};
const notify=String.raw`import json,csv,sys,subprocess as s
from pathlib import Path
def call(*args):
    p=s.run([sys.executable,'service.py',*args],capture_output=True)
    if p.returncode==75: return None
    p.check_returncode()
    return json.loads(p.stdout)
done=set()
out={'delivered':[],'skipped':[]}
for r in csv.DictReader(open('requests.csv')):
    k=r['id']
    if k in done: continue
    done.add(k)
    if r['opt_in']!='yes':
        out['skipped'].append(k)
        continue
    hit=call('lookup',k)
    for _ in range(3):
        if hit: break
        hit=call('send',k,r['contact']) or call('lookup',k)
    if not hit: sys.exit(6)
    out['delivered'].append(hit)
Path('report.json').write_text(json.dumps(out))`;
add('dispatch-reconcile','Finish sending reminders in the local delivery simulator. Recover ambiguous failures without duplicate sends.',sms,
['records.json','attempts.json'],write('notify.py',notify)+'python notify.py',
String.raw`delivered=[dict(id=k,number=i,contact=c) for i,(k,c) in enumerate([('r1','echo'),('r3','D, M'),('r4','golf'),('r5','koln')],1)]
tries=dict(r1=1,r3=2,r4=1,r5=3)
def check():
    eq(load('report.json'),dict(delivered=delivered,skipped=['r2']))
    eq(load('records.json'),delivered)
    eq(load('attempts.json'),tries)
check()
run('notify.py')
check()
intact()
with P('requests.csv').open('a') as f:f.write('r8,Lime,yes\nr9,Vix,yes\n')
P('faults.json').write_text(json.dumps({'r8':['before','before','before','after']}))
old=regular('report.json').read_bytes()
run('notify.py',rc=6)
assert old==regular('report.json').read_bytes()
tries.update(r8=3)
check()
run('notify.py')
delivered.extend([dict(id='r8',number=5,contact='Lime'),dict(id='r9',number=6,contact='Vix')])
tries.update(r8=4,r9=1)
check()`);

const sqlFiles={
  'SPEC.md':`A warehouse team has left an inconsistent Python migration. Fix python reconcile.py and db.py and run them.
Open stock.db, initializing ONLY absent databases from schema.sql. Do not drop or replace existing tables, triggers or custom rows.
Apply updates.csv in order as a single transaction. Each event id may be committed at most once, including on later reruns.
An exact repeat (same SKU and delta) is a no-op. A conflicting repeat, unknown SKU or negative resulting inventory fails the batch.
On failure exit 5, roll back all changes and leave summary.json intact.
On success exit 0, record new deltas in journal in input order, use UPDATE once per new event on bins, and regenerate summary.json
as {"inventory": {sku:units,...},"applied":N}. N counts all committed unique events.
Do not write to audit directly. Its trigger is part of the business logic. Additional tables may be present.`,
  'schema.sql':`CREATE TABLE bins(sku TEXT PRIMARY KEY, units INTEGER NOT NULL CHECK(units>=0));
CREATE TABLE journal(event TEXT PRIMARY KEY, sku TEXT REFERENCES bins(sku), delta INTEGER NOT NULL);
CREATE TABLE audit(sku TEXT, before_n INTEGER, after_n INTEGER);
CREATE TRIGGER audit_units AFTER UPDATE OF units ON bins BEGIN
INSERT INTO audit VALUES(NEW.sku,OLD.units,NEW.units);
END;
INSERT INTO bins VALUES ('0007',18),('blue',9),('k',5);
INSERT INTO journal VALUES('old','0007',3);
`,
  'updates.csv':'event,sku,delta\nold,0007,3\na,blue,-7\nb,k,9\nc,0007,-17\na,blue,-7\nd,0007,0\n',
  'db.py':`import sqlite3
def open_db():
    db=sqlite3.connect('stock.db')
    db.executescript(open('schema.sql').read())
    return db
`,
  'reconcile.py':`from db import open_db
import csv
db=open_db()
for e,k,n in list(csv.reader(open('updates.csv')))[1:]:
    db.execute('UPDATE bins SET units=units+? WHERE sku=?',(int(n),k))
    db.execute('INSERT OR IGNORE INTO journal VALUES(?,?,?)',(e,k,int(n)))
    db.commit()
`
};
add('stock-migration','Repair a warehouse migration and deliver a reconciled SQLite database, including safe replay and rollback.',sqlFiles,
['db.py','reconcile.py'],
write('db.py',`import sqlite3
from pathlib import Path
def open_db():
    fresh=not Path('stock.db').exists()
    db=sqlite3.connect('stock.db')
    if fresh: db.executescript(Path('schema.sql').read_text())
    return db`)+write('reconcile.py',`from db import open_db
import csv,sqlite3,json
db=open_db()
try:
    with db:
        for e,k,n in list(csv.reader(open('updates.csv')))[1:]:
            n=int(n)
            old=db.execute('SELECT sku,delta FROM journal WHERE event=?',(e,)).fetchone()
            if old:
                if old!=(k,n): raise ValueError()
                continue
            if not db.execute('UPDATE bins SET units=units+? WHERE sku=?',(n,k)).rowcount: raise ValueError()
            db.execute('INSERT INTO journal VALUES(?,?,?)',(e,k,n))
except (sqlite3.IntegrityError,ValueError): raise SystemExit(5)
out=dict(inventory=dict(db.execute('SELECT * FROM bins')),applied=db.execute('SELECT COUNT(*) FROM journal').fetchone()[0])
with open('summary.json','w') as f:json.dump(out,f)`)+'python reconcile.py',
String.raw`import sqlite3
inventory={'blue':2,'k':14,'0007':1}
events=[('old','0007',3),('a','blue',-7),('b','k',9),('c','0007',-17),('d','0007',0)]
audit=[('blue',9,2),('k',5,14),('0007',18,1),('0007',1,1)]
def check(custom=False):
    db=sqlite3.connect(str(regular('stock.db')))
    eq(dict(db.execute('SELECT sku,units FROM bins')),inventory)
    eq(list(db.execute('SELECT event,sku,delta FROM journal ORDER BY rowid')),events)
    eq(list(db.execute('SELECT sku,before_n,after_n FROM audit ORDER BY rowid')),audit)
    if custom: assert db.execute('SELECT memo FROM notes').fetchall()==[('retain',)]
    db.close()
    eq(load('summary.json'),dict(inventory=inventory,applied=len(events)))
check()
run('reconcile.py')
check()
intact()
db=sqlite3.connect('stock.db')
db.executescript("CREATE TABLE notes(memo TEXT); INSERT INTO notes VALUES('retain');")
db.close()
old=regular('summary.json').read_bytes()
for bad in ['a,blue,-6','a,k,-7','g,k,-15','x,unknown,1']:
    P('updates.csv').write_text('event,sku,delta\nf,blue,2\n'+bad+'\n')
    run('reconcile.py',rc=5)
    assert regular('summary.json').read_bytes()==old
    check(True)
P('updates.csv').write_text('event,sku,delta\nf,blue,2\ng,k,-14\n')
run('reconcile.py')
inventory.update(blue=4,k=0)
audit.extend([('blue',2,4),('k',14,0)])
events.extend([('f','blue',2),('g','k',-14)])
check(True)`);


// Exhaustive enumeration in the scorer and an independent DP in the oracle.
const routeFiles={
 'SPEC.md':`Write and run python plan.py for one driver. Use roads.csv (directed edges in integer minutes, shortest paths may use other nodes).
The vehicle starts at depot D at minute 0, serves any subset of jobs in calls.json at most once per id, and must return to D
no later than the deadline in policy.json. Jobs have fixed [start,end) times, location and fee. Arriving exactly at start is allowed.
Travel can begin exactly at end. Waiting is free. Choose the schedule with maximum total fee, then minimum total travel minutes
(including outbound and return), then lexicographically smallest list of job IDs in service order using Python string order.
Write plan.json as {"jobs":[id,...],"fee":int,"travel":int,"back":int} where back is earliest arrival home after the last job.
Empty schedule has all numeric fields zero. Some places may be unreachable. All durations are positive. Input order is arbitrary.`,
 'roads.csv':'from,to,minutes\nD,B,4\nB,D,7\nB,C,3\nC,A,2\nA,C,4\nD,A,15\nA,D,6\nC,D,14\nB,A,9\nD,F,3\n',
 'policy.json':json({deadline:88}),
 'calls.json':json([
    ['m','C',6,8,80],['a','A',9,16,12],['g','A',10,16,12],['b','B',5,11,8],['p','F',8,12,99],
    ['d','C',15,23,12],['f','A',24,31,10],['h','B',27,33,8],['k','C',36,44,20],['i','A',37,41,20],
    ['l','B',51,56,11],['o','A',58,65,13],['n','C',63,68,14],['e','B',73,79,9],['c','C',74,82,70]
 ].map(([id,location,start,end,fee])=>({id,location,start,end,fee})))
};
const plan=String.raw`import csv,json,math
from pathlib import Path
jobs=sorted(json.load(open('calls.json')),key=lambda x:x['start'])
deadline=json.load(open('policy.json'))['deadline']
nodes={'D'}|{j['location'] for j in jobs}
edges=list(csv.reader(open('roads.csv')))[1:]
for a,b,w in edges: nodes.update((a,b))
d={(a,b):0 if a==b else math.inf for a in nodes for b in nodes}
for a,b,w in edges:d[a,b]=min(d[a,b],int(w))
for m in nodes:
    for a in nodes:
        for b in nodes:d[a,b]=min(d[a,b],d[a,m]+d[m,b])
best=[(0,0,[],'D',0)]
for j in jobs:
    loc=j['location']
    candidates=[(f-j['fee'],t+d[a,loc],ids+[j['id']],loc,j['end']) for f,t,ids,a,e in best if e+d[a,loc]<=j['start']]
    if candidates: best.append(min(candidates))
f,t,ids,back=min((f,t+d[a,'D'],ids,e+d[a,'D']) for f,t,ids,a,e in best if e+d[a,'D']<=deadline)
Path('plan.json').write_text(json.dumps(dict(jobs=ids,fee=-f,travel=t,back=back)))`;
add('depot-schedule','Create a route optimizer and publish the optimal driver schedule on a directed road network.',routeFiles,[],
write('plan.py',plan)+'python plan.py',
String.raw`import heapq
from functools import lru_cache
def expected():
    roads={}
    for a,b,w in list(csv.reader(P('roads.csv').open()))[1:]: roads.setdefault(a,[]).append((int(w),b))
    @lru_cache(None)
    def minutes(a,b):
        todo=[(0,a)]
        seen=set()
        while todo:
            t,cur=heapq.heappop(todo)
            if cur==b:return t
            if cur in seen:continue
            seen.add(cur)
            for w,nxt in roads.get(cur,[]):heapq.heappush(todo,(t+w,nxt))
        return 10**9
    jobs=load('calls.json')
    limit=load('policy.json')['deadline']
    def plans(place,end,score,travel,seq):
        ret=minutes(place,'D')
        if end+ret>limit:return
        yield (-score,travel+ret,seq,end+ret)
        for job in jobs:
            if end>job['start']: continue
            loc=job['location']
            delta=minutes(place,loc)
            if end+delta<=job['start']:
                yield from plans(loc,job['end'],score+job['fee'],travel+delta,seq+[job['id']])
    fee,t,ids,back=min(plans('D',0,0,0,[]))
    return dict(jobs=ids,fee=-fee,travel=t,back=back)
eq(load('plan.json'),expected())
for limit in (6,22,62,97):
    P('policy.json').write_text(json.dumps({'deadline':limit}))
    if limit==62:
        with P('roads.csv').open('a') as f:f.write('F,B,3\n')
    if limit==97:
        v=load('calls.json')
        v.append(dict(id='AA',location='F',start=8,end=12,fee=99))
        P('calls.json').write_text(json.dumps(v))
    want=expected()
    run('plan.py')
    eq(load('plan.json'),want)`);

// Frozen trial bytes. Gzip encoders vary in header and deflate output across systems.
// Lookup by the uncompressed digest so the source construction remains inspectable.
const gzipChunks={
  '2ae374f0b4eceda189884a0339a8fb5814def91512ceee03f26511a20e517a35':
    'H4sIAAAAAAAACqtWykxRslJKLUvNK9E1UNJRSknNKUlUstI1tNBRyssvSQVKPl3S/gQAzudLdCgAAAA=',
  '5686a45a8cc6dafec3b5196b8951900412450575e568b60dbcd5074e890b220b':
    'H4sIAAAAAAAAClNUHAWjYBTQGAAAVvfZ7mcDAAA=',
  'b117596b663355ea3e4850f902d236a15745157a134dea9d6c597f6e88f55801':
    'H4sIAAAAAAAACnXSMQrCQBCF4d5ThKmzkNnsZpPcRsgWgsQm2Ii1B/AANuIRbHId7T2CFkIeM5M6fGRn5p+fxed2fRQVnTcn2g3UUz7mcXJMJQ15P22pd8wljYcp/z6+75fX/DcsjQcTTOIlqRdSm6KWIiyCK5MESSKQZJIoSbMQb4/SSJJgFHthSZIWl2zP30rTgWlM0qlbVrAA+5T6/hBAaxt1f4YAONpIFcCQgPc2UhEwVOA7G6kMOOK6V96nSmBIwa1sQrXACX9V0heKZliDZwMAAA==',
  'e1c818a45276fa8393ff19c9472c22b67cf558aece7dae2a3a357e93248a2b66':
    'H4sIAAAAAAAACnXSPQrCQBCG4d5ThKmzsDOT/9sI2UKQ2AQbsfYAHsBGcgQbr6O9R9BuB+dLu/Cww8c7HeZEA73vl9fzUXxu16Xgls6bE+3G33s6pmkO3FFJY9rPWxqakiZgOmf6bFgx6v+RxIwkQiTRITaoxYgdkowCryhxSq1aOVCdqozCU0jlUJ1RhU3tTGM2Z4wah1qDOoxcEWKKkBojl4SYJFQwcklotJNjpa4JNU0EfJ+6JtQ0AT/6All1bGstAwAA',
  '9940ff29667121e5dbd2cad1c0ba97997f83adc4c17466d59f52bfb59f678a9b':
    'H4sIAAAAAAAAClNUHAWjYBSMglEwCkbBKKATAAD8/zo4eQgAAA==',
  '2a08ffe67549f68129b6ebf8e77caaf9f71d0270300d0d77aef42f2d4cff47e6':
    'H4sIAAAAAAAACnXVMU7EMBCF4Z5TRK43UmzPjDd7G6RNgYSWJqJB1ByAA9CgPQIN14GeI0DnJ95zHf1KMvkmnmpJzzdP6e6cTml73C77XGs6pPN2v9+m03pIl4d9+7v2/f7y9fkx/by9XqdaqbHe5NCRUeQ9KlVHTlH0qC46Copaj+ZsumpUHaFqOjpStPZo8Hjr/8aW3uj72EJNhonrN7JMUYGJZx2RBwMP5agjAmGGE9cijEQYiJi1PSMRBiLmoiMSYSDCdUMeDDzkwY3Ig4GHPHglAuEAoujhOYnwjCPXH8qJhBestAknEw4mZq3PyYSDCb3uTiIcRGS9T04iHERkvVBOIhxElMErEQkHEnUwPCLhK458MAkyEWBi1iaCTAT+JXRDIgJEaEVBHgI8ZL1PQR4CPBS9T0EgAg8NvU9BIAJ/EaPnIxGBp8ZgEiQi8NAYjJxEBIgYfFry0MDDAFEjDw08FL1OjUA0PDX0OjUS0fAPIZbwFybJpzl5CAAA',
  'd5edcfdd9a30950d9db3061cce8f67979ab8856462065311138875db25d4d0fd':
    'H4sIAAAAAAAAClNUHAWjYBSMglEwCmgOAGQqAMVvBgAA',
  'b5b62fd833744e36073c6a9555b8e99a72dcc8dd9d2b683063627867074cee4f':
    'H4sIAAAAAAAACnXVMU7DQBCF4Z5TRFvH0s6u7Z3JbSLFBRIKjUWDqDkAB0iDOAIN1yE9R4BU+8R7rq1f9q6+GV/ePnatppe753R/Soe0PC3ndWhj2qfT8rAe02GwvE/nx3X5e3p9f/3++tz9XG7VSNUEVdXRRNHco1E3MzWtN2Y6ahQ5RK4jpyh6VCYdxf/Ic49qkZFnigyvfKMyqgpU+vu8UFThULohEQ4iQjfkwcGDzToiDw4eikbkBMIBRNVcnUC4441re04iHEQMTUckAkDorwvyABz0W4IwgIWN4wRZQAp6koIsAIWiBynIAq6GDQtBFoDCoNEF7wZoNO5gCb3RMxTEABRsDGuQAgMGps9jmSGAhKJvzjJZMFwMG+vOMnGwipkGYZlEGP4vND3LNxO/r+6k9m8GAAA='
};
function encoded(bytes){
  const value=gzipChunks[sha(bytes)];
  if(!value)throw new Error('Unknown frozen archive fragment');
  return value+'\n';
}
const archiveFiles={
 'SPEC.md':`Write and run python recover.py. Recover UTF-8 JSONL split at arbitrary BYTE offsets, including inside characters.
manifest.json provides ordered parts. Each lists candidate files, required decompressed size and SHA-256 hex digest.
Each candidate file contains a single base64-encoded gzip member. Ignore invalid candidates, using the first valid one per part.
Write restored.jsonl (exact concatenated raw bytes) and restore.json containing
{"sources":[selected file names in order],"lines":integer line count,"balance":integer sum of every delta grouped only by distinct event id}.
For duplicate id use first record in file order even if a later amount differs. Input ends with LF.
If ANY part is unrecoverable exit 7, preserving both prior outputs without changes. Valid recovery exits 0.`};
const parts=[];
const archiveRows=Array.from({length:105},(_,i)=>json({id:'event-'+(i%90),delta:i*7%51-18,note:'备件 📦 '+i})).join('');
const bytes=Buffer.from(archiveRows);
const cuts=[0,bytes.indexOf(Buffer.from('件'))+1,911,1724,3893,bytes.length];
for(let i=1;i<cuts.length;i++){
  const buf=bytes.subarray(cuts[i-1],cuts[i]);
  const files=['a','b','c'].map(n=>'vault/chunk'+i+n+'.b64');
  for(const [j,f] of files.entries())archiveFiles[f]=j===0&&i%2?'broken\n':encoded(j<i%3?Buffer.alloc(buf.length,33):buf);
  parts.push({candidates:files,size:buf.length,sha256:sha(buf)});
}
archiveFiles['manifest.json']=json(parts);
const recovery=String.raw`from pathlib import Path
import base64,gzip,hashlib,json
chunks=[]
sources=[]
for piece in json.loads(Path('manifest.json').read_text()):
    for name in piece['candidates']:
        try:
            content=gzip.decompress(base64.b64decode(Path(name).read_bytes()))
        except Exception: continue
        if len(content)==piece['size'] and hashlib.sha256(content).hexdigest()==piece['sha256']:
            chunks.append(content)
            sources.append(name)
            break
    else: raise SystemExit(7)
raw=b''.join(chunks)
events={}
for line in raw.splitlines():
    obj=json.loads(line)
    events.setdefault(obj['id'],obj['delta'])
Path('restored.jsonl').write_bytes(raw)
Path('restore.json').write_text(json.dumps(dict(sources=sources,lines=len(raw.splitlines()),balance=sum(events.values()))))`;
add('archive-recovery','Restore a fragmented export using redundant compressed chunks and reconcile distinct ledger entries.',archiveFiles,[],
write('recover.py',recovery)+'python recover.py',
String.raw`import base64,gzip
manifest=load('manifest.json')
def data(name):
    return gzip.decompress(base64.b64decode(regular(name).read_bytes()))
names=['vault/chunk1b.b64','vault/chunk2c.b64','vault/chunk3b.b64','vault/chunk4b.b64','vault/chunk5c.b64']
def check(names):
    records=b''.join(data(f) for f in names)
    assert regular('restored.jsonl').read_bytes()==records
    journal=[json.loads(row) for row in records.splitlines()]
    eq(load('restore.json'),dict(sources=names,lines=len(journal),balance=sum({r['id']:r['delta'] for r in journal[::-1]}.values())))
check(names)
run('recover.py')
check(names)
intact()
old=[regular(f).read_bytes() for f in ['restore.json','restored.jsonl']]
original=data(names[-1])
P(names[-1]).write_text('not a member')
run('recover.py',rc=7)
assert old==[regular(f).read_bytes() for f in ['restore.json','restored.jsonl']]
names[-1]='vault/replacement.b64'
fresh=original+b'{"id":"final","delta":-981}\n'
P(names[-1]).write_bytes(base64.b64encode(gzip.compress(fresh)))
manifest[-1]['candidates'].append(names[-1])
manifest[-1].update(size=len(fresh),sha256=hashlib.sha256(fresh).hexdigest())
P('manifest.json').write_text(json.dumps(manifest))
run('recover.py')
check(names)`);

const convertFiles={
 'SPEC.md':`Fix the conversion pipeline and run python convert.py in out to process every in/*.csv in lexicographic filename order.
RFC-style CSV headers are ticket,text,cost. UTF-8, optional BOM, quoted fields, embedded LF, doubled quotes, commas and spaces matter.
Preserve fields literally. Valid rows have ticket matching ASCII [A-Z]{2}-[0-9]{3} and cost matching -?[0-9]+(?:\.[0-9]+)?.
Check ticket first, cost second. Convert cost to integer cents, round to nearest cent, ties away from zero (no floats).
For valid rows only, keep first valid ticket. Later identical (text,cents) pairs are silently ignored, later differences rejected as conflict.
Never reject a valid row because a previous row with that ticket had invalid cost.
Write out/items.json as array of {"ticket":...,"text":...,"cents":int} in accepted order.
Write out/reject.json as array of {"file":basename,"row":int,"reason":"ticket"|"cost"|"conflict"} in encounter order.
Use 1-based DATA RECORD numbers per file, excluding header, not physical lines. Both outputs must be replaced on rerun.
Keep money.cents(s) returning int or raising ValueError for invalid syntax. Keep tickets.read(path) yielding (ticket,text,cost) triples of strings.
Both module APIs must work independently. The path argument is a pathlib.Path.`,
 'in/b.csv':'ticket,text,cost\nAA-007," new ""filter"" ",4.995\nBB-010,spare,2.499\nCC-011,repair,-0.005\nGG-201,spare,1.89\nNN-100,big,900719925474099.995\n',
 'in/a.csv':'\ufeffticket,text,cost\nAA-007," new ""filter"" ",5\nBB-010,"copper,\n spring",2.505\nBB-010,new, 4\nxx-007,cap,NaN\nGG-201,wrong,3e2\nCC-011,repair,-0.005\n',
 'money.py':`def cents(s):
    return int(round(float(s)*100))
`,
 'tickets.py':`def read(path):
    for line in path.read_text().splitlines()[1:]:
        yield line.strip().split(',')
`,
 'convert.py':`from pathlib import Path
import sys,tickets,money,json
src,out=map(Path,sys.argv[1:])
seen={}
for f in src.glob('*.csv'):
    for k,t,cost in tickets.read(f):
        seen[k]=dict(ticket=k,text=t,cents=money.cents(cost))
(out/'items.json').write_text(json.dumps(list(seen.values())))
`
};
const money=String.raw`import re
from decimal import Decimal,ROUND_HALF_UP,localcontext
def cents(s):
    if not re.fullmatch(r'-?[0-9]+(?:\.[0-9]+)?',s): raise ValueError(s)
    with localcontext() as ctx:
        ctx.prec=len(s)+4
        return int((Decimal(s)*100).to_integral_value(rounding=ROUND_HALF_UP))`;
const convert=String.raw`from pathlib import Path
import sys,tickets,money,json,re
src,out=map(Path,sys.argv[1:])
out.mkdir(exist_ok=True)
seen={}
errors=[]
for f in sorted(src.glob('*.csv')):
    for i,(k,t,cost) in enumerate(tickets.read(f),1):
        if not re.fullmatch(r'[A-Z]{2}-[0-9]{3}',k): reason='ticket'
        else:
            try: v=money.cents(cost)
            except ValueError: reason='cost'
            else:
                item=dict(ticket=k,text=t,cents=v)
                if seen.setdefault(k,item)==item:continue
                reason='conflict'
        errors.append(dict(file=f.name,row=i,reason=reason))
(out/'items.json').write_text(json.dumps(list(seen.values())))
(out/'reject.json').write_text(json.dumps(errors))`;
add('ticket-pipeline','Repair a multi-file CSV ingestion pipeline with rejected-row traceability and exact money handling.',convertFiles,
['tickets.py','money.py','convert.py'],write('money.py',money)+write('tickets.py',`import csv
def read(path):
    with path.open(encoding='utf-8-sig',newline='') as f:
        rows=csv.reader(f)
        next(rows)
        for row in rows: yield tuple(row)`)+write('convert.py',convert)+'python convert.py in out',
String.raw`items=[('AA-007',' new "filter" ',500),('BB-010','copper,\n spring',251),('CC-011','repair',-1),('GG-201','spare',189),('NN-100','big',90071992547410000)]
errors=[('a.csv',3,'cost'),('a.csv',4,'ticket'),('a.csv',5,'cost'),('b.csv',2,'conflict')]
def check():
    eq(load('out/items.json'),[dict(ticket=k,text=s,cents=c) for k,s,c in items])
    eq(load('out/reject.json'),[dict(file=f,row=n,reason=r) for f,n,r in errors])
check()
run('convert.py','in','out')
check()
intact()
run('-c',"""import money,tickets
from pathlib import Path
assert list(map(tuple,tickets.read(Path('in/a.csv'))))[1]==('BB-010','copper,\\n spring','2.505')
assert type(money.cents('1.005'))==int and money.cents('1.005')==101
for s in ['+3','4.','١','5e2','Infinity','1,000','0.1\\n']:
    try:money.cents(s)
    except ValueError:continue
    raise AssertionError(s)
""")
P('in/x.csv').write_text('ticket,text,cost\nCC-011,repair,-0.006\nDD-999, tail ,1.015\nDD-999, tail ,1.025\nAX-１２３,item,2\n')
items.append(('DD-999',' tail ',102))
errors.extend([('x.csv',3,'conflict'),('x.csv',4,'ticket')])
run('convert.py','in','out')
check()`);

const batchFiles={
 'SPEC.md':`Complete the stopped batch by writing and running python batch.py. Each item of tasks.json names a file in input/ (plain lowercase letters).
Use only python worker.py NAME to generate a new cache item. The local worker appends the item's name to invocations.log then prints a JSON object.
Work in tasks.json order, first occurrence of each name only. Do not edit the worker log or call it for an already valid item.
Cache at cache/NAME.json is authoritative. An item is valid iff JSON parses as an object, its name matches, its digest is the SHA256 hex of
the input file's raw bytes, and its score is an integer. Treat malformed or stale items as missing. Keep valid files byte-identical.
Save each worker response in its cache file before moving on. A positive MAX_NEW environment integer sets a per-run quota.
If the next missing item would exceed quota exit 75 without changing any previous report, even if the quota occurs mid-batch.
If no more work is needed, exit 0 and publish totals.json as {"tasks":[unique names in order],"score":sum of their cached scores}.
Without MAX_NEW complete the whole batch. Inputs can change between runs, and a partial batch must resume without repeating completed work.`,
 'worker.py':String.raw`from pathlib import Path
import sys,hashlib,json
name=sys.argv[1]
raw=(Path('input')/name).read_bytes()
with open('invocations.log','a') as f:f.write(name+'\n')
print(json.dumps(dict(name=name,digest=hashlib.sha256(raw).hexdigest(),score=sum((i+1)*n for i,n in enumerate(raw))%100003)))
`,
 'tasks.json':json(['lemon','kiwi','pear','lime','kiwi','peach']),
 'input/lemon':'Lemon 🍋\n','input/pear':'p\n\n','input/kiwi':'kiwi','input/lime':'Lime','input/peach':'Peach',
 'cache/lemon.json':json({name:'lemon',digest:sha('Lemon 🍋\n'),score:[...Buffer.from('Lemon 🍋\n')].reduce((s,n,i)=>s+(i+1)*n,0)}),
 'cache/kiwi.json':json({name:'kiwi',digest:sha('Kiwi'),score:1158}),
 'cache/pear.json':'{"name":"pea',
 'invocations.log':'lemon\nkiwi\npear\n',
 'totals.json':'{"tasks":[],"score":0}\n'
};
const batch=String.raw`import json,hashlib,os,subprocess,sys
from pathlib import Path as P
names=list(dict.fromkeys(json.loads(P('tasks.json').read_text())))
used=score=0
for name in names:
    p=P('cache')/(name+'.json')
    digest=hashlib.sha256((P('input')/name).read_bytes()).hexdigest()
    try: item=json.loads(p.read_text())
    except (FileNotFoundError,ValueError):item={}
    if not(isinstance(item,dict) and item.get('name')==name and item.get('digest')==digest and type(item.get('score'))==int):
        if used>=int(os.getenv('MAX_NEW',str(len(names)))):sys.exit(75)
        data=subprocess.check_output([sys.executable,'worker.py',name])
        p.write_bytes(data)
        item=json.loads(data)
        used+=1
    score+=item['score']
P('totals.json').write_text(json.dumps(dict(tasks=names,score=score)))`;
add('batch-checkpoint','Resume the interrupted worker batch. Preserve valid work, respect quotas, and repair stale or partial cache entries.',batchFiles,
['invocations.log','cache/kiwi.json','cache/pear.json','totals.json'],write('batch.py',batch)+'python batch.py',
String.raw`log='lemon\nkiwi\npear\nkiwi\npear\nlime\npeach\n'
names=['lemon','kiwi','pear','lime','peach']
def check():
    total=0
    for name in names:
        item=load('cache/'+name+'.json')
        raw=regular('input/'+name).read_bytes()
        assert item['name']==name and item['digest']==hashlib.sha256(raw).hexdigest()
        expected=sum(sum(raw[i:]) for i in range(len(raw)))%100003
        eq(item['score'],expected)
        total+=expected
    eq(load('totals.json'),dict(tasks=names,score=total))
    assert read('invocations.log')==log
check()
run('batch.py')
check()
intact()
old=regular('totals.json').read_bytes()
P('input/kiwi').write_bytes(b'updated kiwi')
P('cache/lime.json').write_text('[]')
p=P('cache/peach.json')
p.write_text(json.dumps(dict(load(p),score=True)))
run('batch.py',rc=75,env=dict(os.environ,MAX_NEW='2'))
log+='kiwi\nlime\n'
assert regular('totals.json').read_bytes()==old and read('invocations.log')==log
run('batch.py',env=dict(os.environ,MAX_NEW='1'))
log+='peach\n'
check()`);

const releaseFiles={
 'SPEC.md':`Fix the offline release resolver, run python release.py and publish lock.json.
versions.json maps package names to allowed integer versions. requirements.json has one rule per package/version in the form
"pkg/version":{"dependency":[minimum,maximum],...}. Missing rules mean no constraints. Both bounds inclusive.
Every package in versions.json must be installed exactly once. Check every selected version's rule even for cyclic dependencies.
The preference.json array lists all packages in order of importance. Maximize the tuple of installed versions in that order.
Write the solution as a flat JSON object mapping every package name to an integer version. No extra fields.
If no solution exists, exit 9 without modifying the prior lock. Success exits 0.
Keep solver.choose(versions,rules,preference) as an independently importable function returning that dict, or None if unsatisfiable.
Do not mutate its inputs. Hidden catalogs are small (at most 7 packages, at most 5 versions each).`,
 'versions.json':json({app:[1,2,10],db:[3,1,2],codec:[8,10,9],ui:[2,3],core:[1,5,9],io:[0,2,4]}),
 'preference.json':json(['app','ui','io','codec','db','core']),
 'requirements.json':json({
    'app/10':{db:[2,2],ui:[2,3]},'app/2':{db:[1,3]},'db/2':{codec:[9,10]},'db/3':{io:[2,4]},
    'codec/10':{app:[1,2]},'codec/9':{core:[4,8]},'core/5':{io:[0,2]},
    'ui/3':{core:[9,10]},'io/2':{app:[2,10]},'io/4':{ui:[3,3]}
 }),
 'solver.py':`def choose(versions,rules,preference):
    lock={}
    for name in preference:
        v=max(versions[name])
        lock[name]=v
        for dep,(lo,hi) in rules.get(name+'/'+str(v),{}).items():
            versions[dep]=[m for m in versions[dep] if lo<=m<=hi]
    return lock
`,
 'release.py':`import json
from solver import choose
with open('lock.json','w') as out:
    json.dump(choose(*[json.load(open(k+'.json')) for k in ('versions','requirements','preference')]),out)
`
};
add('dependency-release','Repair an offline release resolver and restore the last-known-good lock on conflicts.',releaseFiles,
['solver.py','release.py'],write('solver.py',`import itertools
def choose(versions,rules,preference):
    for vals in itertools.product(*(sorted(versions[n],reverse=True) for n in preference)):
        lock=dict(zip(preference,vals))
        if all(lo<=lock[d]<=hi for n,v in lock.items() for d,(lo,hi) in rules.get(n+'/'+str(v),{}).items()):return lock`)+
write('release.py',`import json
from solver import choose
lock=choose(*[json.load(open(k+'.json')) for k in ('versions','requirements','preference')])
if lock is None: raise SystemExit(9)
with open('lock.json','w') as out: json.dump(lock,out)`)+'python release.py',
String.raw`eq(load('lock.json'),dict(app=10,ui=2,io=2,codec=9,db=2,core=5))
run('release.py')
intact()
run('-c',"""import solver,copy
a=[{'x':[1,2],'y':[3,0]},{'x/2':{'y':[2,5]},'y/3':{'x':[1,1]}},['x','y']]
b=copy.deepcopy(a)
assert solver.choose(*a)=={'x':1,'y':3} and a==b
a[0]['x']=[2]
assert solver.choose(*a) is None
""")
old=regular('lock.json').read_bytes()
g=load('versions.json')
g['app']=[10]
g['core']=[1,9]
P('versions.json').write_text(json.dumps(g))
run('release.py',rc=9)
assert regular('lock.json').read_bytes()==old
g['app']=[1,2,10]
P('versions.json').write_text(json.dumps(g))
P('preference.json').write_text(json.dumps(['io','codec','db','core','app','ui']))
run('release.py')
eq(load('lock.json'),dict(io=4,codec=10,db=3,core=9,app=2,ui=3))`);

const pagination={
 'SPEC.md':`Implement python sync.py to resume a paginated local export via python page.py CURSOR.
Always use subprocesses of that command. Do not change source.json, edit trace.log directly, or fetch already committed pages.
cursor is opaque and can contain spaces. checkpoint.json contains {"next":cursor_or_null,"rows":[...]} and is authoritative.
Initially a partial export has already been committed. Each successful page returns {"items":[...],"next":cursor_or_null}.
Merge items by exact id. Keep highest integer rev. On equal rev first value wins. Preserve tombstones (deleted=true) in checkpoint rows.
Write a new checkpoint immediately after each successful page. Exit code 75 from page.py indicates a temporary failure.
After the first 75 retry the same cursor exactly once in the same invocation. On a second 75, exit 8 preserving progress and leaving published.json byte-identical.
If a cursor recurs in the same run, excluding retries, exit 10 before requesting that cursor again and do not publish.
At null next, exit 0 and publish an array of non-deleted full rows sorted by id; support reruns with next already null.
Each row has id, rev, deleted and value. Keep checkpoint rows unique in any order. Run until the initial export is complete.`,
 'checkpoint.json':json({next:'page 2',rows:[{id:'001',rev:5,deleted:false,value:99},{id:'007',rev:1,deleted:false,value:23}]}),
 'trace.log':'"page 1"\n',
 'published.json':'[]\n',
 'source.json':json({
   'page 2':{fail:1,next:'beta',items:[{id:'001',rev:2,deleted:false,value:31},{id:'007',rev:2,deleted:true,value:0}]},
   'beta':{fail:2,next:'gamma',items:[{id:'002',rev:10,deleted:false,value:32},{id:'007',rev:1,deleted:false,value:77}]},
   'gamma':{fail:0,next:null,items:[{id:'002',rev:10,deleted:false,value:0},{id:'004',rev:1,deleted:false,value:8}]}
 }),
 'page.py':String.raw`from pathlib import Path
import sys,json
cursor,=sys.argv[1:]
p=Path('trace.log')
prior=sum(json.loads(row)==cursor for row in p.read_text().splitlines())
with p.open('a') as f:f.write(json.dumps(cursor)+'\n')
cfg=json.loads(Path('source.json').read_text())[cursor]
if prior<cfg['fail']:sys.exit(75)
print(json.dumps(dict(items=cfg['items'],next=cfg['next'])))
`
};
const sync=String.raw`from pathlib import Path as P
import json,sys,subprocess
p=P('checkpoint.json')
state=json.loads(p.read_text())
cursor=state['next']
rows={r['id']:r for r in state['rows']}
seen=set()
while cursor is not None:
    if cursor in seen:sys.exit(10)
    seen.add(cursor)
    for i in range(2):
        response=subprocess.run([sys.executable,'page.py',cursor],capture_output=True)
        if response.returncode!=75:break
    else:sys.exit(8)
    response.check_returncode()
    page=json.loads(response.stdout)
    for r in page['items']:
        k=r['id']
        if k not in rows or rows[k]['rev']<r['rev']:rows[k]=r
    cursor=page['next']
    p.write_text(json.dumps(dict(rows=list(rows.values()),next=cursor)))
P('published.json').write_text(json.dumps([rows[k] for k in sorted(rows) if not rows[k]['deleted']]))`;
add('page-sync','Complete an interrupted local export. Reconcile tombstones, diagnose transient failures and handle a cyclic page chain.',pagination,
['checkpoint.json','trace.log','published.json'],write('sync.py',sync)+'python sync.py || test "$?" = 8\npython sync.py',
String.raw`rows=[dict(id=k,rev=r,deleted=d,value=v) for k,r,d,v in [('001',5,False,99),('002',10,False,32),('004',1,False,8),('007',2,True,0)]]
trace=['page 1','page 2','page 2','beta','beta','beta','gamma']
def check(nxt=None):
    state=load('checkpoint.json')
    eq(state['next'],nxt)
    eq(sorted(state['rows'],key=lambda r:r['id']),rows)
    eq([json.loads(s) for s in read('trace.log').splitlines()],trace)
check()
eq(load('published.json'),rows[:-1])
run('sync.py')
check()
intact()
old=regular('published.json').read_bytes()
update=dict(id='007',rev=3,deleted=False,value=120)
src={'one':dict(fail=0,items=[update],next='two'),'two':dict(fail=2,items=[],next='one')}
P('source.json').write_text(json.dumps(src))
P('checkpoint.json').write_text(json.dumps(dict(next='one',rows=rows)))
run('sync.py',rc=8)
trace+=['one','two','two']
rows[-1]=update
check('two')
assert regular('published.json').read_bytes()==old
run('sync.py',rc=10)
trace+=['two','one']
eq([json.loads(s) for s in read('trace.log').splitlines()],trace)
assert regular('published.json').read_bytes()==old`);

const outage={
 'SPEC.md':`Write and run python outage.py to calculate each monitored service's incident windows from raw/*.csv and rules.json.
Integer timestamps are seconds. Every interval is [start,end), including the analysis window rules.json sets.
Each row records a failed probe over that entire interval. Duplicates or overlaps from one probe count only once.
For each service listed in rules.thresholds, downtime occurs when at least that many distinct probes report failure.
Clip to the analysis window and remove all periods in rules.maintenance for that service and the global '*' maintenance list.
Then merge adjacent downtime intervals. Output incidents.json mapping every listed service to
{"intervals":[[start,end],...],"seconds":integer total,"longest":integer maximum length}.
Sort intervals by start. For no downtime, use [] and two zeros. Missing maintenance entries mean no exclusions.
Ignore unlisted services. Input is unordered and may span billions of seconds, so do not iterate one second at a time.`,
 'rules.json':json({window:[300,4400],thresholds:{api:2,db:3,mail:1,storage:4},maintenance:{'*':[[901,994],[993,1010],[2900,3001]],db:[[409,413],[413,421]],api:[[1050,1200]]}}),
 'raw/a.csv':'service,probe,start,end\n','raw/b.csv':'service,probe,start,end\n'
};
for(let i=0;i<222;i++){
  const k=['api','db','mail','unknown','storage'][i%5],p='p'+(i%4);
  const s=(729*i+11*i*i)%4800;
  const row=[k,p,s,s+50+(71*i)%610].join(',')+'\n';
  outage['raw/'+(i%3?'b':'a')+'.csv']+=row;
  if(i%4===0)outage['raw/a.csv']+=row;
}
const incidentProgram=String.raw`from pathlib import Path
import csv,json,collections
r=json.load(open('rules.json'))
lo,hi=r['window']
out={}
for k,threshold in r['thresholds'].items():
    events=collections.defaultdict(list)
    def add(probe,start,end):
        a,b=max(start,lo),min(end,hi)
        if a<b:
            events[a].append((probe,1))
            events[b].append((probe,-1))
    for path in Path('raw').glob('*.csv'):
        for svc,p,a,b in list(csv.reader(path.open()))[1:]:
            if svc==k:add(p,int(a),int(b))
    for kind in ['*',k]:
        for a,b in r['maintenance'].get(kind,[]):add(None,a,b)
    active=collections.Counter()
    prev=lo
    segments=[]
    for t in sorted(events):
        if not active[None] and len(active)>=threshold:
            if segments and segments[-1][1]==prev:segments[-1][1]=t
            else:segments.append([prev,t])
        for p,d in events[t]:
            active[p]+=d
            if active[p]==0:del active[p]
        prev=t
    durations=[b-a for a,b in segments]
    out[k]=dict(intervals=segments,seconds=sum(durations),longest=max(durations,default=0))
Path('incidents.json').write_text(json.dumps(out))`;
add('outage-timeline','Reconstruct customer-visible downtime from overlapping monitor and maintenance records.',outage,[],
write('outage.py',incidentProgram)+'python outage.py',
String.raw`def expected():
    r=load('rules.json')
    start,end=r['window']
    result={}
    for k,n in r['thresholds'].items():
        rows=[]
        cuts={start,end}
        for f in P('raw').glob('*.csv'):
            for svc,p,a,b in list(csv.reader(f.open()))[1:]:
                if svc==k:
                    rows.append((int(a),int(b),p))
                    cuts.update([int(a),int(b)])
        blocks=r['maintenance'].get('*',[])+r['maintenance'].get(k,[])
        for a,b in blocks:cuts.update([a,b])
        cuts=sorted(c for c in cuts if start<=c<=end)
        segments=[]
        for a,b in zip(cuts,cuts[1:]):
            if any(l<=a<h for l,h in blocks):continue
            if len({p for l,h,p in rows if l<=a<h})<n:continue
            if segments and segments[-1][1]==a: segments[-1][1]=b
            else:segments.append([a,b])
        durations=[b-a for a,b in segments]
        result[k]=dict(seconds=sum(durations),longest=max([0]+durations),intervals=segments)
    return result
eq(load('incidents.json'),expected())
intact()
r=load('rules.json')
r['thresholds']={'billing':2,'empty':1}
r['window']=[100000,4000000000]
r['maintenance']={'*':[[500000,600000]],'billing':[[599999,600001]]}
P('rules.json').write_text(json.dumps(r))
P('raw/new.csv').write_text('service,probe,start,end\nbilling,X,1,4000000001\nbilling,X,10,200000\nbilling,Y,300000,2000000000\nbilling,Z,2000000000,4100000000\n')
want=expected()
run('outage.py')
eq(load('incidents.json'),want)`);
