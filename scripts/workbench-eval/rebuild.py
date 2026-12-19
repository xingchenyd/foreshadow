"""Render completed paired runs offline. No model calls. Run in a prepared tasks19/."""
import argparse
import hashlib
import itertools
import json
from pathlib import Path
import tempfile

from boundaries import child, read_local, validate_answers, workspace
from live import office, retail

MODELS = {'codex': 'gpt-6.3-astra', 'agy': 'gemini-4-neon-xhigh'}
CASES = ['T0', 'T11', 'G1', 'G8']


def sha(data):
    return hashlib.sha256(data).hexdigest()


def inventory(directory):
    return {f.name: sha(read_local(directory, f.name)) for f in sorted(directory.iterdir())
            if f.name != 'audit.json'}


def replay(log_root, products, provider, case, arm, iteration):
    name = f'{case}-{arm}-{iteration}'
    folder = child(log_root, provider)
    record = name + '.json'
    if not folder.is_dir() or not child(folder, record).exists():
        return 'missing'
    raw = read_local(folder, record, 2_000_000)
    log = json.loads(raw.decode('utf-8-sig'))
    if log.get('done') is not True:
        return 'incomplete'
    if (log.get('id'), log.get('arm'), log.get('rep'), log.get('model')) != (case, arm, iteration, MODELS[provider]):
        raise ValueError(f'Unexpected run metadata for {provider}/{name}')
    validate_answers(log.get('answers'), case)
    target = child(products, f'{provider}-{name}')
    run = retail if case.startswith('T') else office
    with tempfile.TemporaryDirectory(dir=products, prefix='.stage-') as temp:
        stage = Path(temp) / 'output'
        stage.mkdir()
        scored = run(case, log['answers'], stage)
        if not scored['done'] or scored['pass'] is not log['pass'] or scored['checks'] != log['checks']:
            raise ValueError(f'Changed checks for {provider}/{name}')
        receipt = {'logSHA256': sha(raw), **scored}
        if target.exists():
            old = json.loads(read_local(target, 'audit.json', 32_000))
            if old.pop('files') != inventory(target) or old != receipt:
                raise ValueError(f'Existing files changed in {target.name}. Keep them and use another --products name.')
        else:
            receipt['files'] = inventory(stage)
            with (stage / 'audit.json').open('x', encoding='utf8') as f:
                json.dump(receipt, f, indent=2)
            stage.rename(target)
    return 'passed' if scored['pass'] else 'failed_checks'


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--partial', action='store_true', help='Allow missing or in-progress logs')
    p.add_argument('--products', default='products', help='Output child directory inside adjacent bench19')
    opt = p.parse_args()
    here = workspace()
    if here.name != 'tasks19':
        p.error('Expected a dedicated tasks19 directory next to bench19')
    logs = child(here.parent, 'bench19')
    if not logs.is_dir() or opt.products in MODELS:
        p.error('Missing bench19 or invalid --products name')
    dest = child(logs, opt.products)
    dest.mkdir(exist_ok=True)
    counts = dict(passed=0, failed_checks=0, missing=0, incomplete=0)
    for args in itertools.product(MODELS, CASES, ('off', 'on'), (1, 2)):
        result = replay(logs, dest, *args)
        counts[result] += 1
        print(*args, result)
    print(json.dumps(counts))
    if not opt.partial and counts['missing'] + counts['incomplete']:
        p.error('Incomplete matrix. Re-run after remaining conditions finish or specify --partial.')


if __name__ == '__main__':
    main()
