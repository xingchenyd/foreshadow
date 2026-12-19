"""Prepare pinned, public inputs in a private directory outside this checkout."""
from pathlib import Path
import argparse
import hashlib
import json
import subprocess
import sys
from urllib.parse import quote
import zipfile

HERE = Path(__file__).resolve().parent
SCRIPTS = HERE.parent
CONFIG = json.loads((HERE / 'selection.json').read_bytes())
SETS = CONFIG['cases']
BASE = Path.cwd().resolve()
TASKS = BASE / 'tasks'
DATA = BASE / 'bench'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def save(p, data):
    if p.is_symlink():
        raise ValueError('Use a fresh scratch directory')
    if p.exists():
        if not p.is_file() or p.read_bytes() != data:
            raise ValueError('Refusing to overwrite ' + p.name)
        return
    p.parent.mkdir(exist_ok=True, parents=True)
    with p.open('xb') as file:
        file.write(data)


def fetch(url):
    return subprocess.run(['curl.exe' if sys.platform == 'win32' else 'curl',
                           '-fsSL', '--retry', '3', '--max-time', '600', url],
                          check=True, stdout=subprocess.PIPE).stdout


def ensure(p, url, sha):
    if p.is_symlink():
        raise ValueError('Linked file')
    data = p.read_bytes() if p.is_file() else fetch(url)
    if digest(data) != sha:
        raise ValueError('Source changed for ' + p.name)
    save(p, data)


def documents():
    ensure(DATA / 'conv.zip', 'https://raw.githubusercontent.com/czyssrs/ConvFinQA/cf3eed2d5984960bf06bb8145bcea5e80b0222a6/data.zip',
           'd764271fae60d81b62e6d58dfc481807ebc8cfbcd633811241723c4a2101072a')
    ensure(DATA / 'choice.jsonl', 'https://huggingface.co/datasets/microsoft/SCBench/resolve/283310bb8c5ba6909dd9a6b1be087d2937f76f6d/data/scbench_choice_eng.jsonl',
           '646aee28b3808ad19e66010be650dc13c454732e541d632862243549e41c2947')
    m = json.loads((SCRIPTS / 'longmem' / 's.json').read_bytes())
    ensure(DATA / 'longmem.json', m['url'], m['sha256'])
    prompts, labels = {}, {}
    docs = [json.loads(line) for line in (DATA / 'choice.jsonl').read_bytes().splitlines()]
    order = sorted(range(len(docs)), key=lambda i: len(docs[i]['context'].encode('utf-16-le')))
    assert [i for i in order if len(docs[i]['context'].encode('utf-16-le')) <= 800000] == SETS['S']
    for i in SETS['S']:
        key = 'S' + str(i)
        questions = docs[i]['multi_turns']
        prompts[key] = dict(context=docs[i]['context'], qs=[dict(input=q['input'], options=q['options']) for q in questions])
        labels[key] = ['ABCD'[q['options'].index(q['answer'])] for q in questions]
    with zipfile.ZipFile(DATA / 'conv.zip') as z:
        rows = json.loads(z.read('data/dev.json'))
    assert [i for i, r in enumerate(rows) if len(r['annotation']['dialogue_break']) >= 5][:6] == SETS['F']
    for i in SETS['F']:
        r = rows[i]
        key = 'F' + str(i)
        doc = '\n'.join(r['pre_text'] + [' | '.join(row) for row in r['table_ori']] + r['post_text'])
        prompts[key] = dict(context=doc, qs=r['annotation']['dialogue_break'])
        labels[key] = r['annotation']['exe_ans_list']
    assert all(len(p['qs']) == len(labels[k]) for k, p in prompts.items())
    for name, data in [('questions', prompts), ('expected', labels)]:
        save(DATA / ('expanded-' + name + '.json'), json.dumps(data, ensure_ascii=False).encode())


def environments():
    manifest = json.loads((SCRIPTS / 'workbench-eval' / 'sources.json').read_bytes())
    query = 'https://datasets-server.huggingface.co/rows?dataset=openai%2Fgdpval&config=default&split=train&offset=0&length=100'
    entries = None
    for spec in CONFIG['workbooks']:
        p = TASKS / ('prompt' + str(spec['i']))
        if not p.exists():
            if not entries:
                entries = json.loads(fetch(query))['rows']
            r = entries[spec['i']]['row']
            assert r['task_id'] == spec['task'] and r['reference_files'] == [spec['ref']]
            save(p, r['prompt'].encode())
        assert digest(p.read_bytes()) == spec['promptSha']
        url = 'https://huggingface.co/datasets/openai/gdpval/resolve/' + manifest['gdp'] + '/' + quote(spec['ref'])
        ensure(TASKS / ('file' + str(spec['i'])), url, spec['sha'])


def issues(extra=False):
    catalog = CONFIG['repair']
    root = DATA
    if extra:
        catalog = catalog + json.loads((HERE / 'repairs.json').read_bytes())
        root = BASE / 'anchors'
        if root.is_symlink() or root.resolve().parent != BASE:
            raise ValueError('Invalid staging root')
    spec = {r['id']: r for r in catalog}
    local = BASE / 'replay' / 'swe.json'
    if local.exists():
        rows = json.loads(local.read_bytes())
    else:
        rows = {}
        for i in range(0, 500, 100):
            url = ('https://datasets-server.huggingface.co/rows?dataset=princeton-nlp%2FSWE-bench_Verified'
                   f'&config=default&split=test&offset={i}&length=100')
            for result in json.loads(fetch(url))['rows']:
                r = result['row']
                if r['instance_id'] in spec:
                    rows[r['instance_id']] = r
    for key, meta in spec.items():
        row = rows[key]
        assert row['repo'] == meta['repo'] and row['base_commit'] == meta['base']
        issue = row['problem_statement'].encode()
        assert digest(issue) == meta['issue'] and digest(row['test_patch'].encode()) == meta['tests']
        assert digest((row['FAIL_TO_PASS'] + row['PASS_TO_PASS']).encode()) == meta['targets']
        prompt = root / 'repairs' / key
        save(prompt / 'issue.txt', issue)
        save(BASE / 'grading' / (key + '.json'), json.dumps({
            f: row[f] for f in ['test_patch', 'PASS_TO_PASS', 'FAIL_TO_PASS']
        }).encode())
        source = BASE / 'snapshots' / key / meta['file']
        if source.exists() and digest(source.read_bytes()) == meta['source']:
            save(prompt / 'source.txt', source.read_bytes())
        else:
            url = 'https://raw.githubusercontent.com/' + '/'.join([meta['repo'], meta['base'], meta['file']])
            ensure(prompt / 'source.txt', url, meta['source'])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cached', action='store_true', help='Reuse previously prepared pinned environment inputs')
    ap.add_argument('--source', action='store_true', help='Prepare only the eight additional source trials')
    opt = ap.parse_args()
    if BASE == BASE.parent or BASE.is_relative_to(SCRIPTS.parent) or (not opt.cached and any(BASE.iterdir())):
        raise ValueError('Use an empty private directory outside the checkout')
    if opt.source:
        issues(True)
        print('Additional source checks passed')
        return
    for p in (DATA, TASKS):
        if p.is_symlink() or p.resolve().parent != BASE:
            raise ValueError('Invalid staging root')
        p.mkdir(exist_ok=True)
    if not opt.cached:
        subprocess.run([sys.executable, '-X', 'utf8', str(SCRIPTS / 'workbench-eval' / 'live.py'), 'prepare'],
                       check=True, cwd=TASKS)
    documents()
    environments()
    issues()
    print('Public source checks passed')


if __name__ == '__main__':
    main()
