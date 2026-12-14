import json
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
    workspace: tuple[Path, Path, Path],
    mode: str,
    platform: str = "linux/base",
    *,
    use_xdg: bool = True,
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
        env={
            **os.environ,
            "HOME": str(home),
            "XDG_CONFIG_HOME": str(config) if use_xdg else "",
        },
        capture_output=True,
        text=True,
        check=False,
    )


def write_links(
    dotfiles: Path, *records: dict[str, str], manifest: str = "managed-links.jsonl"
) -> None:
    (dotfiles / "zsh" / manifest).write_text(
        "".join(f"{json.dumps(record)}\n" for record in records)
    )


def test_check_is_read_only_and_reports_drift(
    workspace: tuple[Path, Path, Path],
) -> None:
    dotfiles, home, _ = workspace
    write_links(dotfiles, {"src": "source", "dst": ".config/tool name"})
    dst = home / ".config/tool name"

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
    write_links(
        dotfiles,
        {"src": "source", "dst": "shared"},
        {
            "src": "source",
            "dst": "$XDG_CONFIG_HOME/ghostty/config.ghostty",
            "os": "linux/base",
        },
        *(
            {"src": "source", "dst": f"selected/{scope}", "os": scope}
            for scope in ("linux/base", "linux/wsl", "mac", "windows")
        ),
    )
    dst = config / "ghostty/config.ghostty"
    dst.parent.mkdir(parents=True)
    dst.write_text("original\n")

    for _ in range(2):
        applied = run_links(workspace, "apply", platform)
        assert applied.returncode == 0, applied.stderr

    assert (home / "shared").readlink() == dotfiles / "source"
    assert (home / "selected" / platform).is_symlink()
    assert sum(path.is_symlink() for path in (home / "selected").rglob("*")) == 1
    assert run_links(workspace, "check", platform).returncode == 0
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
    write_links(dotfiles)
    write_links(
        dotfiles,
        {"src": "source", "dst": "retired"},
        {"src": "source", "dst": "local"},
        manifest="retired-links.jsonl",
    )
    retired = home / "retired"
    retired.symlink_to(dotfiles / "source")
    local = home / "local"
    local.write_text("mine\n")

    applied = run_links(workspace, "apply")
    assert applied.returncode == 0, applied.stderr
    assert not retired.is_symlink()
    assert local.read_text() == "mine\n"


def test_xdg_fallback_matches_zshenv(workspace: tuple[Path, Path, Path]) -> None:
    dotfiles, home, _ = workspace
    write_links(
        dotfiles, {"src": "source", "dst": "$XDG_CONFIG_HOME/ghostty/config.ghostty"}
    )

    applied = run_links(workspace, "apply", use_xdg=False)

    assert applied.returncode == 0, applied.stderr
    assert (home / ".config/ghostty/config.ghostty").is_symlink()


@pytest.mark.parametrize(
    ("record", "message"),
    [
        ("{", "Expecting property name"),
        ('{"src":"source","dst":"second","platform":"mac"}', "only src, dst, and os"),
        ('{"src":"source","dst":"second","os":"linux/native"}', "unknown os selector"),
        ('{"src":"source","dst":"one","dst":"two"}', "duplicate field"),
        ('{"src":"../source","dst":"second"}', "expected a relative path"),
        ('{"src":"source","dst":"first"}', "is already set at"),
    ],
)
def test_invalid_manifest_cannot_make_partial_changes(
    workspace: tuple[Path, Path, Path], record: str, message: str
) -> None:
    dotfiles, home, _ = workspace
    (dotfiles / "zsh/managed-links.jsonl").write_text(
        '{"src":"source","dst":"first"}\n' + record + "\n"
    )

    result = run_links(workspace, "apply")

    assert result.returncode == 1
    assert "managed-links.jsonl:2" in result.stderr
    assert message in result.stderr
    assert not (home / "first").exists()


def test_retired_manifest_is_validated_before_apply(
    workspace: tuple[Path, Path, Path],
) -> None:
    dotfiles, home, _ = workspace
    write_links(dotfiles, {"src": "source", "dst": "first"})
    write_links(
        dotfiles, {"src": "source", "dst": "first"}, manifest="retired-links.jsonl"
    )

    result = run_links(workspace, "apply")

    assert result.returncode == 1
    assert "retired-links.jsonl:1" in result.stderr
    assert "managed-links.jsonl:1" in result.stderr
    assert not (home / "first").exists()
