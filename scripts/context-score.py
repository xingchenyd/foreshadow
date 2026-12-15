"""Recount published Workspace trials. Python 3.10+, no model requests."""
import csv, json, math, sys
from pathlib import Path
from collections import defaultdict

def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))

def import_runs(folder):
    gold=load(folder/'labels.json')
    for run in ['controlA','controlB','mixed','short']:
        for line in (folder/(run+'.jsonl')).read_text(encoding='utf8').splitlines():
            r=json.loads(line)
            if run=='mixed' and r['id'][0]=='S' and r['arm']=='policy':
                r['arm']='pilot'
            r['expected']=gold[r['id']][r['turn']-1]
            yield r

def check(rows):
    previous={}
    seen=set()
    groups=defaultdict(list)
    for r in rows:
        key=(r['id'],r['arm'])
        turn=r['turn']
        assert (key,turn) not in seen
        assert r['valid'] and r['samples'] and r['input']==r['cached']+r['uncached']
        assert r['total']==r['input']+r['output'] and not r['tools']
        assert turn==1+len(groups[key])
        prev=previous.get(key,{})
        for k,v in r['delta'].items():
            assert v>=0 and r['now'][k]-prev.get(k,0)==v
        for k,t in zip(['input','cached','output','total'],['inputTokens','cachedInputTokens','outputTokens','totalTokens']):
            assert r[k]==r['delta'][t]
        previous[key]=r['now']
        seen.add((key,turn))
        actual=r['answer'].strip()
        gold=r['expected']
        if key[0][0]=='F':
            try:
                r['pass']=math.isclose(float(actual.rstrip('%'))/(100 if actual.endswith('%') else 1), gold,abs_tol=1e-5,rel_tol=1e-4)
            except ValueError:
                r['pass']=False
        else:
            r['pass']=actual.upper()==gold
        groups[key].append(r)
    for name,arm in groups:
        count=4 if name[0]=='S' else 8 if name=='F384' else 7
        assert len(groups[name,arm])==count
        assert [x['expected'] for x in groups[name,arm]]==[x['expected'] for x in groups[name,'regular']]
        if name[0]=='F':
            assert [x['promptSHA'] for x in groups[name,arm]]==[x['promptSHA'] for x in groups[name,'regular']]
    needed={(x,a) for x in ['F384','F12','F121','S27','S11','S36','S40'] for a in ['regular','policy']}
    assert needed<=set(groups)
    assert not set(groups)-needed-{('S27','pilot'),('S11','pilot')}

def stats(rs):
    v={k:sum(x[k] for x in rs) for k in ('pass','uncached','cached','output','total','ms')}
    cold=sum(x['cached'] for x in rs if x['turn']==1)
    v['n']=len(rs)
    v['initialCache']=cold
    v['credits']=round((v['uncached']+.05*v['cached']+5*v['output'])/5000,6)
    # Sensitivity only: reprice all first-turn cached inputs as fresh inputs.
    v['coldStartEstimate']=round(v['credits']+.95*cold/5000,6)
    return v

def summarize(rows):
    slices={'SCBench':['S27','S11','S36','S40'],'calibration':['S27','S11'],
            'heldOut':['S36','S40'],'ConvFinQA':['F384','F12','F121']}
    for group,ids in slices.items():
        for arm in ['regular','policy']+(['pilot'] if group=='calibration' else []):
            data=[x for x in rows if x['arm']==arm and x['id'] in ids]
            if not data:continue
            assert len(data)==(22 if group=='ConvFinQA' else 4*len(ids))
            yield {'group':group,'arm':arm,**stats(data)}

if __name__=='__main__':
    published=Path(__file__).resolve().parents[1]/'docs'/'context-workspace.json'
    rows=list(import_runs(Path(sys.argv[1]))) if len(sys.argv)>1 else load(published)['rows']
    check(rows)
    totals=list(summarize(rows))
    print(*totals,sep='\n')
    print('unique turns',len(rows),stats(rows))
    # Questions in a conversation share a prefix. Inspect paired sources as well.
    for source in ('S27', 'S11', 'S36', 'S40', 'F384', 'F12', 'F121'):
        regular, policy = (stats([r for r in rows if r['id'] == source and r['arm'] == arm])
                           for arm in ('regular', 'policy'))
        print(source, {key: (regular[key], policy[key])
                       for key in ('pass', 'total', 'ms', 'coldStartEstimate')},
              'saved_ms', regular['ms'] - policy['ms'])
    if len(sys.argv)>1:
        path=Path(sys.argv[1])
        for name,records in [('summary',totals),('turns',[{k:x[k] for k in ('id','arm','turn','ms','total','cached','uncached','output','answer','expected','pass','promptSHA')} for x in rows])]:
            with (path/(name+'.csv')).open('w',newline='',encoding='utf-8-sig') as f:
                w=csv.DictWriter(f,fieldnames=list(records[0]))
                w.writeheader()
                w.writerows(records)
        report={'model':'gpt-6.3-astra','effort':'xhigh','speed':'standard','cli':'0.177.1','summary':totals,'rows':rows}
        (path/'context-workspace.json').write_text(json.dumps(report,ensure_ascii=False,indent=1)+'\n',encoding='utf-8')
    else:
        assert totals==load(published)['summary']
