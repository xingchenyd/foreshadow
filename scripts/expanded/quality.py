"""Prepare private QuALITY dev data for a native-thread sensitivity check.

The zip contains the original text. Only identifiers, attribution, checksums and
the paired measurements belong in this repository. No extraction of zip paths.
"""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

EXPECTED = '58552970c3dc4fe199654579e9f74139becd90fca61ddc2eb0b0d82cbb437341'
MEMBER = 'QuALITY.v1.0.1.htmlstripped.dev'
SOURCE = 'https://raw.githubusercontent.com/nyu-mll/quality/main/data/v1.0.1/QuALITY.v1.0.1.zip'
HERE = Path(__file__).resolve().parent


def digest(s):
    return hashlib.sha256(s.encode('utf8')).hexdigest()


def select(filename, additional=False):
    assert hashlib.sha256(filename.read_bytes()).hexdigest() == EXPECTED
    with ZipFile(filename) as archive:
        rows = [json.loads(line) for line in archive.read(MEMBER).splitlines()]
    assert len(rows) == 230
    articles = {}
    for row in rows:
        length = len(row['article'])
        if 'Creative Commons Attribution 4.0' not in row['license']:
            continue
        if not (12000 < length < 16000 if additional else length >= 16000):
            continue
        key = 'Q' + row['article_id']
        item = articles.setdefault(key, dict(text=row['article'], title=row['title'], url=row['url'],
                                              author=row['author'], questions=[]))
        assert item['text'] == row['article']
        item['questions'].extend(row['questions'])
    assert len(articles) == (4 if additional else 6)

    data, public = {}, []
    for key, row in sorted(articles.items()):
        qs = row['questions']
        # Include difficult questions and fill to ten by stable ID hash.
        # Ask selected questions in their source order.
        assert len({q['question_unique_id'] for q in qs}) == len(qs)
        ranked = sorted(qs, key=lambda q: (-int(q['difficult']), digest('fs-thread-1/' + q['question_unique_id'])))
        chosen = [q for q in qs if q in ranked[:10]]
        assert len(chosen) == 10 and all(len(q['options']) == 4 for q in chosen)
        questions = [dict(id=q['question_unique_id'], question=q['question'], options=q['options'],
                          answer='ABCD'[int(q['gold_label'])-1]) for q in chosen]
        data[key] = dict(text=row['text'], questions=questions)
        public.append(dict(id=key, title=row['title'], author=row['author'], url=row['url'],
                           sha256=digest(row['text']), chars=len(row['text']),
                           questions=[q['id'] for q in questions], hard=[int(q['difficult']) for q in chosen],
                           prompts=[digest(json.dumps([q['question'], q['options']], ensure_ascii=False,
                                                       separators=(',', ':'))) for q in questions],
                           labelDigest=digest(''.join(q['answer'] for q in questions))))
    return data, dict(source=SOURCE, sha256=EXPECTED, member=MEMBER, license='CC BY 4.0 articles', articles=public)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('zip', type=Path, help='Local path to QuALITY.v1.0.1.zip')
    ap.add_argument('out', type=Path, help='New private output directory')
    ap.add_argument('--additional', action='store_true', help='Prepare the four shorter development articles.')
    args = ap.parse_args()
    if Path(__file__).resolve().parents[2] in [args.out.resolve(), *args.out.resolve().parents]:
        ap.error('Use a private directory outside this repository.')
    data, public = select(args.zip, args.additional)
    name = 'quality-additional.json' if args.additional else 'quality.json'
    assert public == json.loads((HERE / name).read_bytes())
    args.out.mkdir(exist_ok=False)
    (args.out / 'input.json').write_text(json.dumps(data, ensure_ascii=False), encoding='utf8')
    print('Verified', len(data), 'articles and', sum(len(r['questions']) for r in data.values()), 'questions')
