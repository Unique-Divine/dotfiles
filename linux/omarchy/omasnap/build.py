"""Build and test the private Omasnap used only by Ctrl+Home."""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

revision = "b894dc8f794310247bad223a2f3f36aabf18a65a"
patch = Path(__file__).resolve().with_name("move-region.patch")
target = Path.home() / ".local/lib/ud-omasnap"


def build(source):
  def run(*args):
    subprocess.run(args, cwd=source, check=True)

  run("git", "clone", "--depth=1", "--branch=v1.27.0",
      "https://github.com/omacom/omasnap.git", ".")
  head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=source)
  if head.decode().strip() != revision:
    raise SystemExit("Unexpected Omasnap revision")
  run("git", "apply", patch)
  run("cmake", "-B", "build", "-DOMASNAP_VERSION=1.27.0-ud")
  # The offscreen editor tests also write the last selected rectangle.
  with tempfile.TemporaryDirectory() as runtime:
    subprocess.run(["bin/test"], cwd=source, check=True, env={
      **os.environ, "XDG_RUNTIME_DIR": runtime, "XDG_STATE_HOME": runtime,
      "OMASNAP_RECENT_DIR": runtime + "/recent",
      "QT_FORCE_STDERR_LOGGING": "1",
    })
  target.mkdir(parents=True, exist_ok=True)
  with tempfile.TemporaryDirectory(dir=target) as stage:
    binary = Path(stage) / "omasnap"
    shutil.copy(source / "build/omasnap", binary)
    binary.replace(target / "omasnap")


if __name__ == "__main__":
  with tempfile.TemporaryDirectory() as directory:
    build(Path(directory))
