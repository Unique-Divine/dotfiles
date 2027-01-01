"""Check the registered startup hook in a disposable server and user scope."""
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile
import time


def verify(home: Path) -> None:
  high_gib = runpy.run_path(str(Path(__file__).with_name("limit.py")))["HIGH_GIB"]
  config = Path(os.getenv("XDG_CONFIG_HOME", Path.home() / ".config"))
  registry = json.loads((config / "herdr/plugins.json").read_text())
  plugins = [p for p in registry if p["plugin_id"] == "unique-divine.herdr-memory"]
  assert len(plugins) == 1 and plugins[0]["enabled"]
  assert Path(plugins[0]["plugin_root"]).samefile(Path(__file__).parent)
  directory = home / ".config/herdr"
  directory.mkdir(parents=True)
  (directory / "plugins.json").write_text(json.dumps(plugins))
  (directory / "config.toml").write_text('onboarding = false\ndefault_shell = "/bin/sh"\n')
  binary = shutil.which("herdr")
  assert binary
  env = {k: os.environ[k] for k in ("XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS")}
  env.update(HOME=str(home), PATH="/usr/bin", SHELL="/bin/sh",
             XDG_CONFIG_HOME=str(directory.parent), HERDR_SOCKET_PATH=str(home / "test.sock"))
  with subprocess.Popen(
    ["systemd-run", "--user", "--scope", "--slice=app.slice", "--quiet",
     binary, "server"], env=env, cwd=home, stdin=subprocess.DEVNULL
  ) as server:
    try:
      for _ in range(100):
        if server.poll() is not None:
          raise RuntimeError("Disposable server exited before verification")
        group = Path(f"/proc/{server.pid}/cgroup").read_text().strip().split("::")[-1]
        if Path(group).name.startswith("run-") and (home / "test.sock").is_socket():
          cgroup = Path("/sys/fs/cgroup") / group.lstrip("/")
          if (cgroup / "memory.high").read_text().strip() == str(high_gib << 30):
            assert (cgroup / "memory.max").read_text().strip() == "max"
            print(f"{cgroup.name}: {high_gib} GiB soft limit, no hard limit")
            return
        time.sleep(0.1)
      raise RuntimeError("Startup hook did not set memory.high")
    finally:
      server.terminate()
      try:
        server.wait(timeout=5)
      except subprocess.TimeoutExpired:
        server.kill()


if __name__ == "__main__":
  with tempfile.TemporaryDirectory() as home:
    verify(Path(home))
