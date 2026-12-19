"""Download pinned Python files for offline replay. Only plain file data is written."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import io
import json
from pathlib import Path
import re
import tarfile
from urllib.request import urlopen


def fetch(row, output):
    repo, commit, key = row["repo"], row["commit"], row["id"]
    if not (re.fullmatch(r"[\w-][\w.-]*/[\w-][\w.-]*", repo)
            and re.fullmatch(r"[0-9a-f]{40}", commit)
            and re.fullmatch(re.escape(repo.replace("/", "__")) + r"-\d+", key)):
        raise ValueError("Invalid snapshot metadata")
    url = f"https://codeload.github.com/{repo}/tar.gz/{commit}"
    with urlopen(url, timeout=120) as response:
        data = response.read(100_000_001)
    if len(data) > 100_000_000 or sha256(data).hexdigest() != row["archiveSHA256"]:
        raise ValueError(f"Archive changed for {key}. Check the pinned repository before replay.")
    root = output / key
    root.mkdir(exist_ok=False)
    # Same corpus as the baseline. No tar extraction, symlinks, imports, builds or tests.
    size = 0
    files = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
        for member in tf:
            if not member.isfile() or member.size > 4_000_000 or not member.name.endswith(".py"):
                continue
            parts = member.name.split("/")[1:]
            if not parts or not all(re.fullmatch(r"[\w-][\w.-]*", part) for part in parts):
                continue
            target = root.joinpath(*parts)
            size += member.size
            if size > 150_000_000 or not target.resolve().is_relative_to(root):
                raise ValueError(f"Unexpected archive layout for {key}")
            target.parent.mkdir(exist_ok=True, parents=True)
            with target.open("xb") as f:
                f.write(tf.extractfile(member).read())
            files += 1
    if not files:
        raise ValueError(f"Empty source snapshot {key}")
    record = dict(id=key, url=url, files=files, size=size, sha256=row["archiveSHA256"])
    (output / (key + ".json")).write_text(json.dumps(record), encoding="utf8")
    print(key, files, "files", size, "bytes", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="New folder outside the checkout")
    subset = parser.add_mutually_exclusive_group()
    subset.add_argument("--case", help="Fetch a single Verified instance_id")
    subset.add_argument("--held-out", action="store_true", help="Fetch only the 20 held-out snapshots")
    args = parser.parse_args()
    directory = args.directory.resolve()
    manifest = json.loads(Path(__file__).with_name("swe-views.json").read_text(encoding="utf8"))
    rows = [r for r in manifest["cases"] if (not args.held_out or r["split"] == "heldOut")
            and (args.case is None or r["id"] == args.case)]
    if not rows:
        parser.error("No such Verified instance in swe-views.json")
    directory.mkdir(parents=True, exist_ok=False)
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda case: fetch(case, directory), rows))
