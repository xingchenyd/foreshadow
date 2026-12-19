"""Build local Chinese passage files from two public C-MTEB dev snapshots. Requires PyArrow."""
import sys
from pathlib import Path
import hashlib
import json
from collections import Counter

import pyarrow.parquet as pq

files = {
    't2': 'ceaf1ba1a4777dbb7aecad86fb8aa9cae7a678af6d711d5529c238e89bb6adff',
    'mm': '83c6577149ca0ebdf8441f6193fc018a63c718d28951ad821bd24721a587d78f',
}


def sha(value):
    return hashlib.sha256(value.encode()).hexdigest()


def units(text):
    return len(text.encode('utf-16-le')) // 2


def samples(file):
    for batch in pq.ParquetFile(file).iter_batches(batch_size=64):
        for row in batch.to_pylist():
            query = row['query'].strip()
            positives = {p.strip() for p in row['positive'] if p.strip()}
            negatives = {p.strip() for p in row['negative'] if p.strip()}
            if not query or not positives or not negatives:
                yield 'unlabelled', None
                continue
            if positives & negatives:
                yield 'conflict', None
                continue
            # Order and single newlines depend only on the original passages.
            ordered = sorted(positives | negatives, key=lambda p: (sha('fs12-zh:' + p), p))
            text = '\n'.join(ordered)
            if units(text) <= 5600:
                yield 'short', None
                continue
            if units(text) > 400000:
                yield 'long', None
                continue
            if file.name.startswith('mm'):
                group = 'transfer'
            elif int(sha('fs12-zh-dev:' + query)[:2], 16) < 48:
                group = 'dev'
            else:
                group = 'hold'
            gold, start = [], 0
            for passage in ordered:
                end = start + units(passage)
                if passage in positives:
                    gold.append([start, end])
                start = end + 1
            yield group, dict(query=query, text=text, gold=gold)


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in ('--dev', '--held'):
        raise SystemExit('Use --dev or --held inside the private input directory')
    split = sys.argv[1][2:]
    for code, digest in files.items():
        if split == 'dev' and code == 'mm':
            continue
        file = Path(code + '.parquet')
        if hashlib.sha256(file.read_bytes()).hexdigest() != digest:
            raise ValueError('Unexpected source ' + code)
        stats = Counter()
        out = Path(f'{code}-{split}.jsonl')
        with out.open('x', encoding='utf8', newline='\n') as handle:
            for status, row in samples(file):
                stats[status] += 1
                if row and (status == 'dev') == (split == 'dev'):
                    handle.write(json.dumps(row, separators=(',', ':'), ensure_ascii=False) + '\n')
        print(out, stats, hashlib.sha256(out.read_bytes()).hexdigest(), flush=True)


if __name__ == '__main__':
    main()
