"""Extract explicit file views and single-file literal searches, without executing actions."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
import shlex
from urllib.request import urlopen
from searches import action_rows

HERE = Path(__file__).parent
RUNS = {
    'gpt': '20260219_mini-v2.0.0_gpt-5-2-codex',
    'gemini': '20260226_mini-v2.0.0_gemini-3-pro-high',
}
FILE = r'((?:/testbed/|\./)?[\w./-]+\.py)'
RANGE = r"""sed -n ['"]?([1-9]\d{0,6})(?:,(\$|[1-9]\d{0,6}))?p['"]?"""


def source(folder, value):
    name = value.removeprefix('/testbed/').removeprefix('./')
    if (not re.fullmatch(r'[\w./-]{1,480}\.py', name) or '..' in name or
            {'', '.'} & set(name.split('/'))):
        return
    file = folder / name
    if file.is_file() and not file.is_symlink() and file.resolve().is_relative_to(folder):
        return name


def literal(line, folder):
    if not line.startswith('grep '):
        return
    line = re.sub(r' \| head(?: -(?:n\s*)?\d+)?$', '', line)
    try:
        args = shlex.split(line)[1:]
    except ValueError:
        return
    flags = [a for a in args if a.startswith('-')]
    vals = [a for a in args if not a.startswith('-')]
    if any(not re.fullmatch(r'-(?:[nriRFHIhE]+|-)', f) for f in flags) or len(vals) != 2:
        return
    pattern, path = vals
    mode = ''.join(flags)
    if not re.fullmatch(r'[ -~]{1,96}', pattern) or ('F' not in mode and re.search(r'[.$*^\\[\]]', pattern)):
        return
    if 'E' in mode and 'F' not in mode and re.search(r'[()|?+{}]', pattern):
        return
    file = source(folder, path)
    if file:
        return ['grep_search', dict(path=file, pattern=pattern, caseSensitive='i' not in mode)]


def translate(line, folder):
    line = line.removeprefix('cd /testbed && ').strip()
    if line.startswith('grep '):
        return literal(line, folder)
    # Reconstruct the source window without shell formatting or line numbers.
    direct = re.fullmatch(RANGE + r'\s+' + FILE, line)
    pipe = re.fullmatch(r'(?:cat(?: -[nb]+)?|nl(?: -ba)?)\s+' + FILE + r'\s*\|\s*' + RANGE, line)
    basic = re.fullmatch(r'(?:cat(?: -[nb]+)?|nl(?: -ba)?)\s+' + FILE, line)
    head = re.fullmatch(r'head(?: -(?:n\s*)?([1-9]\d{0,6}))?\s+' + FILE, line)
    if direct or pipe:
        a, b, value = direct.groups() if direct else (pipe[2], pipe[3], pipe[1])
        start, end = int(a), None if b == '$' else int(b or a)
    elif basic:
        start, end, value = 1, None, basic[1]
    elif head:
        start, end, value = 1, int(head[1] or 10), head[2]
    else:
        return
    file = source(folder, value)
    if not file or (end is not None and end < start):
        return
    return ['read_file', dict(path=file, startLine=start, **({'endLine': end} if end else {}))]


def recorded_actions(messages, run):
    # The Gemini release serializes tool responses as Chat Completions
    # tool_call_id/content rather than Responses call_id/output. Keep exact
    # call matching, the adjacent message and the original output check.
    if run == RUNS['gemini']:
        messages = [
            {**msg, 'call_id': msg.get('tool_call_id'), 'output': msg.get('content') or ''}
            if msg.get('role') == 'tool' else msg for msg in messages
        ]
    yield from action_rows(messages)


def prepare(row, root, output, run):
    key = row['id']
    assert re.fullmatch(r'[\w.-]+-\d+', key)
    folder = root / key
    assert folder.is_dir() and folder.resolve() == folder
    manifest = json.loads((root / (key + '.json')).read_bytes())
    assert manifest['sha256'] == row['archiveSHA256']
    assert manifest['url'] == 'https://codeload.github.com/' + row['repo'] + '/tar.gz/' + row['commit']
    dest = output / (key + '.json')
    if dest.exists():
        return
    url = f'https://swe-bench-submissions.s3.amazonaws.com/bash-only/{run}/trajs/{key}/{key}.traj.json'
    with urlopen(url, timeout=90) as response:
        blob = response.read(24_000_001)
    assert len(blob) <= 24_000_000
    data = json.loads(blob)
    assert data['instance_id'] == key and data['trajectory_format'] == 'mini-swe-agent-1.1'
    steps = [[n, *call] for n, cmd, out in recorded_actions(data['messages'], run)
             if out and (call := translate(cmd, folder))]
    record = dict(id=key, run=run, sha=sha256(blob).hexdigest(), steps=steps)
    with dest.open('x', encoding='utf8') as f:
        json.dump(record, f, separators=(',', ':'))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('snapshots', type=Path)
    p.add_argument('agent', choices=RUNS)
    p.add_argument('split', choices=['dev', 'held'])
    args = p.parse_args()
    folder = Path('mini-' + args.agent + '-' + args.split).resolve()
    assert not folder.is_relative_to(HERE.resolve().parents[1])
    folder.mkdir(exist_ok=True)
    rows = (json.loads((HERE / 'remaining.json').read_bytes()) if args.split == 'held'
            else json.loads((HERE.parent / 'swe-views.json').read_bytes())['cases']
            + json.loads((HERE / 'selection.json').read_bytes()))
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda r: prepare(r, args.snapshots.resolve(), folder, RUNS[args.agent]), rows))
    print(args.agent, args.split, len(rows))


if __name__ == '__main__':
    main()
