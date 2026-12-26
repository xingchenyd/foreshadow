"""Fetch only the locked public tasks and verifier binaries into a private directory."""

import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import subprocess
from urllib.parse import urlparse
from uuid import uuid4


LOCK = json.loads(Path(__file__).with_name("tb-lock.json").read_text(encoding="utf-8"))
SOURCE = "https://github.com/harbor-framework/terminal-bench-2-1.git"
ARCHIVES = {
    "uv.tar.gz": "https://github.com/astral-sh/uv/releases/download/0.9.5/uv-x86_64-unknown-linux-gnu.tar.gz",
    "py.tar.gz": "https://github.com/astral-sh/python-build-standalone/releases/download/20251014/"
    "cpython-3.13.9%2B20251014-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz",
}


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def require_hash(file, digest):
    if not file.is_file() or file.is_symlink() or hashlib.sha256(file.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Invalid checksum or file type: {file.name}")


def revision(root, tasks):
    src = root / "source"
    if not src.exists():
        run("git", "init", "-q", src)
        run("git", "-C", src, "config", "core.autocrlf", "false")
        run("git", "-C", src, "remote", "add", "origin", SOURCE)
        run("git", "-C", src, "config", "remote.origin.promisor", "true")
        run("git", "-C", src, "config", "remote.origin.partialclonefilter", "blob:none")
        run("git", "-C", src, "fetch", "--depth=1", "--filter=blob:none", "origin", LOCK["revision"])
        run("git", "-C", src, "sparse-checkout", "init", "--cone")
        run("git", "-C", src, "sparse-checkout", "set", *["tasks/" + task for task in tasks])
        run("git", "-C", src, "checkout", "--detach", LOCK["revision"])
    if run("git", "-C", src, "rev-parse", "HEAD") != LOCK["revision"]:
        raise ValueError("Use an empty private directory or the locked dataset revision")
    if run("git", "-C", src, "remote", "get-url", "origin") != SOURCE:
        raise ValueError("Unexpected dataset origin")
    missing = [f"tasks/{name}" for name in tasks if not (src / "tasks" / name).exists()]
    if missing:
        run("git", "-C", src, "sparse-checkout", "add", *missing)
    for task in tasks:
        for name, checksum in LOCK["tasks"][task]["files"].items():
            require_hash(src / "tasks" / task / name, checksum)


def fetch(root, filename, checksum):
    dest = root / "cache" / filename
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        require_hash(dest, checksum)
        return
    curl = ["curl", "-q", "--retry", "3", "--max-time", "300", "-fsSL", "--proto", "=https"]
    if filename in ARCHIVES:
        url = ARCHIVES[filename]
    else:
        package, version = dest.name.split("-")[:2]
        meta = json.loads(run(*curl, f"https://pypi.org/pypi/{package}/{version}/json"))
        url = next(item["url"] for item in meta["urls"]
                   if item["filename"] == dest.name and item["digests"]["sha256"] == checksum)
        if urlparse(url).hostname != "files.pythonhosted.org":
            raise ValueError("Unexpected wheel host")
    tmp = dest.with_name(dest.name + "." + uuid4().hex)
    try:
        run(*curl, "--output", tmp, url)
        require_hash(tmp, checksum)
        tmp.rename(dest)
    finally:
        tmp.unlink(missing_ok=True)


def image(task):
    image = LOCK["tasks"][task]["image"]
    cmd = ["docker", "image", "inspect", image, "--format", "{{.Os}}/{{.Architecture}}"]
    try:
        target = run(*cmd)
    except subprocess.CalledProcessError:
        run("docker", "pull", "--platform", "linux/amd64", "--quiet", image)
        target = run(*cmd)
    if target != "linux/amd64":
        raise ValueError(f"Unexpected image architecture for {task}")
    print(f"verified {task}: {image}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="Dedicated private directory outside the agent workspaces")
    parser.add_argument("--task", action="append", choices=list(LOCK["tasks"]))
    args = parser.parse_args()
    tasks = args.task or list(LOCK["tasks"])
    root = args.root.resolve()
    if root.is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError("Keep benchmark material outside the Foreshadow checkout")
    root.mkdir(parents=True, exist_ok=True)
    revision(root, tasks)
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        work = [pool.submit(fetch, root, name, digest) for name, digest in LOCK["cache"].items()
                if not name.startswith("extra/") or "multi-source-data-merger" in tasks]
        work += [pool.submit(image, task) for task in tasks]
        for job in work:
            job.result()


if __name__ == "__main__":
    main()
