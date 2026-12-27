"""Claude Code status line that follows the terminal theme.

Reads the session JSON that Claude Code passes on stdin and prints one line:
  <mode> <path> <model> <context> <branch>
A segment without data is left out. For the colors, see
adr/05-ansi-colors-statusline.md.

Usage: echo '{"workspace":{"current_dir":"/tmp"}}' | python3 statusline.py
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

MODE_LABELS = {"NORMAL": "普通", "INSERT": "入れる"}

# SGR codes for ANSI colors. The terminal theme picks the shades.
RED, GREEN, YELLOW, BLUE, MAGENTA, CYAN = "31", "32", "33", "34", "35", "36"
MODE_COLORS = {"NORMAL": GREEN, "INSERT": BLUE}
OMARCHY_COLORS = "~/.local/state/omarchy/current/theme/colors.toml"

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


def theme_orange() -> str:
    """Return the Omarchy theme's orange, which has no ANSI color, or a fixed one."""
    try:
        colors = Path(OMARCHY_COLORS).expanduser().read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        colors = ""
    match = re.search(r'^orange\s*=\s*"#([0-9a-fA-F]{6})"', colors, re.MULTILINE)
    if not match:
        return "38;5;166"
    red, green, blue = bytes.fromhex(match[1])
    return f"38;2;{red};{green};{blue}"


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
        parts.append(paint(BLUE, short_path(cwd)))

    model = session.get("model") or {}
    if name := model.get("display_name") or model.get("id"):
        # Claude Code omits effort for models without it.
        if effort := (session.get("effort") or {}).get("level"):
            name += f" ({EFFORT_LABELS.get(effort, effort)})"
        # Orange marks Claude, since the Codex footer shows its model in cyan.
        parts.append(paint(theme_orange(), f"󰚩 {name}"))

    # Null early in a session. Percent is of the model's full window.
    used = (session.get("context_window") or {}).get("used_percentage")
    if used is not None:
        percent = round(used)
        color = RED if percent >= 72 else YELLOW if percent >= 50 else CYAN
        parts.append(paint(color, f"󰧑 {percent}%"))

    if cwd and (branch := git_branch(cwd)):
        parts.append(paint(MAGENTA, f"\ue0a0 {branch}"))

    line = "  ".join(parts)
    if mode := (session.get("vim") or {}).get("mode"):
        # Reverse video (7) draws the label in the terminal's background color.
        style = f"1;7;{MODE_COLORS.get(mode, MAGENTA)}"
        line = f"{paint(style, f' {MODE_LABELS.get(mode, mode)} ')} {line}"
    return line


if __name__ == "__main__":
    print(render(json.load(sys.stdin)), end="")
