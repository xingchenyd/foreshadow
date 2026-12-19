"""Rebuild the bounded source-only search workload. Never run code from these projects."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
import io
import json
import re
import tarfile
from urllib.request import urlopen

import searches

HERE = Path(__file__).resolve().parent
SUFFIXES = ('.java', '.kt', '.go', '.c', '.cc', '.cpp', '.h', '.hh', '.hpp', '.rs',
            '.rb', '.php', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.py')
SAFE = re.compile(r'[\w-][\w.-]*')
RESERVED = re.compile(r'(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)', re.I)


def page_rows():
    for start in (0, 100, 200):
        page = json.loads(searches.get(searches.DATA + f'&offset={start}&length=100'))
        assert page['num_rows_total'] == 300
        for entry in page['rows']:
            row = entry['row']
            yield dict(id=row['instance_id'], repo=row['repo'], commit=row['base_commit'])


def select(rows, traces):
    assert len(rows) == len({row['id'] for row in rows}) == 300
    selected = {}
    for row in sorted(rows, key=lambda r: sha256(('fs-scan1/' + r['id']).encode()).digest()):
        key = row['id']
        assert re.fullmatch(r'[\w.-]+__[\w.-]+-[0-9]+', key)
        if searches.group(key) != 'held' or row['repo'] in selected:
            continue
        trace = json.loads((traces / (key + '.json')).read_bytes())
        assert trace['id'] == key
        # Preserve recorded order. Only plain printable strings enter the literal matcher.
        events = [e['grep'] for e in trace['events'] if 'grep' in e]
        queries = [x['pattern'] for x in events if not x['isRegex'] and re.fullmatch('[ -~]{1,96}', x['pattern'])]
        if queries:
            selected[row['repo']] = dict(id=key, repo=row['repo'], commit=row['commit'],
                                         trace=trace['traceSHA256'], queries=queries)
    assert len(selected) == 40 and sum(len(x['queries']) for x in selected.values()) == 233
    return sorted(selected.values(), key=lambda row: row['repo'])


def extract(row, folder):
    key, repo, commit = row['id'], row['repo'], row['commit']
    assert re.fullmatch(r'[\w-][\w.-]*/[\w-][\w.-]*', repo)
    assert re.fullmatch(r'[0-9a-f]{40}', commit) and re.fullmatch(r'[\w.-]+__[\w.-]+-[0-9]+', key)
    with urlopen(f'https://codeload.github.com/{repo}/tar.gz/{commit}', timeout=140) as response:
        data = response.read(80_000_001)
    if len(data) > 80_000_000:
        return dict(**row, excluded='archive')
    files = {}
    seen = set()
    size = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tf:
        for member in tf:
            if not member.isfile() or not member.name.endswith(SUFFIXES) or member.size > 512 * 1024:
                continue
            parts = member.name.split('/')[1:]
            if not parts or any(not SAFE.fullmatch(p) or RESERVED.match(p) or p.endswith('.') for p in parts):
                continue
            name = '/'.join(parts)
            if len(name) > 162 or name.casefold() in seen:
                continue
            seen.add(name.casefold())
            size += member.size
            if size > 64 * 1024 * 1024 or len(files) >= 16_384:
                return dict(**row, excluded='sources')
            files[name] = tf.extractfile(member).read()
    if not files:
        return dict(**row, excluded='empty')
    root = folder / key
    root.mkdir()
    signature = sha256()
    for name, body in sorted(files.items()):
        target = root / name
        assert target.resolve().is_relative_to(root)
        target.parent.mkdir(exist_ok=True, parents=True)
        with target.open('xb') as f:
            f.write(body)
        signature.update(name.encode() + b'\0' + sha256(body).digest())
    return dict(**row, sha256=signature.hexdigest(), files=len(files), size=size)


def create(rows, folder):
    def prepare(row):
        index = folder / (row['id'] + '.json')
        if index.exists():
            item = json.loads(index.read_bytes())
            assert all(item[k] == v for k, v in row.items())
            return item
        item = extract(row, folder)
        with index.open('x', encoding='utf8') as out:
            json.dump(item, out, separators=(',', ':'))
        print(row['id'], item.get('files', item.get('excluded')), len(item['queries']), flush=True)
        return item

    with ThreadPoolExecutor(3) as pool:
        manifest = list(pool.map(prepare, rows))
    with (folder / 'scans.json').open('x', encoding='utf8', newline='\n') as out:
        json.dump(manifest, out, separators=(',', ':'))
        out.write('\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path, help='A new directory outside the checkout')
    options = parser.parse_args()
    output = options.folder.resolve()
    assert not output.is_relative_to(HERE.parents[1])
    output.mkdir()
    create(select(list(page_rows()), Path('search-held')), output)
