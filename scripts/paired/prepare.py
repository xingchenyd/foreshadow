"""Fetch public inputs into three new, private sibling directories."""
import hashlib
import json
import subprocess
from pathlib import Path
import sys
from urllib.request import urlopen

scripts=Path(__file__).resolve().parents[1]
base=Path.cwd()
question="pytest-dev__pytest-10051"
def run(*args,cwd):
    subprocess.run([sys.executable,"-X","utf8",*args],cwd=cwd,check=True)

def prepare():
    if any((base/d).exists() for d in ("tasks19","bench19","pred19")):
        raise FileExistsError("Use an empty directory separate from the checkout.")
    tasks=base/"tasks19"
    bench=base/"bench19"
    pred=base/"pred19"
    for d in [tasks,bench,pred]:
        d.mkdir()
    run(scripts/"workbench-eval"/"live.py","prepare",cwd=tasks)
    run(scripts/"context-data.py",cwd=bench)
    m=json.loads((scripts/"longmem"/"s.json").read_bytes())
    subprocess.run(["curl.exe" if sys.platform=="win32" else "curl","-fsSL","--retry","3",m["url"],"-o","longmem.json"],cwd=bench,check=True)
    assert hashlib.sha256((bench/"longmem.json").read_bytes()).hexdigest()==m["sha256"]
    run(scripts/"swe-snapshots.py","snapshots","--case",question,cwd=pred)
    for pos in range(0,500,100):
        url=f"https://datasets-server.huggingface.co/rows?dataset=princeton-nlp%2FSWE-bench_Verified&config=default&split=test&offset={pos}&length=100"
        with urlopen(url,timeout=90) as f:
            data=json.load(f)
        for entry in data["rows"]:
            r=entry["row"]
            if r["instance_id"]!=question:continue
            assert r["base_commit"]=="aa55975c7d3f6c9f6d7f68accc41bb7cadf0eb9a"
            keep=("problem_statement","test_patch","FAIL_TO_PASS","PASS_TO_PASS")
            (pred/"issues.json").write_text(json.dumps({question:{k:r[k] for k in keep}}),encoding="utf8")
            return
    raise ValueError(question)
if __name__=="__main__":prepare()
