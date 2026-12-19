"""Build a private, pinned MultiHop-RAG evaluation. Do not commit the text."""
import hashlib
import json
import sys
from pathlib import Path

SOURCE = "https://huggingface.co/datasets/yixuantt/MultiHopRAG/resolve/71ac0d0bd1f951d2d6b70311f7d2ae404e1ffa82/"
FILES = {
    "corpus.json": "20b61b5ab84de84a927420c5d265b7ec8d859ae49980699958a787ade9e4d28f",
    "MultiHopRAG.json": "03cfb4926461f868684903aadc8024447bdda5bb3f6804741424cce338515bff",
}


def sha(value):
    return hashlib.sha256(value.encode()).hexdigest()


def development(url):
    return int(sha(url), 16) % 3 == 0


def dataset(folder, name):
    target = folder / name
    if not target.exists():
        import urllib.request
        with urllib.request.urlopen(SOURCE + name, timeout=60) as response:
            data = response.read(10_000_000)
        assert hashlib.sha256(data).hexdigest() == FILES[name]
        target.write_bytes(data)
    data = target.read_bytes()
    assert hashlib.sha256(data).hexdigest() == FILES[name]
    return json.loads(data)


def build(folder, dev):
    articles = dataset(folder, "corpus.json")
    questions = dataset(folder, "MultiHopRAG.json")
    docs = {}
    for row in articles:
        if development(row["url"]) != dev:
            continue
        header = row["title"] + "\n" + row["source"] + " · " + row["published_at"][:10]
        docs[row["url"]] = header + "\n\n" + row["body"].strip()
    urls = sorted(docs, key=sha)
    cases = []
    for i, row in enumerate(questions):
        facts = row["evidence_list"]
        if not facts or any(f["url"] not in docs for f in facts):
            continue
        q = row["query"]
        known = set(f["url"] for f in facts)
        candidates = sorted(urls, key=lambda u: sha(q + "\0" + u))
        extra = [u for u in candidates if u not in known][:6-len(known)]
        slots = sorted(known | set(extra), key=sha)
        assert len(slots) == 6
        references = []
        for fact in facts:
            text = " ".join(fact["fact"].split())
            assert text and text in " ".join(docs[fact["url"]].split())
            references.append([slots.index(fact["url"]), text])
        cases.append(dict(id=i, q=q, docs=[urls.index(u) for u in slots], facts=references,
                          kind=row["question_type"].split("_")[0]))
    assert len(cases) == (153 if dev else 849)
    payload = dict(docs=[docs[u] for u in urls], cases=cases)
    output = folder / ("news.train.json" if dev else "news.test.json")
    output.write_bytes(json.dumps(payload, ensure_ascii=False).encode())
    print(len(docs), "documents,", len(cases), "questions,", sum(len(t["facts"]) for t in cases), "facts")


if __name__ == "__main__":
    assert len(sys.argv) == 2 and sys.argv[1] in ("--train", "--held")
    assert not Path.cwd().is_relative_to(Path(__file__).resolve().parents[2])
    build(Path.cwd(), sys.argv[1] == "--train")
