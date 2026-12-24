"""Uninstall older Mori releases only when Linux can exclude running users."""

import os
import re
import subprocess
import sys
from pathlib import Path

PROC = Path("/proc")
PACKAGE = "github:Unique-Divine/jiyuu"
RELEASE = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+")


def version(name: str) -> tuple[int, ...]:
    return tuple(map(int, name.split(".")))


def client_files(root: Path) -> set[Path]:
    return {
        root / ".claude.json",
        root / ".mcp.json",
        root / ".claude/settings.json",
        root / ".claude/settings.local.json",
        root / ".claude/hooks.json",
        root / ".codex/config.toml",
        root / ".codex/hooks.json",
        root / ".cursor/mcp.json",
        root / ".cursor/hooks.json",
        root / ".cursor/cli-config.json",
        root / ".config/Cursor/User/settings.json",
    }


def references(tracked: set[Path]) -> dict[str, Path] | None:
    files = client_files(Path.home()) | tracked
    for path in tracked:
        files.update(client_files(path.parent))
    for variable, names in (
        (
            "CLAUDE_CONFIG_DIR",
            (".claude.json", "settings.json", "settings.local.json", "hooks.json"),
        ),
        ("CODEX_HOME", ("config.toml", "hooks.json")),
    ):
        if directory := os.getenv(variable):
            files.update(Path(directory) / name for name in names)

    protected = {}
    folder = re.compile(rf"github-unique-divine-jiyuu/({RELEASE.pattern})(?![\d.])")
    for path in files:
        try:
            text = path.read_text(encoding="utf-8")
        except FileNotFoundError:
            if path not in tracked and not path.is_symlink():
                continue
            print(f"Cannot read {path}")
            return None
        except (OSError, UnicodeError):
            print(f"Cannot read {path}")
            return None
        for number in folder.findall(text):
            protected[number] = path
        if path in tracked and PACKAGE in text:
            # Keep ambiguous pins in inline tables and .tool-versions too.
            for number in RELEASE.findall(text):
                protected[number] = path
    return protected


def running(binary: Path) -> bool:
    target = binary.stat()
    for process in PROC.iterdir():
        if not process.name.isdecimal():
            continue
        try:
            if process.stat().st_uid != os.getuid():
                continue
            if os.path.samestat(target, (process / "exe").stat()):
                return True
        except OSError:
            # Agents can hide exe, and zombies have no executable at all.
            try:
                if (process / "comm").read_bytes() != b"mori\n":
                    continue
            except OSError:
                continue
            try:
                status = (process / "status").read_bytes()
            except OSError:
                return True
            if not re.search(rb"^State:\s+Z\b", status, re.MULTILINE):
                return True
    return False


def main() -> None:
    if sys.platform != "linux":
        return
    root = Path.home() / ".local/share/mise/installs/github-unique-divine-jiyuu"
    try:
        selected = subprocess.check_output(
            ["mise", "which", "mori"], text=True, stderr=subprocess.DEVNULL
        ).strip()
        paths = subprocess.check_output(
            ["mise", "config", "ls", "--tracked-configs"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
    except (OSError, UnicodeError, subprocess.CalledProcessError):
        print("Keeping Mori installs because mise discovery failed")
        return
    tracked = {Path(line).expanduser() for line in paths.splitlines() if line}
    current = (root / "latest/mori").resolve(strict=True)
    if (
        current != Path(selected).resolve(strict=True)
        or current.parent.parent != root.resolve()
        or not RELEASE.fullmatch(current.parent.name)
        or not os.access(current, os.X_OK)
    ):
        print("Keeping Mori installs because mise selection and latest disagree")
        return

    protected = references(tracked)
    if protected is None:
        return
    for folder in root.iterdir():
        if folder.is_symlink() or not RELEASE.fullmatch(folder.name):
            continue
        if version(folder.name) >= version(current.parent.name):
            continue
        if folder.name in protected:
            print(f"Keeping {folder.name}: {protected[folder.name]}")
            continue
        binary = folder / "mori"
        if (
            binary.is_symlink()
            or not binary.is_file()
            or not os.access(binary, os.X_OK)
        ):
            continue
        try:
            if running(binary):
                continue
            # Also block concurrent exec where Linux enforces ETXTBSY.
            fd = os.open(binary, os.O_WRONLY | os.O_NOFOLLOW)
        except OSError as error:
            print(f"Keeping Mori {folder.name}: {error.strerror}")
            continue
        try:
            subprocess.run(
                ["mise", "uninstall", f"{PACKAGE}@{folder.name}"],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        finally:
            os.close(fd)


if __name__ == "__main__":
    main()
