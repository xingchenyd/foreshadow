"""Evaluate predicted source edits only in disposable offline SWE-bench containers."""
from pathlib import Path
import base64, hashlib, json, re, subprocess, sys, time

INSTANCE = "pytest-dev__pytest-10051"
IMAGE = "swebench/sweb.eval.x86_64.pytest-dev_1776_pytest-10051@sha256:e38365e835d4ba57f3e7331778894f51ac20bf6c5893827065da8657525e123f"
src = Path("../pred19/snapshots", INSTANCE, "src/_pytest/logging.py").read_bytes()
case = json.loads(Path("../pred19/issues.json").read_bytes())[INSTANCE]
test = case["test_patch"].encode()
assert hashlib.sha256(src).hexdigest() == "dc22ed3010314eccc5cf675e1e7650cff9059a059dd21a0b5302178140ac3106"
assert hashlib.sha256(test).hexdigest() == "c25a4ee0d66c1dc4c219f3bd54a0f9b7a9d96513d2d3a42cecb050b7182f3557"
targets = json.loads(case["FAIL_TO_PASS"]) + json.loads(case["PASS_TO_PASS"])
assert len(targets)==16
COMMAND = """set -eu
cd /testbed
read -r patch
read -r body
printf '%s' "$patch" | base64 -d | git apply -
printf '%s' "$body" | base64 -d >src/_pytest/logging.py
export PATH="/opt/miniconda3/envs/testbed/bin:$PATH"
python -m pytest -rA -q --color=no testing/logging/test_fixture.py
"""
def evaluate(body):
    start=time.monotonic()
    payload=base64.b64encode(test)+b'\n'+base64.b64encode(body)+b'\n'
    result=subprocess.run(["docker","run","--rm","--network","none","--cpus","2","--memory","2g","--pids-limit","192",
                       "--cap-drop=ALL","--security-opt=no-new-privileges","-i",IMAGE,"bash","-lc",COMMAND],
                        input=payload,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=150)
    output=result.stdout.decode(errors="replace")
    results={x for x in re.findall(r'^PASSED (\S+)',output,re.M)}
    if not results:
        raise RuntimeError(output[-1400:])
    return {"exit":result.returncode,"pass":result.returncode==0 and set(targets)<=results,
            "new":targets[0] in results,"regression":len(results.intersection(targets[1:])),
            "applied":body!=src,"containerMs":round(1000*(time.monotonic()-start))}
def edits(raw):
    content=src.decode()
    d=json.loads(re.sub(r'(^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$)','',raw.strip()))["edits"]
    if not isinstance(d,list) or not 1<=len(d)<=3:raise ValueError
    for pair in d:
        a,b=pair['old'],pair['new']
        if not a or content.count(a)!=1 or len(b)>3000:raise ValueError
        content=content.replace(a,b)
    if content==src.decode():raise ValueError
    return content.encode()
def main():
    control=Path("unmodified.json")
    if not control.exists():
        base=evaluate(src)
        assert not base["new"] and base["regression"]==15 and base["exit"]==1,base
        control.write_text(json.dumps(base))
        print('Before',base)
    for provider in ("agy","codex"):
        for path in sorted(Path(provider).glob("W10051-*.json")):
            run=json.loads(path.read_bytes())
            if not run.get('done') or run['pass'] is not None:continue
            try:
                patch=edits(run['answers'][1])
            except (KeyError, ValueError, TypeError):
                checks={"applied":False,"pass":False}
            else:
                checks=evaluate(patch)
            run.update(checks=checks,**{'pass':checks["pass"]})
            path.write_text(json.dumps(run), encoding="utf-8")
            print(path,checks,flush=True)
if __name__=="__main__":main()
