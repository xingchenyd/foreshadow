"""LongBench MultiFieldQA-zh. Keep answers out of the runner input."""
import argparse
import hashlib
import importlib.util
import json
import zipfile
from importlib.metadata import version
from pathlib import Path

from linked import check

SCORER = "e22e2a2662e0f7e683137fa3541f64edb6a801e9138d16d2f3459a6ab9941323"
SOURCE = "e5b4fd1a437c53c1c9e4e31eda7a259110b06d14be79c3ec455008c11fb9fab5"


def scorer():
    assert version("jieba") == "0.42.1"
    file = Path("metrics.py")
    assert hashlib.sha256(file.read_bytes()).hexdigest() == SCORER
    spec = importlib.util.spec_from_file_location("longbench_metrics", file)
    metrics = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(metrics)
    score = metrics.qa_f1_zh_score
    assert score("成都。", "成都") == 1
    assert score("蓝色", "芒果") == 0
    return score


def build():
    with zipfile.ZipFile(check("data.zip")) as z:
        raw = z.read("data/multifieldqa_zh.jsonl")
    assert hashlib.sha256(raw).hexdigest() == SOURCE
    rows = [json.loads(s) for s in raw.splitlines()]
    assert len(rows) == 200
    groups = {}
    for index, row in enumerate(rows):
        if len(row["context"].encode("utf-16le")) > 2 * 12000:
            groups.setdefault(row["context"], []).append(index)
    data, labels = {}, {}
    for context, indices in groups.items():
        key = f"Z{indices[0]}"
        data[key] = {"text": context, "indices": indices,
                     "questions": [rows[i]["input"] for i in indices]}
        labels[key] = [rows[i]["answers"] for i in indices]
    assert len(data) == 12 and sum(map(len, labels.values())) == 19
    return data, labels


def grade(provider, labels):
    score = scorer()
    values = {"off": [], "on": []}
    for key, refs in labels.items():
        for arm, scores in values.items():
            for rep in (1, 2):
                target = Path(provider, f"{key}-{arm}-{rep}.json")
                log = json.loads(target.read_text(encoding="utf8"))
                assert log["done"] and len(log["answers"]) == len(refs)
                f1 = [max(score(answer, gold) for gold in alternatives)
                      for answer, alternatives in zip(log["answers"], refs)]
                scores.extend(f1)
                checks = [value == 1 for value in f1]
                if log["pass"] is None:
                    log.update(f1=f1, checks=checks, **{"pass": all(checks)})
                    temp = target.with_suffix(".grade")
                    with temp.open("x", encoding="utf8", newline="\n") as out:
                        json.dump(log, out, ensure_ascii=False)
                    temp.replace(target)
                else:
                    assert log["f1"] == f1 and log["checks"] == checks and log["pass"] == all(checks)
    for arm, scores in values.items():
        assert len(scores) == 38
        print(provider, arm, "LongBench F1", round(100 * sum(scores) / len(scores), 2))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--grade", choices=["agy", "codex"])
    p.add_argument("--check-scorer", action="store_true")
    args = p.parse_args()
    assert not Path.cwd().is_relative_to(Path(__file__).resolve().parents[2])
    data, labels = build()
    buf = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf8")
    path = Path("chinese-input.json")
    if path.exists():
        assert path.read_bytes() == buf
    else:
        path.write_bytes(buf)
    print(hashlib.sha256(buf).hexdigest(), {k: len(a) for k, a in labels.items()})
    if args.check_scorer:
        scorer()
    if args.grade:
        grade(args.grade, labels)
