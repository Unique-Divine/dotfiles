"""Shared inputs for the libghostty-vt publisher and build script."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys

VENDOR = Path(__file__).resolve().parents[1] / "vendor"
PIN = VENDOR / "libghostty-vt.release.json"
ZIG_VERSION = "0.16.0"
SETTINGS = {"optimize": "ReleaseFast", "simd": True, "emit-xcframework": False}
TARGETS = (
    "x86_64-unknown-linux-gnu",
    "aarch64-unknown-linux-gnu",
    "x86_64-unknown-linux-musl",
    "aarch64-unknown-linux-musl",
    "x86_64-apple-darwin",
    "aarch64-apple-darwin",
    "x86_64-pc-windows-msvc",
)


def source_commit():
    metadata = VENDOR / "libghostty-vt.vendor.json"
    return json.loads(metadata.read_bytes())["source_commit"]


def raise_error(error):
    raise error


def fingerprint(vendor=VENDOR):
    digest = hashlib.sha256()
    digest.update(json.dumps([ZIG_VERSION, SETTINGS], sort_keys=True).encode())
    recipe = VENDOR.parent / "crates/ghostty-vt/source.rs"
    digest.update(hashlib.sha256(recipe.read_bytes().replace(b"\r\n", b"\n")).digest())
    paths = [vendor / "libghostty-vt.vendor.json"]
    for root in (vendor / "libghostty-vt", vendor / "patches/libghostty-vt"):
        for folder, dirs, files in os.walk(root, onerror=raise_error):
            if Path(folder) == root:
                dirs[:] = sorted(set(dirs) - {".zig-cache", "zig-out", "zig-pkg"})
            paths.extend(Path(folder) / name for name in files)

    # Sort POSIX paths even on Windows. Git can check out text with CRLF.
    for name in sorted(path.relative_to(vendor).as_posix() for path in paths):
        data = (vendor / name).read_bytes()
        if b"\0" not in data:
            data = data.replace(b"\r\n", b"\n")
        digest.update(name.encode() + b"\0" + hashlib.sha256(data).digest())
    return digest.hexdigest()


def check_pin(manifest):
    if not isinstance(manifest, dict):
        raise ValueError("expected a libghostty-vt manifest object")
    for key, pattern in (
        ("version", r"v\d+\.\d+\.\d+-ud\.\d+"),
        ("source_commit", "[0-9a-f]{40}"),
        ("fingerprint", "[0-9a-f]{64}"),
    ):
        value = manifest.get(key)
        if not isinstance(value, str) or not re.fullmatch(pattern, value):
            raise ValueError(f"invalid libghostty-vt {key}")
    targets = manifest.get("targets")
    if not isinstance(targets, dict) or set(targets) != set(TARGETS):
        raise ValueError("expected all seven libghostty-vt targets")
    for target, checksum in targets.items():
        if not isinstance(checksum, str) or not re.fullmatch("[0-9a-f]{64}", checksum):
            raise ValueError(f"invalid libghostty-vt checksum for {target}")
    return (
        manifest["source_commit"] == source_commit()
        and manifest.get("zig_version") == ZIG_VERSION
        and manifest.get("settings") == SETTINGS
        and manifest["fingerprint"] == fingerprint()
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-pin", action="store_true")
    args = parser.parse_args()
    try:
        if not args.check_pin:
            print(fingerprint())
        elif not PIN.exists() or not check_pin(json.loads(PIN.read_bytes())):
            print("Missing or stale libghostty-vt release pin", file=sys.stderr)
            return 1
    except (ValueError, OSError, KeyError) as error:
        parser.error(str(error))
    return 0


if __name__ == "__main__":
    sys.exit(main())
