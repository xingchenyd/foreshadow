"""Offline grading of predicted, single-file edits on SWE-bench Verified test containers.

No mounts, credentials, host commands supplied by a model, or network in a test.
Run from the prepared bench directory. Pull the exact image before using it.
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time

CONFIG = json.loads(Path(__file__).with_name('selection.json').read_bytes())
ADDITIONAL = json.loads(Path(__file__).with_name('repairs.json').read_bytes())
CASES = {'W' + entry['id'].rsplit('-', 1)[1]: entry for entry in CONFIG['repair'] + ADDITIONAL}


# Some public regression IDs stop at the first space inside a pytest
# parameter. Restore the *exact* node IDs from the unmodified test image.
# Do not use substring matching or count a test twice.
_SETUP = 'testing/test_unittest.py::test_setup_inheritance_skipping[test_setup_skip'
_FITS = 'astropy/io/fits/tests/test_header.py::TestHeaderFunctions::'
FULL_IDS = {
    _FITS + 'test_tofile[home_is_data,': _FITS + 'test_tofile[home_is_data, pathlib]',
    _FITS + 'test_totxtfile[home_is_data,': _FITS + 'test_totxtfile[home_is_data, pathlib]',
    _SETUP + '.py-1': _SETUP + '.py-1 skipped]',
    _SETUP + '_class.py-1': _SETUP + '_class.py-1 skipped]',
    _SETUP + '_module.py-1': _SETUP + '_module.py-1 error]',
}


def regression_ids(values):
    restored = {FULL_IDS.get(label, label) for label in values}
    assert len(restored) == len(values)
    return restored


def digest(data):
    return hashlib.sha256(data).hexdigest()


def edits(raw, source, target=None):
    text = source.decode()
    trimmed = re.sub(r'(^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$)', '', raw.strip())
    proposal = json.loads(trimmed)
    if target is not None and proposal['file'] != target:
        raise ValueError('Different source file selected')
    changes = proposal['edits']
    if not isinstance(changes, list) or not 1 <= len(changes) <= 3:
        raise ValueError('Invalid edit count')
    for change in changes:
        old, new = change['old'], change['new']
        if (not isinstance(old, str) or not old.strip() or text.count(old) != 1
                or not isinstance(new, str) or len(new) > 3000):
            raise ValueError('Unmatched or nonunique original')
        text = text.replace(old, new)
    if text.encode() == source:
        raise ValueError('Unchanged')
    return text.encode()


def evaluate(spec, src, test, new, regression, predicted):
    assert re.fullmatch('[A-Za-z0-9_./-]+[.]py', spec['file'])
    assert re.fullmatch('[A-Za-z0-9_./-]+[.]py', spec['suite'])
    assert re.fullmatch('swebench/sweb[.]eval[.]x86_64[.][a-z0-9_./-]+@sha256:[0-9a-f]{64}', spec['image'])
    command = """set -eu
cd /testbed
read -r patch
read -r body
printf '%s' "$patch" | base64 -d | git apply -
printf '%s' "$body" | base64 -d >""" + spec['file'] + """
export PATH="/opt/miniconda3/envs/testbed/bin:$PATH"
python -m pytest -rA -q --color=no """ + spec['suite']
    payload = base64.b64encode(test) + b'\n' + base64.b64encode(src) + b'\n'
    start = time.monotonic()
    result = subprocess.run(
        ['docker', 'run', '--pull=never', '--rm', '--network', 'none', '--cpus', '2', '--memory', '3g',
         '--pids-limit', '192', '--cap-drop=ALL', '--security-opt=no-new-privileges',
         '-i', spec['image'], 'bash', '-lc', command], input=payload, stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT, timeout=300)
    output = result.stdout.decode(errors='replace')
    passed = set(re.findall(r'^PASSED ([^\r\n]+)', output, re.M))
    # Preserve parameterized node IDs, including spaces.
    passed = {s.rstrip() for s in passed}
    if result.returncode in (125, 126, 127) or not passed and not predicted:
        raise RuntimeError(output[-1500:])
    info = dict(exit=result.returncode, new=len(new & passed), regression=len(regression & passed),
                expectedNew=len(new), expectedRegression=len(regression), applied=predicted,
                containerMs=round(1000*(time.monotonic() - start)))
    if not predicted and (info['new'] or info['regression'] < len(regression) or result.returncode != 1):
        missing = sorted(regression - passed)[:5]
        raise RuntimeError(f'Unexpected unmodified controls {info}, missing {missing}: ' + output[-1800:])
    if predicted and not passed and result.returncode not in (1, 2):
        raise RuntimeError(output[-1500:])
    info['pass'] = bool(predicted and result.returncode == 0 and new | regression <= passed)
    return info


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('case', choices=CASES)
    ap.add_argument('--control-only', action='store_true')
    opt = ap.parse_args()
    spec = CASES[opt.case]
    data = json.loads((Path('../grading') / (spec['id'] + '.json')).read_bytes())
    src = (Path('repairs') / spec['id'] / 'source.txt').read_bytes()
    test = data['test_patch'].encode()
    assert digest(src) == spec['source'] and digest(test) == spec['tests']
    assert digest((data['FAIL_TO_PASS'] + data['PASS_TO_PASS']).encode()) == spec['targets']
    new, regression = (set(json.loads(data[k])) for k in ('FAIL_TO_PASS', 'PASS_TO_PASS'))
    regression = regression_ids(regression)
    assert new and regression and not new & regression
    control = Path('control-' + opt.case + '.json')
    if not control.exists():
        baseline = evaluate(spec, src, test, new, regression, False)
        control.write_text(json.dumps(baseline))
        print('Before', baseline, flush=True)
    else:
        baseline = json.loads(control.read_bytes())
        assert baseline['new'] == 0 and baseline['exit'] == 1 and baseline['regression'] == len(regression)
    if opt.control_only:
        return
    for provider in CONFIG['model']:
        for p in sorted(Path(provider).glob(opt.case + '-*.json')):
            run = json.loads(p.read_bytes())
            if not run.get('done') or run['pass'] is not None:
                continue
            try:
                patch = edits(run['answers'][1], src, spec['file'] if run.get('navigation') else None)
            except (TypeError, KeyError, ValueError, UnicodeError):
                score = {'applied': False, 'pass': False}
            else:
                score = evaluate(spec, patch, test, new, regression, True)
            run['checks'] = score
            run['pass'] = score['pass']
            tmp = p.with_suffix('.graded')
            with tmp.open('x', encoding='utf8') as f:
                json.dump(run, f)
            tmp.replace(p)
            print(p, score, flush=True)


if __name__ == '__main__':
    main()
