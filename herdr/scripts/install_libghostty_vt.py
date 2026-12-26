"""Fetch and verify a pinned libghostty-vt archive for Cargo or just."""

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen


RELEASES = "https://github.com/Unique-Divine/dotfiles/releases/download/libghostty-vt%2F"


def cache_root():
    if sys.platform == "win32":
        base = Path(os.environ["LOCALAPPDATA"]) / "Cache"
    elif sys.platform == "darwin":
        base = Path.home() / "Library/Caches"
    else:
        base = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    return base.resolve() / "herdr/libghostty-vt"


def default_target():
    if os.environ.get("CARGO_BUILD_TARGET"):
        return os.environ["CARGO_BUILD_TARGET"]
    info = subprocess.check_output(["rustc", "-vV"], text=True)
    for line in info.splitlines():
        if line.startswith("host: "):
            return line.split()[1]
    raise ValueError("rustc did not report a host target")


@contextmanager
def download_lock(directory):
    # Kernel locks are released even if Cargo interrupts the download.
    with (directory / ".lock").open("a+b") as lock:
        if os.name == "nt":
            import msvcrt

            while True:
                try:
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except PermissionError:
                    time.sleep(0.1)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for block in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def cargo_offline():
    # Cargo does not export --offline or --frozen. On Linux the parent
    # of build.rs is Cargo. Elsewhere use CARGO_NET_OFFLINE=true.
    if not sys.platform.startswith("linux"):
        return False
    try:
        status = Path(f"/proc/{os.getppid()}/status").read_text()
        pid = next(line.split()[1] for line in status.splitlines() if line.startswith("PPid:"))
        args = Path(f"/proc/{pid}/cmdline").read_bytes().split(b"\0")
    except (OSError, StopIteration):
        return False
    return offline_args(args)


def offline_args(args):
    args = iter(args)
    configured = False
    for arg in args:
        if arg == b"--":
            break
        if arg in (b"--offline", b"--frozen"):
            return True
        if arg == b"--config":
            setting = next(args, b"")
        elif arg.startswith(b"--config="):
            setting = arg[len(b"--config="):]
        else:
            continue
        key, _, value = setting.partition(b"=")
        if key.strip() == b"net.offline":
            configured = value.partition(b"#")[0].strip() == b"true"
    return configured


def offline():
    for key in ("CARGO_NET_OFFLINE", "LIBGHOSTTY_VT_OFFLINE"):
        value = os.environ.get(key, "false").lower()
        if value in ("1", "true", "yes", "on"):
            return True
        if value not in ("0", "false", "no", "off"):
            raise ValueError(f"invalid boolean for {key}")
    return False


def install(pin, target, force, *, offline_mode=False):
    version = pin["version"]
    expected = pin["targets"][target]
    directory = cache_root() / version / target
    name = "ghostty-vt-static.lib" if target.endswith("windows-msvc") else "libghostty-vt.a"
    archive = directory / name
    directory.mkdir(parents=True, exist_ok=True)
    with download_lock(directory):
        if not force and archive.is_file() and checksum(archive) == expected:
            return archive
        if offline_mode or offline():
            reason = "forced download" if force else "missing or corrupt archive"
            raise ValueError(f"offline: {reason} at {archive}. Run just install-libghostty-vt online")
        url = f"{RELEASES}{version}/{target}-{name}"
        with tempfile.TemporaryDirectory(dir=directory) as staging:
            download = Path(staging) / name
            with urlopen(url, timeout=60) as response, download.open("wb") as file:
                shutil.copyfileobj(response, file)
            if checksum(download) != expected:
                raise ValueError(f"SHA-256 mismatch for {target} at {url}")
            download.replace(archive)
    return archive


def main():
    from ghostty_inputs import PIN, check_pin

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--cargo", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    target = args.target or default_target()
    pin = json.loads(PIN.read_bytes())
    if not check_pin(pin):
        reason = "vendored libghostty-vt inputs differ from the release pin"
    elif target not in pin["targets"]:
        reason = f"no libghostty-vt release for {target}"
    else:
        no_network = args.offline or (args.cargo and cargo_offline())
        print(install(pin, target, args.force, offline_mode=no_network))
        return
    if not args.cargo:
        raise ValueError(f"{reason}. Run just build-libghostty-vt")
    print(f"{reason}, building from source", file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(f"libghostty-vt: {error}")
