"""DataBench full-table adaptation. Run in a fresh, private data directory."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from importlib.metadata import version
from pathlib import Path
import argparse
import json

SUITES = ("015_Food", "027_Supermarket", "034_World", "051_Pokemon", "069_Taxonomy", "078_Fires")
TYPES = ("boolean", "number", "category", "list[number]", "list[category]")
REVISION = "e75d53add267d2f9cfa32efd65ad77f0807adfad"
MANIFEST = Path(__file__).with_suffix(".json")


def digest(value):
    return sha256(value.encode("utf8") if isinstance(value, str) else value).hexdigest()


def get(name, filename):
    dest = Path(name, filename)
    if not dest.is_file():
        import requests
        url = f"https://huggingface.co/datasets/cardiffnlp/databench/resolve/{REVISION}/data/{name}/{filename}"
        response = requests.get(url, timeout=90)
        response.raise_for_status()
        assert response.content[:4] == b"PAR1" and len(response.content) < 2_000_000
        dest.parent.mkdir(exist_ok=True)
        with dest.open("xb") as target:
            target.write(response.content)
    return dest


def load(name, additional=False):
    import pandas as pd
    raw, labels = (get(name, file) for file in ["all.parquet", "qa.parquet"])
    table = pd.read_parquet(raw)
    csv = table.to_csv(None, index=False, lineterminator="\n")
    length = len(csv.encode("utf-16-le")) // 2
    assert 12000 < length <= 320000
    source = pd.read_parquet(labels)
    chosen = []
    for kind in TYPES:
        candidates = [i for i, val in enumerate(source["type"]) if val == kind]
        key = lambda i: digest(f"fs-table-v1/{name}/{i}")
        chosen.append(sorted(candidates, key=key)[int(additional)])
    rows = source.iloc[sorted(chosen)]
    assert len(rows) == 5 and not rows["answer"].isna().any()
    items = [{"index": int(i), "kind": row["type"], "question": str(row["question"]),
              "answer": str(row["answer"])} for i, row in rows.iterrows()]
    public = {"name": name, "id": ("V" if additional else "U") + name[:3], "rows": len(table), "columns": len(table.columns), "chars": length,
              "table": digest(raw.read_bytes()), "source": digest(labels.read_bytes()), "csv": digest(csv),
              "items": [{**item, "question": digest(item["question"]), "answer": digest(item["answer"])}
                        for item in items]}
    return public, {"text": csv, "questions": [item["question"] for item in items]}, items


def emit(path, data, replace=False):
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if path.exists() and not replace:
        assert path.read_text(encoding="utf8") == text, path
        return
    tmp = path.with_suffix(".pending")
    with tmp.open("x", encoding="utf8", newline="\n") as f:
        f.write(text)
    tmp.replace(path)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--grade", choices=["agy", "codex"])
    p.add_argument("--additional", action="store_true")
    p.add_argument("--make-manifest", action="store_true")
    args = p.parse_args()
    assert version("pandas") == "2.3.3" and version("pyarrow") == "21.0.0"
    assert not Path.cwd().is_relative_to(Path(__file__).resolve().parents[2])
    with ThreadPoolExecutor(max_workers=3) as workers:
        data = list(workers.map(lambda name: load(name, args.additional), SUITES))
    manifest = {"revision": REVISION, "tables": [entry for entry, _, _ in data]}
    target = MANIFEST.with_name("tables-next.json") if args.additional else MANIFEST
    if args.additional:
        original = json.loads(MANIFEST.read_text(encoding="utf8"))
        for old, (now, _, _) in zip(original["tables"], data):
            assert now["csv"] == old["csv"]
            prior = {item["question"] for item in old["items"]}
            assert not prior.intersection(item["question"] for item in now["items"])
    if args.make_manifest:
        assert not args.grade
        emit(Path(target.name), manifest)
    else:
        assert manifest == json.loads(target.read_text(encoding="utf8"))
    for entry, source, _ in data:
        emit(Path(entry["id"] + ".input.json"), source)
        print(entry["id"], entry["rows"], entry["chars"], [s["index"] for s in entry["items"]])
    if not args.grade:
        return
    assert version("databench-eval") == "4.0.1"
    from databench_eval.eval import Evaluator
    for entry, _, items in data:
        for arm in (["plain", "off", "on"] if args.grade == "codex" and not args.additional else ["off", "on"]):
            for repetition in (1, 2):
                name = f"{entry['id']}-{arm}-{repetition}"
                path = Path(args.grade, name + ".json")
                record = json.loads(path.read_text(encoding="utf8"))
                assert record["done"] and len(record["answers"]) == len(items)
                checks = [bool(Evaluator.default_compare(None, answer, item["answer"], item["kind"]))
                          for answer, item in zip(record["answers"], items)]
                if record["pass"] is not None:
                    assert record["checks"] == checks and record["pass"] == all(checks)
                else:
                    record["checks"] = checks
                    record["pass"] = all(checks)
                    emit(path, record, replace=True)
                print(name, sum(checks), "/", len(checks))


if __name__ == "__main__":
    main()
