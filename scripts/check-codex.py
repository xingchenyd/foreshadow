"""Exercise Foreshadow through the official Codex App Server without a model turn."""
from contextlib import contextmanager
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time


def rpc(process, request_id, method, **params):
    payload = {"method": method, "params": params}
    if request_id is not None:
        payload["id"] = request_id
    process.stdin.write(json.dumps(payload) + "\n")
    process.stdin.flush()
    if request_id is None:
        return
    for line in process.stdout:
        response = json.loads(line)
        if response.get("id") != request_id:
            continue
        if "error" in response:
            raise RuntimeError(response["error"])
        return response["result"]
    raise RuntimeError("Codex App Server stopped before " + method)


def replay(base, mode):
    home = base / mode
    home.mkdir()
    project = base / "project"
    cli = Path(__file__).resolve().parents[1] / "dist" / "cli.js"
    if not cli.is_file() or not shutil.which("node") or not shutil.which("codex"):
        raise RuntimeError("Build with npm run build and install Node and the official Codex CLI")
    args = [cli.as_posix(), "direct", "--workspace", project.as_posix(), "--prefetch", mode]
    node = Path(shutil.which("node")).as_posix()
    (home / "config.toml").write_text(
        "[mcp_servers.foreshadow]\ncommand = " + json.dumps(node, ensure_ascii=False) +
        "\nargs = " + json.dumps(args, ensure_ascii=False) + "\nstartup_timeout_sec = 20\n"
        "[analytics]\nenabled = false\n[feedback]\nenabled = false\n", encoding="utf8")
    env = {key: os.environ[key] for key in ("SystemRoot", "PATH", "TEMP", "TMP", "USERPROFILE",
           "LOCALAPPDATA", "APPDATA", "COMSPEC") if key in os.environ}
    env.update(CODEX_HOME=str(home), HOME=str(home))
    cmd = [shutil.which("codex"), "app-server", "--listen", "stdio://"]
    with subprocess.Popen(cmd, cwd=project, env=env, stdout=subprocess.PIPE, stdin=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, encoding="utf8") as process:
        timeout = threading.Timer(60, process.kill)
        timeout.start()
        try:
            client = {"name": "foreshadow_check", "title": "Foreshadow", "version": "1.2.0"}
            rpc(process, 1, "initialize", clientInfo=client, capabilities={"experimentalApi": True})
            rpc(process, None, "initialized")
            info = rpc(process, 2, "thread/start", cwd=str(project), ephemeral=True,
                       approvalPolicy="never", sandbox="read-only")
            thread = info["thread"]["id"]
            for i in range(20):
                status = rpc(process, i + 3, "mcpServerStatus/list", threadId=thread)
                entries = [s for s in status["data"] if s["name"] == "foreshadow"]
                if entries and entries[0]["tools"]:
                    break
                time.sleep(0.25)
            if not entries or set(entries[0]["tools"]) != {"read_file", "list_dir", "grep_search"}:
                raise RuntimeError("Expected three read-only tools")
            texts, sources = [], []
            for i, name in enumerate(["main.ts", "price.ts"]):
                if i:
                    time.sleep(0.5)  # Allow read-ahead to settle. This is not a speed benchmark.
                result = rpc(process, 30 + i, "mcpServer/tool/call", threadId=thread,
                             server="foreshadow", tool="read_file", arguments={"path": name})
                if result.get("isError"):
                    raise RuntimeError("Failed to read " + name)
                text = result["content"][0]["text"]
                if json.loads(text)["content"] != (project / name).read_bytes().decode("utf8"):
                    raise ValueError("Unexpected file content")
                texts.append(text)
                sources.append(result["structuredContent"]["source"])
            print(mode, sources)
            expected = "direct_execution" if mode == "off" else "swan_completed_hit"
            if sources != ["direct_execution", expected]:
                raise ValueError("Unexpected read path")
            return texts
        finally:
            timeout.cancel()
            process.stdin.close()
            try:
                process.wait(timeout=4)
            except subprocess.TimeoutExpired:
                process.kill()


@contextmanager
def scratch():
    # Windows can hold a directory open briefly after helper shutdown.
    tmp = tempfile.TemporaryDirectory(prefix="foreshadow-codex-")
    try:
        yield tmp.name
    finally:
        for n in range(32):
            try:
                tmp.cleanup()
                break
            except PermissionError:
                if n == 31:
                    raise
                time.sleep(.25)


if __name__ == "__main__":
    with scratch() as tmp:
        root = Path(tmp)
        fixture = root / "project"
        fixture.mkdir()
        (fixture / "main.ts").write_text('import { price } from "./price.js";\nexport const total = price * 3;\n')
        (fixture / "price.ts").write_text("export const price = 42;\n")
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument("--count-text", action="store_true", help="Count compact text using tiktoken")
        options = parser.parse_args()
        control = replay(root, "off")
        active = replay(root, "balanced")
        if control != active:
            raise ValueError("Control and prefetched texts differ")
        print("Identical tool text. No model turn requested.")
        if options.count_text:
            import tiktoken
            encoding = tiktoken.get_encoding("o200k_base")
            for mode, texts in [("off", control), ("balanced", active)]:
                counts = [len(encoding.encode(text)) for text in texts]
                print(mode, "compact content tokens", counts, "total", sum(counts))
