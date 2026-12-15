"""Download public samples transiently. No account or model required."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen
from urllib.parse import quote
import hashlib, json, subprocess, tempfile

HERE = Path(__file__).resolve().parent
m = json.loads((HERE / 'sources.json').read_text(encoding='utf8'))

def fetch(url, digest=None):
    with urlopen(url, timeout=40) as response:
        data = response.read(6_000_001)
    if len(data) > 6_000_000 or (digest and hashlib.sha256(data).hexdigest() != digest):
        raise ValueError('Public fixture changed or exceeded limit')
    return data

def prepare(out):
    samples = []
    rows = json.loads(fetch('https://datasets-server.huggingface.co/rows?dataset=openai%2Fgdpval&config=default&split=train&offset=0&length=15'))['rows']
    for n, f in enumerate(m['files']):
        row = rows[f['i']]['row']
        if (row['task_id'] != f['task'] or row['reference_files'][f['j']] != f['ref']
                or hashlib.sha256(row['prompt'].encode()).hexdigest() != f['promptSha']):
            raise ValueError('Task changed')
        samples.append(('file' + str(n), 'https://huggingface.co/datasets/openai/gdpval/resolve/' + m['gdp'] + '/' + quote(f['ref']), f['sha']))
        (out / ('prompt' + str(n))).write_text(row['prompt'], encoding='utf8')
    for k in ('tasks','db'):
        samples.append((k, 'https://raw.githubusercontent.com/sierra-research/tau2-bench/' + m['tau'] + '/data/tau2/domains/retail/' + k + '.json', m['retail'][k]))
    def save(item):
        name, url, expected = item
        (out / name).write_bytes(fetch(url, expected))
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(save, samples))

with tempfile.TemporaryDirectory(dir=HERE, prefix='.foreshadow-fixtures-') as folder:
    prepare(Path(folder))
    subprocess.run(['node', 'score.cjs', folder], cwd=HERE, check=True)
