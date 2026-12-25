"""Record a disposable debug server over SSH to the same machine."""

import json
import shlex
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def record(binary: Path, root: Path) -> dict:
    env = {
        "HOME": str(root),
        "XDG_CONFIG_HOME": str(root / "config"),
        "XDG_STATE_HOME": str(root / "state"),
        "XDG_RUNTIME_DIR": str(root),
        "SHELL": "/bin/sh",
        "PATH": f"{binary.parent}:/usr/bin:/bin",
    }
    session = ["--session", "recording"]
    bridge = shlex.join(["herdr", *session, "remote-api-bridge"])
    prefix = ["env", "-i", *(f"{k}={v}" for k, v in env.items()), "/bin/sh", "-ec"]

    def ssh(script: str, data: str = "") -> str:
        return subprocess.run(
            [
                "ssh",
                "-T",
                "-oBatchMode=yes",
                "-oStrictHostKeyChecking=yes",
                "localhost",
                shlex.join([*prefix, script]),
            ],
            input=data,
            text=True,
            capture_output=True,
            check=True,
            timeout=15,
        ).stdout

    with subprocess.Popen([binary, *session, "server"], env=env, cwd=root) as server:
        try:
            sock = root / "config/herdr-dev/sessions/recording/herdr.sock"
            for _ in range(100):
                if sock.is_socket():
                    break
                if server.poll() is not None:
                    raise RuntimeError("debug server exited")
                time.sleep(0.05)
            else:
                raise TimeoutError(sock)
            marker = "printf '\\nherdr-remote-output-ready:1\\n'\n"
            discovery = ssh(
                f'{marker}test "$({bridge} --check)" = herdr-api-bridge-v1\ncommand -v herdr'
            )
            if discovery != f"\nherdr-remote-output-ready:1\n{binary}\n":
                raise ValueError("unexpected remote binary")
            result = {"discovery": discovery.replace(str(binary), "/fixture/bin/herdr")}
            for request_id, method, params in [
                ("api-client:status", "ping", {}),
                ("cli:agent:list", "agent.list", {}),
                ("cli:pane:get", "pane.get", {"pane_id": "w99:p99"}),
            ]:
                request = {"id": request_id, "method": method, "params": params}
                raw = ssh(marker + "exec " + bridge, json.dumps(request) + "\n")
                response = json.loads(raw.splitlines()[-1])
                if response["id"] != request_id:
                    raise ValueError("response id mismatch")
                if method == "agent.list" and response["result"]["agents"]:
                    raise ValueError("expected an empty server")
                if (
                    method == "pane.get"
                    and response["error"]["code"] != "pane_not_found"
                ):
                    raise ValueError("expected a missing pane")
                result[method] = {"request": request, "response": response}
            return result
        finally:
            server.terminate()
            server.wait(timeout=5)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        fixture = record(Path(sys.argv[1]).resolve(), Path(directory))
    print(json.dumps(fixture, indent=2))
