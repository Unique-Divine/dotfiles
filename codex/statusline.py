"""A Codex statusline provider using newline-delimited MCP over stdio."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from typing import Any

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
URI = "ui://codex-footer/footer"
TOOL = {
    "name": "statusline",
    "title": "Dotfiles footer",
    "description": "Show the directory, model, Git branch and context usage in the Codex footer.",
    "inputSchema": {"type": "object", "properties": {}},
    "_meta": {
        "openai/ui": {"entrypoints": [{"type": "statusline", "resourceUri": URI}]}
    },
}


def git_branch(cwd: str) -> str:
    for args in (["branch", "--show-current"], ["rev-parse", "--short", "HEAD"]):
        try:
            result = subprocess.run(
                ["git", "--no-optional-locks", "-C", cwd, *args],
                check=False,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=0.25,
                text=True,
                errors="replace",
            )
        except (OSError, subprocess.TimeoutExpired):
            return ""
        if result.returncode:
            return ""
        if result.stdout.strip():
            return result.stdout.strip()
    return ""


def render(state: dict[str, Any]) -> dict[str, Any]:
    thread = state.get("thread", {})
    cwd = thread.get("workspace", {}).get("cwd")
    model = thread.get("model", {})
    parts = []
    # ANSI names follow the terminal theme; Codex's status-* colors do not.
    # See adr/05-ansi-colors-statusline.md.

    def add(value: str, color: str) -> None:
        parts.append({"type": "text", "props": {"color": color}, "children": [value]})

    if cwd:
        home = os.path.expanduser("~")
        path = (
            "~" + cwd[len(home) :] if cwd == home or cwd.startswith(home + "/") else cwd
        )
        add(path, "green")
    name = model.get("display_name") or model.get("id") or "Codex"
    effort = model.get("reasoning_level")
    if effort:
        name += f" ({EFFORT_LABELS.get(effort, effort)})"
    add(f"󰚩 {name}", "cyan")
    if cwd and (branch := git_branch(cwd)):
        add(f" {branch}", "magenta")
    context = thread.get("usage", {}).get("context", {})
    used = context.get("used_percentage")
    # A new thread has no token report yet. Match the built-in 0% display.
    if used is None and not context.get("used_tokens"):
        used = 0
    if used is not None:
        percent = round(used)
        add(
            f"󰧑 {percent}%",
            "red" if percent >= 72 else "yellow" if percent >= 50 else "cyan",
        )
    return {"type": "row", "props": {"gap": 2, "wrap": "wrap"}, "children": parts}


def respond(method: str, params: dict[str, Any]) -> dict[str, Any]:
    if method == "initialize":
        return {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": "codex-footer", "version": "1.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        if params.get("name") != TOOL["name"]:
            raise ValueError("Unknown tool name")
        return {
            "content": [{"type": "text", "text": f"The statusline resource is {URI}."}]
        }
    if method == "resources/list":
        return {
            "resources": [
                {"name": "footer", "uri": URI, "mimeType": "application/json"}
            ]
        }
    if method == "resources/templates/list":
        return {"resourceTemplates": []}
    if method == "resources/read":
        if params.get("uri") != URI:
            raise ValueError("Unknown resource URI")
        state = params.get("_meta", {}).get("com.openai/codex-statusline-state", {})
        return {
            "contents": [
                {
                    "uri": URI,
                    "mimeType": "application/json",
                    "text": json.dumps(render(state), ensure_ascii=False),
                }
            ]
        }
    raise KeyError(method)


def main() -> None:
    for line in sys.stdin.buffer:
        reply: dict[str, Any] = {"jsonrpc": "2.0", "id": None}
        try:
            request = json.loads(line)
            if not isinstance(request, dict) or not isinstance(
                request.get("method"), str
            ):
                reply["error"] = {"code": -32600, "message": "Invalid request"}
            elif "id" not in request:
                continue
            else:
                reply["id"] = request["id"]
                reply["result"] = respond(request["method"], request.get("params", {}))
        except json.JSONDecodeError:
            reply["error"] = {"code": -32700, "message": "Parse error"}
        except KeyError:
            reply["error"] = {"code": -32601, "message": "Method not found"}
        except (TypeError, ValueError, AttributeError):
            reply["error"] = {"code": -32602, "message": "Invalid parameters"}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    main()
