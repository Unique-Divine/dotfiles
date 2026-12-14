"""Apply or check the dotfiles link manifests."""

import argparse
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

PLATFORMS = {"linux/base", "linux/wsl", "mac", "windows"}


@dataclass(frozen=True)
class Link:
    src: Path
    dst: Path
    native: bool


def read_links(
    manifest: Path, dotfiles: Path, home: Path, config: Path, platform: str
) -> list[Link]:
    links: list[Link] = []
    for number, line in enumerate(manifest.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        fields = line.split()
        if len(fields) not in (2, 3) or (
            len(fields) == 3 and fields[2] != "native-linux"
        ):
            raise ValueError(f"{manifest}:{number}: invalid managed link")
        src, dst = fields[:2]
        native = len(fields) == 3
        if native and platform != "linux/base":
            continue
        links.append(Link(dotfiles / src, (config if native else home) / dst, native))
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
    retired_manifest = manifests / "retired-links.txt"
    try:
        links = read_links(
            manifests / "managed-links.txt", dotfiles, home, config, args.os
        )
        retired = (
            read_links(retired_manifest, dotfiles, home, config, args.os)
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
