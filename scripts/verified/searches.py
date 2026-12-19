"""Extract recorded search responses. Never execute commands or checkout the projects."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
import shlex
from urllib.request import urlopen

RUN = '20260220_mini-v2.0.0_gpt-5-2-codex'
DATA = 'https://datasets-server.huggingface.co/rows?dataset=SWE-bench%2FSWE-bench_Multilingual&config=default&split=test'


def get(url):
    with urlopen(url, timeout=90) as response:
        return response.read(20_000_000)


def group(key):
    return 'dev' if sha256(('foreshadow-multi-dev/' + key).encode()).digest()[0] < 64 else 'held'


def list_keys():
    keys = []
    for i in (0, 100, 200):
        page = json.loads(get(DATA + f'&offset={i}&length=100'))
        assert page['num_rows_total'] == 300
        keys.extend(row['row']['instance_id'] for row in page['rows'])
    assert len(keys) == len(set(keys)) == 300
    return sorted(keys)


def action_rows(messages):
    # Keep single, successful action and output pairs. Count the next
    # decision only when it is an adjacent, independently issued command.
    for i, msg in enumerate(messages[:-1]):
        actions = msg.get('extra', {}).get('actions')
        if not actions or len(actions) != 1:
            continue
        command = actions[0].get('command')
        nxt = messages[i + 1]
        if not actions[0].get('tool_call_id') or actions[0]['tool_call_id'] != nxt.get('call_id'):
            continue
        extra = nxt.get('extra', {})
        raw = extra.get('raw_output')
        if (isinstance(command, str) and len(command) < 550 and '\n' not in command
                and extra.get('returncode') == 0 and isinstance(raw, str)):
            if 'grep ' in command and raw not in nxt.get('output', ''):
                continue
            yield i, command, raw[:12288]


def relative(f):
    f = f.removeprefix('/testbed/').removeprefix('./')
    if re.fullmatch(r'[\w@+.,/-]{1,512}', f) and not {'', '.', '..'} & set(f.split('/')):
        return f


def view(cmd):
    line = cmd.removeprefix('cd /testbed && ').strip()
    m = re.fullmatch(
        r"""(?:sed -n ['"]?[0-9$]+(?:,[0-9$]+)?p['"]?|cat(?: -[nb]+)?|head(?: -(?:n\s*)?\d+)?|"""
        r"""tail(?: -(?:n\s*)?\d+)?|nl(?: -ba)?)\s+([\w@+.,/-]+)(?:\s*\|\s*sed -n ['"]?\d+(?:,\d+)?p['"]?)?""",
        line)
    return relative(m[1]) if m else None


def search(cmd, raw):
    line = cmd.removeprefix('cd /testbed && ').strip()
    if not line.startswith("grep ") or not raw or len(raw) >= 12288:
        return
    cap = 17
    if '|' in line:
        m = re.fullmatch(r"(.+) \| head(?: -(?:n\s*)?(\d+))?", line)
        if not m:
            return
        line, cap = m[1], min(17, int(m[2] or 10))
    try:
        args = shlex.split(line)
    except ValueError:
        return
    flags = [a for a in args[1:] if a.startswith('-')]
    vals = [a for a in args[1:] if not a.startswith('-')]
    if not 1 <= len(vals) <= 3 or any(not re.fullmatch(r"-(?:[rRnFiE]+|-include=[*.\w-]+)", f) for f in flags):
        return
    opts = ''.join(f for f in flags if not f.startswith('--'))
    query = vals[0]
    if 'n' not in opts or not 0 < len(query) <= 96:
        return
    lines = raw.splitlines()
    if not 0 < len(lines) < cap:
        return
    out = []
    for text in lines:
        m = re.fullmatch(r'(?:(.+?):)?([1-9]\d{0,6}):(.*)', text)
        if not m:
            return
        f = m[1] or (vals[1] if len(vals) == 2 else None)
        if not f or not (file := relative(f)):
            return
        out.append(dict(file=file, lineNumber=int(m[2]), column=1, lineText=m[3][:512]))
    regex = 'F' not in opts and bool('E' in opts or set(query) & set('.^$*[]\\'))
    return dict(pattern=query, matches=out, isRegex=regex, isTruncated=False)


def project(items):
    events = []
    actions = {i: (cmd, text) for i, cmd, text in items}
    for index, (cmd, text) in actions.items():
        file = view(cmd)
        if file and text:
            events.append(dict(n=index, opened=file))
        else:
            grep = search(cmd, text)
            if not grep:
                continue
            following, output = actions.get(index + 2, ('', ''))
            target = view(following) if output else None
            events.append(dict(n=index, grep=grep, target=target))
    return events


def prepare(folder, key):
    assert re.fullmatch(r'[\w.-]+__[\w.-]+-[0-9]+', key)
    file = folder / (key + '.json')
    if file.exists():
        return
    raw = get(f'https://swe-bench-submissions.s3.amazonaws.com/multilingual/{RUN}/trajs/{key}/{key}.traj.json')
    trace = json.loads(raw)
    assert trace['instance_id'] == key and trace['trajectory_format'] == 'mini-swe-agent-1.1'
    data = dict(id=key, traceSHA256=sha256(raw).hexdigest(), events=project(action_rows(trace['messages'])))
    with file.open('x', encoding='utf8', newline='\n') as f:
        json.dump(data, f, separators=(',', ':'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('split', choices=['dev', 'held'])
    args = parser.parse_args()
    folder = Path('search-' + args.split).resolve()
    assert not folder.is_relative_to(Path(__file__).resolve().parents[2])
    folder.mkdir(exist_ok=True)
    rows = [k for k in list_keys() if group(k) == args.split]
    assert len(rows) == (64 if args.split == 'dev' else 236)
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda k: prepare(folder, k), rows))
    print(folder.name, len(rows))
