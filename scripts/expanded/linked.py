"""Build private context rows for testing how well named sections are followed.
Requires pyarrow. Only counts and digests belong in the public repository.
"""
from collections import defaultdict
from pathlib import Path
import hashlib
import json
import re
import sys
import urllib.request
import zipfile
import pyarrow.parquet as pq

FILES = {
    "train-00000-of-00002.parquet": (
        "hotpotqa/hotpot_qa/resolve/1908d6afbbead072334abe2965f91bd2709910ab/distractor/",
        "76d3bb3048a7cc73c1958107c0c5872a00d7e7d00c105b81e92f6769e7822e68"),
    "validation-00000-of-00001.parquet": (
        "hotpotqa/hotpot_qa/resolve/1908d6afbbead072334abe2965f91bd2709910ab/distractor/",
        "c20b638ca82b21d04fe12e14ff417ad05153d4d215a65de54497fca4e972f7c6"),
    "dev.parquet": (
        "xanhho/2WikiMultihopQA/resolve/612bc5039a457880d9e7d84c3b0a4cf154b70e4f/",
        "c0d8b60b9026b728fb07ad74c5252a0f188f6942e8ba5c02df4dfa369502ea8d"),
    "musique_ans_v1.0_dev.jsonl": (
        "dgslibisey/MuSiQue/resolve/c8f4f8c9465fb69d31a8eae894c3fd509c4ca321/",
        "15fa63794d18a94ce12411aca6e2327e65b6e83b0b1490efab3f1962e48abf3b"),
    "data.zip": (
        "zai-org/LongBench/resolve/5e628be450b7e67fb7ae6e201bd6d8f7056f7672/",
        "cb45b11a4133c6bc1d6a44b0f8e701335ff1e543195db1103472e575857f7f64")
}


def check(file):
    directory, expected = FILES[file]
    if not Path(file).exists():
        url = "https://huggingface.co/datasets/" + directory + file
        with urllib.request.urlopen(url, timeout=120) as response:
            content = response.read(200_000_000)
        assert hashlib.sha256(content).hexdigest() == expected
        Path(file).write_bytes(content)
    with open(file, "rb") as stream:
        assert hashlib.file_digest(stream, "sha256").hexdigest() == expected
    return file


def rows(file, columns=None):
    for batch in pq.ParquetFile(file).iter_batches(batch_size=512, columns=columns):
        yield from batch.to_pylist()


def units(text):
    return len(text.encode("utf-16-le")) // 2


def distractor(row):
    ctx = row["context"]
    docs = []
    body_at = []
    offset = 0
    for title, sentences in zip(ctx["title"], ctx["sentences"], strict=True):
        heading = "# " + title + "\n"
        body_at.append(offset + units(heading))
        docs.append(heading + "".join(sentences))
        offset += units(docs[-1]) + 2
    targets = []
    labels = row["supporting_facts"]
    for name, idx in zip(labels["title"], labels["sent_id"], strict=True):
        if name not in ctx["title"]:
            return
        pos = ctx["title"].index(name)
        sentences = ctx["sentences"][pos]
        if idx not in range(len(sentences)) or not sentences[idx].strip():
            return
        sent = sentences[idx]
        start = body_at[pos] + units("".join(sentences[:idx])) + units(sent) - units(sent.lstrip())
        targets.append([[start, start + units(sent.strip())]])
    if targets:
        return dict(suite="distractor", id=row["id"], query=row["question"],
                    text="\n\n".join(docs), targets=targets, answers=[])


def raw_long(suite):
    with zipfile.ZipFile("data.zip") as archive:
        for line in archive.read("data/" + suite + ".jsonl").splitlines():
            yield json.loads(line)


def original_titles(suite, row):
    if suite == "hotpotqa":
        return set(row["supporting_facts"]["title"])
    if suite == "2wikimqa":
        annotations = row["supporting_facts"]
        if isinstance(annotations, str):
            annotations = json.loads(annotations)
        return {name for name, _ in annotations}
    return {p["title"] for p in row["paragraphs"] if p["is_supporting"]}


def longitudinal(suite, source):
    index = {}
    for row in source:
        query = row["question"].strip()
        names = original_titles(suite, row)
        if names:
            index[query] = names if index.get(query, names) == names else None
    for record in raw_long(suite):
        query = record["input"].strip()
        names = index.get(query)
        if not names:
            continue
        text = record["context"]
        sections = list(re.finditer(r"(?m)^Passage \d+:\n([^\n]+)\n", text))
        body = defaultdict(list)
        for i, match in enumerate(sections):
            start = units(text[:match.end()])
            end = sections[i+1].start() if i+1 < len(sections) else len(text)
            body[match[1].strip()].append([start, units(text[:end].rstrip())])
        if names.issubset(body):
            yield dict(suite=suite, id=record["_id"], query=query, text=text,
                       targets=[body[name] for name in sorted(names)], answers=record["answers"])


def examples(train):
    if train:
        file = check("train-00000-of-00002.parquet")
        ids = {r["id"] for r in rows(file, ["id"])}
        selected = set(sorted(ids, key=lambda k: hashlib.sha256(k.encode()).digest())[:1450])
        for row in rows(file):
            if row["id"] in selected:
                yield distractor(row)
        return
    check("data.zip")
    hotpot = check("validation-00000-of-00001.parquet")
    omit = {r["input"].strip() for r in raw_long("hotpotqa")}
    for row in rows(hotpot):
        if row["question"].strip() not in omit:
            yield distractor(row)
    yield from longitudinal("hotpotqa", rows(hotpot))
    yield from longitudinal("2wikimqa", rows(check("dev.parquet")))
    with open(check("musique_ans_v1.0_dev.jsonl"), "rb") as source:
        yield from longitudinal("musique", map(json.loads, source))


if __name__ == "__main__":
    assert not Path.cwd().is_relative_to(Path(__file__).resolve().parents[2])
    assert len(sys.argv) == 2 and sys.argv[1] in ("--train", "--held")
    train = sys.argv[1] == "--train"
    counts = defaultdict(int)
    with open("linked-" + sys.argv[1][2:] + ".jsonl", "wb") as out:
        for record in examples(train):
            if record:
                counts[record["suite"]] += 1
                out.write(json.dumps(record, ensure_ascii=False).encode() + b"\n")
    print(dict(counts))
    assert dict(counts) == ({"distractor": 1450} if train else {
        "distractor": 7204, "hotpotqa": 200, "2wikimqa": 200, "musique": 199})
