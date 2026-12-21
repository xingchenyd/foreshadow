"""Zip an already verified native Windows build and check the stored bytes."""
import hashlib
import json
import sys
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED


def package(dest):
    desktop = Path(__file__).resolve().parents[1]
    manifest = json.loads((desktop / "package.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    name = manifest["productName"]
    root = desktop / "dist" / f"{name}-win32-x64"
    if not root.is_dir() or root.resolve() != root:
        raise ValueError("Build a native Windows package in desktop/dist first.")
    dest = dest.resolve(strict=True)
    if not dest.is_dir() or dest.is_relative_to(root):
        raise ValueError("Choose an output directory outside the unpacked app.")
    archive = dest / f"{name.replace(' ', '-')}-{version}-win32-x64.zip"
    digest = archive.with_suffix(".zip.sha256")
    if archive.exists() or digest.exists():
        raise FileExistsError("Choose a fresh output directory.")
    files = {}
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root).as_posix()
        if path.is_symlink() or path.resolve() != path:
            raise ValueError(rel)
        if path.is_dir():
            continue
        if not path.is_file() or any(key in rel.lower() for key in (
            "auth.json", "history.json", "profile-", ".env", "api-key",
        )):
            raise ValueError(rel)
        files[rel] = path

    required = {
        name + ".exe", f"resources/Foreshadow-{version}.ico",
        "resources/app.asar", "resources/dist/cli.js", "resources/dist/mcp/direct.js",
        "resources/agents/prepare-worker.cjs", "resources/agents/THIRD-PARTY-NOTICES.txt",
        "resources/agents/cmaps/UniGB-UCS2-H.bcmap", "resources/agents/ocr/eng.traineddata.gz",
        "resources/agents/ocr/chi_sim.traineddata.gz",
        "resources/agents/node_modules/@napi-rs/canvas-win32-x64-msvc/skia.win32-x64-msvc.node",
    }
    missing = required.difference(files)
    if missing:
        raise ValueError(sorted(missing))
    with ZipFile(archive, "x", compression=ZIP_DEFLATED, compresslevel=5) as out:
        for rel, path in files.items():
            out.write(path, arcname=root.name + "/" + rel)
    with ZipFile(archive) as saved:
        if len(files) != len(saved.infolist()):
            raise ValueError("File count mismatch")
        for rel, path in files.items():
            with saved.open(root.name + "/" + rel) as item, path.open("rb") as src:
                while True:
                    block = src.read(1024 * 1024)
                    if item.read(1024 * 1024) != block:
                        raise ValueError(rel)
                    if not block:
                        break
    sha = hashlib.sha256()
    with archive.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            sha.update(block)
    with digest.open("x", encoding="ascii", newline="\n") as f:
        f.write(f"{sha.hexdigest()}  {archive.name}\n")
    print(archive.name, len(files), "files verified", sha.hexdigest())


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("python desktop/scripts/archive-win.py OUTPUT_DIRECTORY")
    package(Path(sys.argv[1]))
