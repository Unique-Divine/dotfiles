import json
import subprocess
import sys
from pathlib import Path

import pytest
import statusline


def test_stdio_discovery_and_read() -> None:
    state = {
        "thread": {
            "model": {"display_name": "GPT-6.3 Astra", "reasoning_level": "medium"}
        }
    }
    requests = [
        {"id": 1, "method": "initialize"},
        {"method": "notifications/initialized"},
        {"id": 2, "method": "tools/list"},
        {
            "id": 3,
            "method": "resources/read",
            "params": {
                "uri": "ui://codex-footer/footer",
                "_meta": {"com.openai/codex-statusline-state": state},
            },
        },
    ]
    proc = subprocess.run(
        [sys.executable, "-u", statusline.__file__],
        input="".join(json.dumps({"jsonrpc": "2.0", **r}) + "\n" for r in requests),
        capture_output=True,
        text=True,
        check=True,
        timeout=5,
    )
    init, tools, read = map(json.loads, proc.stdout.splitlines())
    assert init["result"]["serverInfo"]["name"] == "codex-footer"
    (tool,) = tools["result"]["tools"]
    assert tool["name"] == "statusline"
    assert tool["_meta"]["openai/ui"]["entrypoints"] == [
        {"type": "statusline", "resourceUri": "ui://codex-footer/footer"}
    ]
    (resource,) = read["result"]["contents"]
    assert resource["mimeType"] == "application/json"
    row = json.loads(resource["text"])
    assert row["props"]["gap"] == 2
    model, usage = row["children"]
    assert model["children"] == ["󰚩 GPT-6.3 Astra (m)"]
    assert usage["children"] == ["󰧑 0%"]
    assert usage["props"]["color"] == "cyan"


@pytest.mark.parametrize(
    "level,label",
    [
        ("none", "none"),
        ("minimal", "min"),
        ("low", "l"),
        ("medium", "m"),
        ("high", "h"),
        ("xhigh", "xh"),
        ("max", "max"),
        ("ultra", "ult"),
        ("persistent", "per"),
        ("future", "future"),
    ],
)
def test_effort(level: str, label: str) -> None:
    row = statusline.render({"thread": {"model": {"reasoning_level": level}}})
    assert row["children"][0]["children"] == [f"󰚩 Codex ({label})"]


@pytest.mark.parametrize(
    "used,color", [(49, "cyan"), (50, "yellow"), (71, "yellow"), (72, "red")]
)
def test_context(used: int, color: str) -> None:
    row = statusline.render(
        {"thread": {"usage": {"context": {"used_percentage": used}}}}
    )
    model, usage = row["children"]
    assert model["children"] == ["󰚩 Codex"]
    assert usage["children"] == [f"󰧑 {used}%"]
    assert usage["props"]["color"] == color


def test_workspace(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    cwd = tmp_path / "my repo"
    cwd.mkdir()

    def git(*args: str) -> str:
        return subprocess.check_output(["git", *args], cwd=cwd, text=True).strip()

    state = {
        "thread": {
            "workspace": {"cwd": str(cwd)},
            "usage": {"context": {"used_tokens": 1}},
        }
    }
    path, model = statusline.render(state)["children"]
    assert path["children"] == ["~/my repo"]
    assert model["children"] == ["󰚩 Codex"]
    git("init", "-b", "test")
    parts = statusline.render(state)["children"]
    assert parts[2]["children"] == [" test"]
    colors = [part["props"]["color"] for part in parts]
    assert colors == ["green", "cyan", "magenta"]
    git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.org",
        "commit",
        "--no-gpg-sign",
        "--allow-empty",
        "-m",
        "test",
    )
    git("checkout", "--detach")
    assert statusline.git_branch(str(cwd)) == git("rev-parse", "--short", "HEAD")
