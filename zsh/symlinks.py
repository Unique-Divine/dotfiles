"""Apply or check the dotfiles link manifests."""

import argparse
import json
import os
import sys
from dataclasses import dataclass
from pathlib import Path, PureWindowsPath
from tempfile import TemporaryDirectory

PLATFORMS = {"linux/base", "linux/wsl", "mac", "windows"}
XDG_PREFIX = "$XDG_CONFIG_HOME/"


@dataclass(frozen=True)
class Link:
    src: Path
    dst: Path
    native: bool


def relative_path(value: object) -> Path:
    if not isinstance(value, str) or "\0" in value or "\\" in value:
        raise ValueError("expected a relative path with forward slashes")
    path = Path(value)
    if (
        not path.parts
        or path.anchor
        or ".." in path.parts
        or PureWindowsPath(value).drive
    ):
        raise ValueError(f"expected a relative path: {value!r}")
    return path


def unique_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    record: dict[str, object] = {}
    for key, value in pairs:
        if key in record:
            raise ValueError(f"duplicate field {key!r}")
        record[key] = value
    return record


def read_links(
    manifest: Path,
    dotfiles: Path,
    home: Path,
    config: Path,
    platform: str,
    claimed: dict[Path, str],
) -> list[Link]:
    links: list[Link] = []
    for number, line in enumerate(manifest.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        location = f"{manifest}:{number}"
        try:
            record = json.loads(line, object_pairs_hook=unique_keys)
            if not isinstance(record, dict) or not {"src", "dst"} <= record.keys():
                raise ValueError("expected an object with src and dst")
            if record.keys() - {"src", "dst", "os"}:
                raise ValueError("only src, dst, and os fields are supported")
            scope = record.get("os")
            if "os" in record and (
                not isinstance(scope, str) or scope not in PLATFORMS
            ):
                raise ValueError(f"unknown os selector: {scope!r}")
            src = dotfiles / relative_path(record["src"])
            dst_value = record["dst"]
            if isinstance(dst_value, str) and dst_value.startswith(XDG_PREFIX):
                dst = config / relative_path(dst_value.removeprefix(XDG_PREFIX))
            else:
                if isinstance(dst_value, str) and dst_value.startswith("$"):
                    raise ValueError(f"unsupported destination prefix: {dst_value!r}")
                dst = home / relative_path(dst_value)
        except ValueError as error:
            raise ValueError(f"{location}: {error}") from error

        if scope is not None and scope != platform:
            continue
        if dst in claimed:
            raise ValueError(
                f"{location}: destination {dst} is already set at {claimed[dst]}"
            )
        claimed[dst] = location
        links.append(Link(src, dst, scope == "linux/base"))
    return links


def save_backup(dst: Path) -> None:
    number = 1
    while True:
        backup = dst.with_name(f"{dst.name}.~{number}~")
        try:
            if dst.is_symlink():
                backup.symlink_to(dst.readlink())
            else:
                os.link(dst, backup, follow_symlinks=False)
            return
        except FileExistsError:
            number += 1


def apply_link(link: Link) -> None:
    src, dst = link.src, link.dst
    if link.native and (not src.is_file() or src.is_symlink()):
        raise ValueError(
            f"managed link source is missing or is not a regular file: {src}"
        )
    if src.is_symlink() or (dst.is_symlink() and dst.readlink() == src):
        return
    if dst.is_dir() and not dst.is_symlink():
        raise ValueError(f"managed link destination is a directory: {dst}")

    dst.parent.mkdir(parents=True, exist_ok=True)
    if not os.path.lexists(dst):
        dst.symlink_to(src, target_is_directory=src.is_dir())
        return

    with TemporaryDirectory(prefix=".dotfiles-link-", dir=dst.parent) as directory:
        replacement = Path(directory) / "link"
        replacement.symlink_to(src, target_is_directory=src.is_dir())
        if link.native:
            save_backup(dst)
        replacement.replace(dst)


def check_links(links: list[Link]) -> int:
    failed = False
    for link in links:
        if not link.dst.is_symlink():
            print(
                f"managed link is missing: {link.dst} (repair: just sync)",
                file=sys.stderr,
            )
            failed = True
        elif link.dst.resolve() != link.src.resolve():
            print(
                f"managed link points to the wrong target: {link.dst} (repair: just sync)",
                file=sys.stderr,
            )
            failed = True
    return int(failed)


def retire_link(link: Link) -> None:
    if not link.dst.is_symlink() or not link.src.parent.is_dir():
        return
    try:
        if link.dst.resolve() == link.src.resolve():
            link.dst.unlink()
            print(f"removed retired link: {link.dst}")
    except (OSError, RuntimeError) as error:
        print(f"WARNING: could not retire link {link.dst}: {error}", file=sys.stderr)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("apply", "check"))
    parser.add_argument("--dotfiles", required=True, type=Path)
    parser.add_argument("--os", required=True, choices=sorted(PLATFORMS | {"other"}))
    args = parser.parse_args()
    dotfiles = args.dotfiles.absolute()
    home = Path.home()
    config = Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")
    manifests = dotfiles / "zsh"
    retired_manifest = manifests / "retired-links.jsonl"
    claimed: dict[Path, str] = {}
    try:
        links = read_links(
            manifests / "managed-links.jsonl", dotfiles, home, config, args.os, claimed
        )
        retired = (
            read_links(retired_manifest, dotfiles, home, config, args.os, claimed)
            if retired_manifest.exists()
            else []
        )
        if args.mode == "check":
            return check_links(links)
        for link in links:
            apply_link(link)
        for link in retired:
            retire_link(link)
    except (OSError, ValueError, RuntimeError) as error:
        print(f"dotfiles links: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
