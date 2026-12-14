import os
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).with_name("symlinks.py")


@pytest.fixture
def workspace(tmp_path: Path) -> tuple[Path, Path, Path]:
    dotfiles = tmp_path / "dotfiles checkout"
    home = tmp_path / "test home"
    config = tmp_path / "xdg config"
    (dotfiles / "zsh").mkdir(parents=True)
    home.mkdir()
    (dotfiles / "source").write_text("repo config\n")
    return dotfiles, home, config


def run_links(
    workspace: tuple[Path, Path, Path], mode: str, platform: str = "linux/base"
) -> subprocess.CompletedProcess[str]:
    dotfiles, home, config = workspace
    return subprocess.run(
        [
            sys.executable,
            str(SCRIPT),
            mode,
            "--dotfiles",
            str(dotfiles),
            "--os",
            platform,
        ],
        env={**os.environ, "HOME": str(home), "XDG_CONFIG_HOME": str(config)},
        capture_output=True,
        text=True,
        check=False,
    )


def test_check_is_read_only_and_reports_drift(
    workspace: tuple[Path, Path, Path],
) -> None:
    dotfiles, home, _ = workspace
    (dotfiles / "zsh/managed-links.txt").write_text("source .config/tool\n")
    dst = home / ".config/tool"

    checked = run_links(workspace, "check")
    assert checked.returncode == 1
    assert "managed link is missing" in checked.stderr
    assert not dst.parent.exists()

    applied = run_links(workspace, "apply")
    assert applied.returncode == 0, applied.stderr
    assert run_links(workspace, "check").returncode == 0

    dst.unlink()
    dst.symlink_to(home / "other")
    checked = run_links(workspace, "check")
    assert checked.returncode == 1
    assert "wrong target" in checked.stderr
    assert dst.readlink() == home / "other"


@pytest.mark.parametrize("platform", ["linux/base", "linux/wsl", "mac", "windows"])
def test_platform_filter_and_native_backup(
    workspace: tuple[Path, Path, Path], platform: str
) -> None:
    dotfiles, home, config = workspace
    (dotfiles / "zsh/managed-links.txt").write_text(
        "source shared\nsource ghostty/config.ghostty native-linux\n"
    )
    dst = config / "ghostty/config.ghostty"
    dst.parent.mkdir(parents=True)
    dst.write_text("original\n")

    for _ in range(2):
        applied = run_links(workspace, "apply", platform)
        assert applied.returncode == 0, applied.stderr

    assert (home / "shared").readlink() == dotfiles / "source"
    backup = dst.with_name("config.ghostty.~1~")
    if platform == "linux/base":
        assert dst.readlink() == dotfiles / "source"
        assert backup.read_text() == "original\n"
        assert not dst.with_name("config.ghostty.~2~").exists()
    else:
        assert not dst.is_symlink()
        assert dst.read_text() == "original\n"
        assert not backup.exists()


def test_retirement_only_removes_expected_link(
    workspace: tuple[Path, Path, Path],
) -> None:
    dotfiles, home, _ = workspace
    (dotfiles / "zsh/managed-links.txt").write_text("")
    (dotfiles / "zsh/retired-links.txt").write_text("source retired\nsource local\n")
    retired = home / "retired"
    retired.symlink_to(dotfiles / "source")
    local = home / "local"
    local.write_text("mine\n")

    applied = run_links(workspace, "apply")
    assert applied.returncode == 0, applied.stderr
    assert not retired.is_symlink()
    assert local.read_text() == "mine\n"
