"""Count MCP text using a pinned BPE. Runtime and Node-only replay have no Python dependency."""
from importlib.metadata import version
from pathlib import Path
import argparse
import hashlib
import json
import subprocess
import tiktoken

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--out", type=Path, help="Optional JSON evidence file")
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
sample = json.loads(subprocess.check_output(["node", "scripts/replay-context.mjs"], cwd=root))
enc = tiktoken.get_encoding("o200k_base")


def count(text):
    return len(enc.encode_ordinary(text))


result = {
    "method": "Local loopback SSE, fixed tool calls, independent per-result text counts",
    "node": sample["node"], "tokenizer": enc.name, "tiktoken": version("tiktoken"),
    "fixture_files": sample["files"], "schema_tokens_once": {k: count(v) for k,v in sample["schemas"].items()},
    "runs": [],
}
for trial in sample["runs"]:
    turns = trial.pop("turns")
    raw = [count(t["raw"]) for t in turns]
    text = [count(t["text"]) for t in turns]
    trial.update(
        tool_calls=len(turns), extra_upstream_requests=trial["forwarded"] - len(turns),
        raw_result_tokens=sum(raw), text_tokens=sum(text),
        text_sha256=hashlib.sha256(json.dumps([t["text"] for t in turns]).encode()).hexdigest(),
        per_tool={name: sum(n for n,t in zip(text, turns) if t["name"] == name)
                  for name in ("read_file", "list_dir", "grep_search")},
    )
    result["runs"].append(trial)
compact = [r for r in result["runs"] if r["output"] == "compact"]
if len({r["text_sha256"] for r in compact}) != 1 or any(r["extra_upstream_requests"] for r in result["runs"]):
    raise RuntimeError("Unexpected model input difference or additional request")
if compact[0]["text_tokens"] >= compact[0]["raw_result_tokens"]:
    raise RuntimeError("Compact fixture no longer saves context relative to raw JSON")
payload = json.dumps(result, indent=2)
if args.out:
    args.out.write_text(payload + "\n", encoding="utf-8")
print(payload)
