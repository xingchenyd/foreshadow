"""Recompute published MCP figures. --sources also checks the public SWE-bench selection and editor reads."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
from statistics import median
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def load(name):
    return json.loads((ROOT / name).read_text(encoding="utf8"))


def fetch(url):
    with urlopen(url, timeout=60) as reply:
        data = reply.read(64 * 1024 * 1024 + 1)
    if len(data) > 64 * 1024 * 1024:
        raise ValueError("Oversized response")
    return data


def verify_sources(manifest):
    base = "https://datasets-server.huggingface.co/rows?dataset=princeton-nlp%2FSWE-bench_Verified&config=default&split=test"
    repos = defaultdict(list)
    for offset in range(0, 500, 100):
        page = json.loads(fetch(f"{base}&offset={offset}&length=100"))
        assert page["num_rows_total"] == 500
        for entry in page["rows"]:
            row = entry["row"]
            repos[row["repo"]].append((row["instance_id"], row["base_commit"]))
    assert len(repos) == 12 and sum(map(len, repos.values())) == 500
    selected = set()
    for repo, rows in repos.items():
        rows.sort()
        n = len(rows)
        indices = [("first", 0), ("last", n - 1), ("median", n // 2), ("quarter", n // 4)][:n]
        for label, index in indices:
            selected.add((label, repo, *rows[index]))
        rest = [row for i, row in enumerate(rows) if i not in {j for _, j in indices}]
        rest.sort(key=lambda row: sha256(("foreshadow-v0.11-" + row[0]).encode()).digest())
        for row in rest[:2]:
            selected.add(("heldOut", repo, *row))
    assert selected == {(r["split"], r["repo"], r["id"], r["commit"]) for r in manifest["cases"]}

    def verify(row):
        name = row["id"]
        url = f"https://swe-bench-submissions.s3.amazonaws.com/verified/{manifest['run']}/trajs/{name}/{name}.traj"
        data = fetch(url)
        assert sha256(data).hexdigest() == row["trajectorySHA256"], name
        steps = json.loads(data)["trajectory"]
        assert len(steps) == row["steps"]
        for i, path, start, end in row["reads"]:
            entry = steps[i - 1]
            match = re.fullmatch(r"str_replace_editor[ \t]+view[ \t]+/testbed/([\w./-]+)"
                                 r"(?:[ \t]+--view_range[ \t]+(\d+)[ \t]+(-?\d+))?", entry["action"].strip())
            assert match and (match[1], int(match[2] or 1), int(match[3] or -1)) == (path, start, end)
            assert entry["observation"].lstrip().startswith("Here's the result of running " +
                    chr(96) + "cat -n" + chr(96) + " on /testbed/" + path + ":")
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(verify, manifest["cases"]))
    print("Verified dataset selection, trajectory hashes and retained editor actions.")


def check():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", action="store_true", help="Read metadata and public trajectories over HTTPS")
    args = parser.parse_args()
    manifest = load("scripts/swe-views.json")
    counts = load("docs/prediction-real.json")
    timing = load("docs/prediction-latency.json")
    assert counts["baseline"] == timing["baseline"] == manifest["baseline"]
    assert len(manifest["cases"]) == len(counts["cases"]) == 63
    groups = defaultdict(lambda: defaultdict(Counter))
    held = {}
    for source, row in zip(manifest["cases"], counts["cases"]):
        assert source["id"] == row["id"] and source["split"] == row["split"]
        assert len(source["reads"]) == row["reads"]
        assert all(row["modes"]["baseline"][k] == v for k, v in source["baseline"].items())
        split = row["split"]
        if split == "heldOut":
            held[row["id"]] = row["reads"]
        for mode, data in row["modes"].items():
            assert data["foreground"] + data["ordinaryHits"] + data["hits"] == row["reads"]
            assert data["nextReads"] + data["secondReads"] + data["laterReads"] == data["hits"]
            assert data["hits"] <= data["warmed"] and data["unused"] <= data["bytes"]
            groups[split][mode].update(data)
            groups["all"][mode].update(data)
    for split in counts["splits"]:
        assert groups[split] == counts["splits"][split]["modes"]
    for split in ("heldOut", "all"):
        print(split, {k: dict(groups[split][k]) for k in ("baseline", "off", "adaptive")})

    assert len(held) == timing["cases"] == 20 and sum(held.values()) == timing["readsPerPass"] == 211
    assert len(timing["trials"]) == 6 * 20 * 3
    pairs = {}
    for mode, expected in timing["totals"].items():
        series = defaultdict(list)
        totals = []
        for p in range(6):
            rows = [r for r in timing["trials"] if r["mode"] == mode and r["pass"] == p]
            assert len(rows) == len(held) and {r["id"] for r in rows} == set(held)
            totals.append(sum(r["us"] for r in rows) / 1000)
            for r in rows:
                series[r["id"]].append(r["us"])
        assert totals == expected["ms"] and round(median(totals), 4) == expected["medianMs"]
        pairs[mode] = {name: median(us) for name, us in series.items()}
        print(mode, expected["medianMs"], "ms")
    print("Faster than baseline:", sum(pairs["adaptive"][i] < pairs["baseline"][i] for i in held))
    if args.sources:
        verify_sources(manifest)


if __name__ == "__main__":
    check()
