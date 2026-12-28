import json
import re
import runpy
import subprocess
import sys
from pathlib import Path

import pytest
import statusline


def plain(session: dict[str, object]) -> str:
    return re.sub(r"\033\[[0-9;]*m", "", statusline.render(session))


def test_reads_session_json_from_stdin() -> None:
    session = {"model": {"display_name": "Opus 5.6"}, "effort": {"level": "medium"}}
    out = subprocess.run(
        [sys.executable, statusline.__file__],
        input=json.dumps(session),
        capture_output=True,
        encoding="utf-8",
        check=True,
        timeout=5,
    ).stdout
    assert out == "\033[38;5;166m\U000f06a9 Opus 5.6 (m)\033[0m"


def test_segments_and_order(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    repo = tmp_path / "code" / "repo"
    repo.mkdir(parents=True)

    def git(*args: str) -> str:
        identity = ["-c", "user.name=t", "-c", "user.email=t@t"]
        return subprocess.check_output(
            ["git", *identity, *args], cwd=repo, text=True
        ).strip()

    git("init", "-q", "-b", "ud/sync")
    git("commit", "-q", "--allow-empty", "-m", "init")
    session = {
        "workspace": {"current_dir": str(repo)},
        "vim": {"mode": "INSERT"},
        "model": {"display_name": "Opus 5.6"},
        "effort": {"level": "medium"},
        "context_window": {"used_percentage": 22},
    }
    rest = "~/code/repo  \U000f06a9 Opus 5.6 (m)  \U000f09d1 22%  \ue0a0 "
    assert plain(session) == f" 入れる  {rest}ud/sync"
    session["vim"] = {"mode": "NORMAL"}
    assert plain(session) == f" 普通  {rest}ud/sync"
    git("checkout", "-q", "--detach")
    assert plain(session) == f" 普通  {rest}{git('rev-parse', '--short', 'HEAD')}"


def test_leaves_out_segments_without_data(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    session = {
        "workspace": {"current_dir": str(tmp_path)},
        "context_window": {"used_percentage": None},
    }
    assert plain(session) == "~"
    assert plain({}) == ""


@pytest.mark.parametrize(
    "level,label", [*statusline.EFFORT_LABELS.items(), ("future", "future")]
)
def test_effort(level: str, label: str) -> None:
    session = {"model": {"id": "opus"}, "effort": {"level": level}}
    assert plain(session) == f"\U000f06a9 opus ({label})"


def test_effort_labels_match_codex() -> None:
    codex = Path(__file__).parents[1] / "codex/statusline.py"
    assert statusline.EFFORT_LABELS == runpy.run_path(str(codex))["EFFORT_LABELS"]


@pytest.mark.parametrize("used,sgr", [(49, 36), (50, 33), (71, 33), (72, 31)])
def test_context_color(used: int, sgr: int) -> None:
    session = {"context_window": {"used_percentage": used}}
    assert statusline.render(session) == f"\033[{sgr}m\U000f09d1 {used}%\033[0m"
