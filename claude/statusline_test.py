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


@pytest.fixture(autouse=True)
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("HOME", str(tmp_path))
    return tmp_path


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


def test_segments_and_order(home: Path) -> None:
    repo = home / "code" / "repo"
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


def test_leaves_out_segments_without_data(home: Path) -> None:
    session = {
        "workspace": {"current_dir": str(home)},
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


@pytest.mark.parametrize(
    "colors,sgr",
    [
        ('red = "#D14D41"\norange = "#d0772b"\n', "38;2;208;119;43"),
        ('red = "#D14D41"\n', "38;5;166"),
        ('orange = "tomato"\n', "38;5;166"),
        (None, "38;5;166"),
    ],
)
def test_model_uses_theme_orange(home: Path, colors: str | None, sgr: str) -> None:
    if colors is not None:
        path = home / ".local/state/omarchy/current/theme/colors.toml"
        path.parent.mkdir(parents=True)
        path.write_text(colors)
    session = {"model": {"id": "opus"}}
    assert statusline.render(session) == f"\033[{sgr}m\U000f06a9 opus\033[0m"


@pytest.mark.parametrize("mode,sgr", [("NORMAL", 32), ("INSERT", 34), ("VISUAL", 35)])
def test_other_segments_use_ansi_colors(home: Path, mode: str, sgr: int) -> None:
    subprocess.run(["git", "init", "-q", "-b", "main", str(home)], check=True)
    line = statusline.render({"cwd": str(home), "vim": {"mode": mode}})
    label = statusline.MODE_LABELS.get(mode, mode)
    assert line == (
        f"\033[1;7;{sgr}m {label} \033[0m \033[34m~\033[0m  \033[35m\ue0a0 main\033[0m"
    )
