"""Uninstall older Mori releases only when Linux can exclude running users."""

import os
import re
import subprocess
import sys
from pathlib import Path

PACKAGE = "github:Unique-Divine/jiyuu"
RELEASE = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+")


def version(name: str) -> tuple[int, ...]:
    return tuple(map(int, name.split(".")))


def main() -> None:
    if sys.platform != "linux":
        return
    root = Path.home() / ".local/share/mise/installs/github-unique-divine-jiyuu"
    selected = subprocess.check_output(["mise", "which", "mori"], text=True).strip()
    current = (root / "latest/mori").resolve(strict=True)
    if (
        current != Path(selected).resolve(strict=True)
        or current.parent.parent != root.resolve()
        or not RELEASE.fullmatch(current.parent.name)
        or not os.access(current, os.X_OK)
    ):
        print("Keeping Mori installs because mise selection and latest disagree")
        return

    for folder in root.iterdir():
        if folder.is_symlink() or not RELEASE.fullmatch(folder.name):
            continue
        if version(folder.name) >= version(current.parent.name):
            continue
        binary = folder / "mori"
        if not binary.is_file() or not os.access(binary, os.X_OK):
            continue
        try:
            # Linux returns ETXTBSY for a running executable. Hold the fd to
            # prevent a new exec during uninstall. Never truncate or write.
            fd = os.open(binary, os.O_WRONLY | os.O_NOFOLLOW)
        except OSError as error:
            print(f"Keeping Mori {folder.name}: {error.strerror}")
            continue
        try:
            subprocess.run(["mise", "uninstall", f"{PACKAGE}@{folder.name}"], check=True)
        finally:
            os.close(fd)


if __name__ == "__main__":
    main()
