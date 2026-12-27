"""Claude Code status line, styled after the lualine setup in nvim/init.lua.

Reads the session JSON that Claude Code passes on stdin and prints one line:
  <mode> <path> <model> <context> <branch>
A segment without data is left out.

Usage: echo '{"workspace":{"current_dir":"/tmp"}}' | python3 statusline.py
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from typing import Any

MODE_LABELS = {"NORMAL": "普通", "INSERT": "入れる"}

# Onedark colors as SGR parameters.
BLUE = "97;175;239"
PURPLE = "198;120;221"
MODE_BACKGROUNDS = {"NORMAL": "152;195;121", "INSERT": BLUE}

# Keep these the same as EFFORT_LABELS in codex/statusline.py.
EFFORT_LABELS = {
    "none": "none",
    "minimal": "min",
    "low": "l",
    "medium": "m",
    "high": "h",
    "xhigh": "xh",
    "max": "max",
    "ultra": "ult",
    "persistent": "per",
}


def paint(sgr: str, text: str) -> str:
    return f"\033[{sgr}m{text}\033[0m"


def short_path(path: str) -> str:
    home = os.path.expanduser("~")
    if path == home or path.startswith(home + "/"):
        return "~" + path[len(home) :]
    return path


def git_branch(cwd: str) -> str:
    """Return the branch, the short commit when detached, or an empty string."""
    for args in (["branch", "--show-current"], ["rev-parse", "--short", "HEAD"]):
        try:
            result = subprocess.run(
                ["git", "--no-optional-locks", "-C", cwd, *args],
                check=False,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                errors="replace",
            )
        except OSError:
            return ""
        if result.returncode:
            return ""
        if branch := result.stdout.strip():
            return branch
    return ""


def render(session: dict[str, Any]) -> str:
    parts = []
    cwd = (session.get("workspace") or {}).get("current_dir") or session.get("cwd")
    if cwd:
        parts.append(paint(f"38;2;{BLUE}", short_path(cwd)))

    model = session.get("model") or {}
    if name := model.get("display_name") or model.get("id"):
        # Claude Code omits effort for models without it.
        if effort := (session.get("effort") or {}).get("level"):
            name += f" ({EFFORT_LABELS.get(effort, effort)})"
        # Orange marks Claude, since the Codex footer shows its model in cyan.
        parts.append(paint("38;5;166", f"󰚩 {name}"))

    # Null early in a session. Percent is of the model's full window.
    used = (session.get("context_window") or {}).get("used_percentage")
    if used is not None:
        percent = round(used)
        color = "31" if percent >= 72 else "33" if percent >= 50 else "36"
        parts.append(paint(color, f"󰧑 {percent}%"))

    if cwd and (branch := git_branch(cwd)):
        parts.append(paint(f"38;2;{PURPLE}", f"\ue0a0 {branch}"))

    line = "  ".join(parts)
    if mode := (session.get("vim") or {}).get("mode"):
        background = MODE_BACKGROUNDS.get(mode, PURPLE)
        badge = f" {MODE_LABELS.get(mode, mode)} "
        line = f"{paint(f'1;38;2;40;44;52;48;2;{background}', badge)} {line}"
    return line


if __name__ == "__main__":
    print(render(json.load(sys.stdin)), end="")
