"""Stage tested Cargo archives and generate the libghostty-vt release assets."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

import ghostty_inputs as inputs


def matrix(linux_only):
    runners = {
        "x86_64-unknown-linux": "ubuntu-24.04",
        "aarch64-unknown-linux": "ubuntu-24.04-arm",
        "x86_64-apple": "macos-15-intel",
        "aarch64-apple": "macos-latest",
        "x86_64-pc-windows": "windows-2022",
    }
    return {"include": [
        {"target": target, "runner": runners[target.rsplit("-", 1)[0]]}
        for target in inputs.TARGETS if not linux_only or "-linux-" in target
    ]}


def archive_name(target):
    return "ghostty-vt-static.lib" if target.endswith("-msvc") else "libghostty-vt.a"


def notices():
    source = inputs.VENDOR / "libghostty-vt"
    packages = source / "zig-pkg"
    texts = [
        "Ghostty\n" + (source / "LICENSE").read_text(),
        "Herdr patches\n" + (inputs.VENDOR.parent / "LICENSE").read_text(),
        "simdutf is distributed under Apache-2.0 (see Highway below).",
    ]
    # Zig unpacks the dependencies under their content hashes.
    for name, spec in (
        ("Highway", "pkg/highway/build.zig.zon"),
        ("Wuffs", "pkg/wuffs/build.zig.zon"),
        ("zlib", "pkg/zlib/build.zig.zon"),
        ("uucode", "build.zig.zon"),
    ):
        zon = (source / spec).read_text()
        prefix = "uucode-" if name == "uucode" else "N-V-"
        licenses = [
            path for path in sorted(packages.glob(prefix + "*/LICENSE*"))
            if path.parent.name in zon
        ]
        if not licenses:
            raise ValueError(f"missing license for {name}")
        for path in licenses:
            texts.append(f"{name} ({path.parent.name})\n{path.read_text()}")
    unicode_license, = packages.glob("aro-*/LICENSE-UNICODE")
    texts.append(unicode_license.read_text())
    texts.append("uucode UTF-8 decoder\nCopyright (c) 2008-2009 Bjoern Hoehrmann "
                 "<bjoern@hoehrmann.de>\nMIT License (see Ghostty above)")
    return "\n\n".join(texts)


def collect(target, cargo_dir, assets):
    archive = archive_name(target)
    builds = cargo_dir / target / "debug/build"
    # Refuse ambiguous outputs if the runner has reused a Cargo target directory.
    library, = builds.glob(f"ghostty-vt-*/out/zig-out/lib/{archive}")
    assets.mkdir(exist_ok=True)
    (assets / f"{target}.sha256").write_text(f"{sha256(library)}  {target}")
    shutil.copyfile(library, assets / f"{target}-{archive}")
    if target == "x86_64-unknown-linux-gnu":
        (assets / "LICENSES.txt").write_text(notices(), encoding="utf-8")


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def assemble(version, assets, provenance):
    files = {t: assets / f"{t}-{archive_name(t)}" for t in inputs.TARGETS}
    expected = set(files.values()) | {assets / "LICENSES.txt"}
    records = {target: assets / f"{target}.sha256" for target in files}
    if set(assets.iterdir()) != expected | set(records.values()):
        raise ValueError("expected seven libghostty-vt archives, build digests and LICENSES.txt")
    hashes = {}
    for target, path in files.items():
        hashes[target] = sha256(path)
        if records[target].read_text() != f"{hashes[target]}  {target}":
            raise ValueError(f"archive differs from tested build for {target}")
        with path.open("rb") as stream:
            if stream.read(8) != b"!<arch>\n" or not stream.read(1):
                raise ValueError(f"invalid static archive: {path}")
    manifest = {
        "version": version,
        "source_commit": inputs.source_commit(),
        "fingerprint": inputs.fingerprint(),
        "zig_version": inputs.ZIG_VERSION,
        "settings": inputs.SETTINGS,
        "targets": hashes,
    }
    if not inputs.check_pin(manifest):
        raise ValueError("libghostty-vt inputs changed during release")
    for record in records.values():
        record.unlink()
    pin = assets / inputs.PIN.name
    pin.write_text(json.dumps(manifest, indent=2) + "\n")
    build = assets / "provenance.json"
    build.write_text(json.dumps(provenance, indent=2) + "\n")
    (assets / "SHA256SUMS").write_text("".join(
        f"{sha256(path)}  {path.name}\n" for path in sorted(expected | {pin, build})
    ))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--matrix", action="store_true")
    mode.add_argument("--collect", choices=inputs.TARGETS)
    mode.add_argument("--assemble", metavar="VERSION")
    args = parser.parse_args()
    if args.matrix:
        print("matrix=" + json.dumps(matrix(os.environ["LINUX_ONLY"] == "true")))
        print("fingerprint=" + inputs.fingerprint())
    elif args.collect:
        zig = subprocess.check_output(["zig", "version"], text=True).strip()
        if zig != inputs.ZIG_VERSION:
            parser.error(f"expected Zig {inputs.ZIG_VERSION}, got {zig}")
        collect(args.collect, Path("target"), Path("assets-out"))
    else:
        assemble(args.assemble, Path("assets-out"), {
            "repository": os.environ["GITHUB_REPOSITORY"],
            "commit": os.environ["GITHUB_SHA"],
            "workflow": os.environ["GITHUB_WORKFLOW_REF"],
            "run_id": os.environ["GITHUB_RUN_ID"],
            "run_attempt": os.environ["GITHUB_RUN_ATTEMPT"],
            "targets": inputs.TARGETS,
        })
