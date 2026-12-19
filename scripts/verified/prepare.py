"""Fetch only public task metadata, trajectories, and inert Python source snapshots.

Run outside the checkout. Installs no packages, builds no test projects.
"""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
import argparse
import importlib.util
import json
import re
from urllib.request import urlopen

HERE = Path(__file__).parent.resolve()
ORIGINAL = json.loads((HERE.parent / 'swe-views.json').read_bytes())
FIRST = json.loads((HERE / 'selection.json').read_bytes())
DATASET = 'https://datasets-server.huggingface.co/rows?dataset=princeton-nlp%2FSWE-bench_Verified&config=default&split=test'


def download(url):
    with urlopen(url, timeout=100) as r:
        data = r.read(110_000_001)
    if len(data) > 110_000_000:
        raise ValueError('Unexpected public response size')
    return data


def select(selected, remaining):
    data = {}
    for start in range(0, 500, 100):
        page = json.loads(download(f'{DATASET}&offset={start}&length=100'))
        assert page['num_rows_total'] == 500
        for item in page['rows']:
            row = item['row']
            key = row['instance_id']
            assert key not in data
            data[key] = row
    assert len(data) == 500
    skip = {r['id'] for r in ORIGINAL['cases']}
    order = lambda key: sha256(('foreshadow:v12:' + key).encode()).digest()
    keys = []
    for repo in sorted({r['repo'] for r in data.values()}):
        available = (k for k in data if k not in skip and data[k]['repo'] == repo)
        ranked = sorted(available, key=order)
        keys.extend(ranked[12:] if remaining else ranked[:12])
    assert keys == [x['id'] for x in selected] and not skip.intersection(keys)
    for r in selected:
        row = data[r['id']]
        assert row['repo'] == r['repo'] and row['base_commit'] == r['commit']
        assert sha256(row['problem_statement'].encode()).hexdigest() == r['questionSHA256']
    return {k: data[k]['problem_statement'] for k in keys}


def check(row, root):
    key = row['id']
    assert re.fullmatch(r'[\w.-]+-\d+', key)
    url = f"https://swe-bench-submissions.s3.amazonaws.com/verified/{ORIGINAL['run']}/trajs/{key}/{key}.traj"
    b = download(url)
    assert sha256(b).hexdigest() == row['trajectorySHA256']
    steps = json.loads(b)['trajectory']
    assert len(steps) == row['steps']
    found = []
    seen = 0
    for i, step in enumerate(steps, 1):
        action = step.get('action') or ''
        m = re.fullmatch(r'str_replace_editor[ \t]+view[ \t]+/testbed/([\w@+.,/-]+)'
                         r'(?:[ \t]+--view_range[ \t]+([1-9]\d*)[ \t]+(-1|[1-9]\d*))?', action.strip())
        if not m or set(m[1].split('/')).intersection({'', '.', '..'}):
            continue
        start, end = int(m[2] or 1), int(m[3] or -1)
        if end != -1 and end < start:
            continue
        head = "Here's the result of running " + chr(96) + "cat -n" + chr(96) + " on /testbed/" + m[1] + ':'
        if not (step.get('observation') or '').lstrip().startswith(head):
            continue
        seen += 1
        if not re.fullmatch(r'[\w./-]+\.py', m[1]) or '..' in m[1]:
            continue
        if root is None or (root / key / m[1]).is_file():
            found.append([i, m[1], start, end])
    assert seen == row['successfulViews']
    if root is None:
        assert all(x in found for x in row['reads'])
    else:
        assert found == row['reads'], key


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('output', type=Path, nargs='?', help='New folder. Omit for source and trace checks only.')
    ap.add_argument('--remaining', action='store_true', help='Verify the other 335 traces.')
    args = ap.parse_args()
    selected = json.loads((HERE / 'remaining.json').read_bytes()) if args.remaining else FIRST
    seeds = select(selected, args.remaining)
    folder = args.output.resolve() if args.output else None
    if folder:
        folder.mkdir(exist_ok=False)
        (folder / ('remaining-questions.json' if args.remaining else 'questions.json')).write_text(json.dumps(seeds), encoding='utf8')
        spec = importlib.util.spec_from_file_location('snapshots', HERE.parent / 'swe-snapshots.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with ThreadPoolExecutor(3) as pool:
            list(pool.map(lambda r: module.fetch(r, folder), selected))
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda r: check(r, folder), selected))
    print('Verified', len(selected), 'instances')


if __name__ == '__main__':
    main()
