"""Type-check Lua configs with lua-language-server, for `just lua-check`.

Each directory holds a .luarc.json that names its Lua version and types.
Pass directories to check those instead of the defaults.
"""

import filecmp
import json
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
DEFAULTS = [ROOT / "linux/omarchy/hypr", ROOT / "nvim"]
INSTALLED_TYPES = Path("/usr/share/hypr/stubs/hl.meta.lua")
VENDORED_TYPES = ROOT / "linux/omarchy/hypr/types/hl.meta.lua"


def types_problem(installed: Path, vendored: Path) -> str | None:
    """Return a message when the installed Hyprland has different types."""
    if not installed.exists() or filecmp.cmp(installed, vendored, shallow=False):
        return None
    return f"{vendored} differs from the installed Hyprland. Run `just lua-types-sync`."


def neovim_runtime() -> str:
    """Return the directory that holds Neovim's own types."""
    command = ["nvim", "--headless", "--clean", "+lua io.write(vim.env.VIMRUNTIME)", "+qa"]
    result = subprocess.run(command, capture_output=True, text=True, check=True)
    return (result.stdout or result.stderr).strip()


def check(directory: Path, env: dict[str, str]) -> list[str]:
    """Return one line per problem in a directory."""
    with tempfile.TemporaryDirectory() as temp:
        report = Path(temp) / "check.json"
        result = subprocess.run(
            [
                "lua-language-server",
                f"--check={directory}",
                "--checklevel=Warning",
                "--check_format=json",
                f"--check_out_path={report}",
                f"--logpath={temp}",
            ],
            capture_output=True,
            text=True,
            env=env,
        )
        # A clean check writes an empty list instead of an object.
        found = (json.loads(report.read_text()) if report.exists() else {}) or {}
    problems = [
        f"{unquote(urlparse(uri).path)}:{item['range']['start']['line'] + 1}: "
        f"{item['message']} ({item['code']})"
        for uri, items in found.items()
        for item in items
    ]
    if result.returncode and not problems:
        problems.append(f"{directory}: lua-language-server failed\n{result.stdout}{result.stderr}")
    return sorted(problems)


def main() -> int:
    directories = [Path(arg).resolve() for arg in sys.argv[1:]] or DEFAULTS
    env = {**os.environ, "VIMRUNTIME": neovim_runtime()}
    stale = types_problem(INSTALLED_TYPES, VENDORED_TYPES)
    problems = [stale] if stale else []
    with ThreadPoolExecutor() as pool:
        for found in pool.map(lambda directory: check(directory, env), directories):
            problems += found
    print("\n".join(problems) or "Lua types: no problems found")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
