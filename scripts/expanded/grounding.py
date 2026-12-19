"""Prepare public evidence retrieval data outside the checkout. No model calls."""
import argparse
import io
import json
import tarfile
import zipfile
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen

SOURCES = {
    'qasper': ('https://qasper-dataset.s3.us-west-2.amazonaws.com/qasper-train-dev-v0.3.tgz',
               'a28fdf966db827bcee3d873107d6b6669864fb7ca8fbf73a192f5e39191bdb5a'),
    'dialogues': ('https://doc2dial.github.io/multidoc2dial/file/multidoc2dial.zip',
                  'f0c034c249663d7b3cb08b19cf2cc2c3d101372485be982621d4711931a1ce00')
}


def get(dataset):
    url, expected = SOURCES[dataset]
    local = Path(url.split('/')[-1])
    if not local.exists():
        with urlopen(url, timeout=120) as response:
            data = response.read(20_000_000)
        assert sha256(data).hexdigest() == expected
        with local.open('xb') as f:
            f.write(data)
    data = local.read_bytes()
    assert sha256(data).hexdigest() == expected
    return io.BytesIO(data)


def fingerprint(s):
    return sha256(s.encode()).hexdigest()


def units(s):
    return len(s.encode('utf-16-le')) // 2


def qasper(training=False):
    split = 'train' if training else 'dev'
    with tarfile.open(fileobj=get('qasper'), mode='r:gz') as f:
        papers = json.load(f.extractfile(f'qasper-{split}-v0.3.json'))
    for key, item in sorted(papers.items()):
        parts = [item['title'].strip(), item['abstract'].strip()]
        for section in item['full_text']:
            if section['section_name']:
                parts.append(section['section_name'].strip())
            parts.extend(p.strip() for p in section['paragraphs'] if p.strip())
        document = '\n\n'.join(parts)
        if not 12000 < units(document) <= 400000:
            continue
        turns = []
        for q in item['qas']:
            sets, high = [], []
            for a in q['answers']:
                answer = a['answer']
                evidence = answer['evidence']
                if answer['unanswerable'] or not evidence:
                    continue
                # Keep an annotator only if the entire text evidence set is recoverable.
                if not all(p and p.strip() and p in document for p in evidence):
                    continue
                sets.append([[0, p] for p in evidence])
                high.extend(p for p in answer['highlighted_evidence'] if p and p.strip() and p in document)
            if sets:
                turns.append(dict(query=q['question'], references=sets, highlights=high))
        if turns:
            yield dict(key=fingerprint(key), documents=[document], turns=turns)


def dialogues(training=False):
    split = 'train' if training else 'validation'
    with zipfile.ZipFile(get('dialogues')) as f:
        docs = json.loads(f.read('multidoc2dial/multidoc2dial_doc.json'))['doc_data']
        rows = json.loads(f.read(f'multidoc2dial/multidoc2dial_dial_{split}.json'))['dial_data']
    for domain, entries in sorted(rows.items()):
        for entry in sorted(entries, key=lambda e: e['dial_id']):
            # This task assumes a user supplied a shortlist of related files.
            # No future utterance, ordered reference list or answer is sent to ranking.
            ids = sorted({r['doc_id'] for t in entry['turns'] if t['role'] == 'agent'
                          for r in t['references']}, key=fingerprint)
            if not 2 <= len(ids) <= 6:
                continue
            sources = [docs[domain][k]['doc_text'] for k in ids]
            if not all(0 < units(d) <= 400000 and d.strip() for d in sources):
                continue
            turns = []
            for before, current in zip(entry['turns'], entry['turns'][1:]):
                if before['role'] != 'user' or current['role'] != 'agent':
                    continue
                targets = []
                for r in current['references']:
                    src = ids.index(r['doc_id'])
                    span = docs[domain][r['doc_id']]['spans'][r['id_sp']]['text_sp'].strip()
                    targets.append([src, span])
                if targets and all(t and t in sources[i] for i, t in targets):
                    turns.append(dict(query=before['utterance'], references=[targets], highlights=[]))
            if turns:
                yield dict(key=fingerprint(domain + '/' + entry['dial_id']), documents=sources, turns=turns)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--train', action='store_true')
    training = parser.parse_args().train
    assert not Path.cwd().is_relative_to(Path(__file__).resolve().parents[2])
    data = {k: list(f(training)) for k, f in [('qasper', qasper), ('dialogues', dialogues)]}
    for name, examples in data.items():
        print(name, len(examples), sum(len(x['turns']) for x in examples))
    with Path('train.json' if training else 'held.json').open('x', encoding='utf8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
