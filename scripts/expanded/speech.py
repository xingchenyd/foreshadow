"""LongBench QMSum. Keep meeting text and reference summaries out of the repository."""
import argparse
import hashlib
import importlib.util
from importlib.metadata import version
import json
from pathlib import Path
import zipfile

from linked import check
from chinese import SCORER

SOURCE = 'e992f5157679b0c1ca281d0da19d1a8b3496117630ae639c9683ed3dab029113'
INPUT = 'dd9a22e1621d7fe2a807b7aeb775463e4d6cc4e59d1cb18b7b204330c0914505'


def prepare():
    with zipfile.ZipFile(check('data.zip')) as z:
        blob = z.read('data/qmsum.jsonl')
    assert hashlib.sha256(blob).hexdigest() == SOURCE
    rows = [json.loads(line) for line in blob.splitlines()]
    assert len(rows) == 200
    groups = {}
    for i, row in enumerate(rows):
        text = row['context']
        if 60000 <= len(text.encode('utf-16-le')) // 2 <= 400000:
            groups.setdefault(text, []).append(i)
    assert len(groups) == 14 and min(map(len, groups.values())) == 4
    data, labels = {}, {}
    for text, ids in groups.items():
        key = 'M' + str(ids[0])
        ids = ids[:4]
        data[key] = dict(text=text, indices=ids, questions=[rows[i]['input'] for i in ids])
        labels[key] = [rows[i]['answers'] for i in ids]
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf8')
    assert hashlib.sha256(raw).hexdigest() == INPUT
    path = Path('speech-input.json')
    if path.exists():
        assert path.read_bytes() == raw
    else:
        with path.open('xb') as f:
            f.write(raw)
    return labels


def scorer():
    path = Path('metrics.py')
    assert version('rouge') == '1.0.1'
    assert hashlib.sha256(path.read_bytes()).hexdigest() == SCORER
    spec = importlib.util.spec_from_file_location('longbench_metrics', path)
    metrics = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(metrics)
    assert metrics.rouge_score('a b c', 'a b c') > .999
    return metrics.rouge_score


def grade(labels, provider):
    score = scorer()
    for arm in ('off', 'rank', 'on'):
        scores = []
        for key, answers in labels.items():
            for rep in (1, 2):
                path = Path(provider, f'{key}-{arm}-{rep}.json')
                row = json.loads(path.read_text(encoding='utf8'))
                assert row['done'] and len(row['answers']) == len(answers)
                values = [max(score(reply, ref) for ref in gold)
                          for reply, gold in zip(row['answers'], answers)]
                assert all(0 <= v <= 1 for v in values)
                scores.extend(values)
                if 'f1' in row:
                    assert row['f1'] == values
                else:
                    row['f1'] = values
                    # The common run format uses exact checks. Never present
                    # a binary threshold as the score of a summary.
                    row['checks'] = [v == 1 for v in values]
                    row['pass'] = all(row['checks'])
                    tmp = path.with_suffix('.scored')
                    with tmp.open('x', encoding='utf8') as f:
                        json.dump(row, f)
                    tmp.replace(path)
        assert len(scores) == 112
        print(provider, arm, 'ROUGE-L', round(sum(scores)*100/len(scores), 3))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--grade', choices=['codex'])
    args = p.parse_args()
    assert not Path.cwd().is_relative_to(Path(__file__).resolve().parents[2])
    labels = prepare()
    scorer()
    print('Verified', len(labels), 'meetings.', sum(map(len, labels.values())), 'questions.')
    if args.grade:
        grade(labels, args.grade)
