"""Restore the checked-in Lazy revisions using the linked Neovim config."""

import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path

LAZY_URL = "https://github.com/folke/lazy.nvim.git"
CONFIG = Path(__file__).resolve().parent
GIT_RECEIVE_ERROR = re.compile(
    r"failure when receiving data|recv failure|connection reset|rpc failed|"
    r"early eof|unexpected disconnect|timed out|could not resolve host",
    re.IGNORECASE,
)


def git_head(repo: Path) -> str | None:
    if not (repo / ".git").exists():
        return None
    result = subprocess.run(
        ["git", "-C", str(repo), "rev-parse", "--verify", "HEAD"],
        capture_output=True,
        text=True,
        check=False,
    )
    return result.stdout.strip() if result.returncode == 0 else None


def retry_git(args: list[str], cwd: Path) -> None:
    for attempt in range(1, 4):
        try:
            result = subprocess.run(
                ["git", *args],
                cwd=cwd,
                capture_output=True,
                text=True,
                timeout=90,
                check=False,
                env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
            )
            if result.returncode == 0:
                return
            detail = result.stderr.strip()
            retryable = GIT_RECEIVE_ERROR.search(detail) is not None
        except subprocess.TimeoutExpired:
            detail = "Git exceeded its 90-second deadline"
            retryable = True
        if not retryable or attempt == 3:
            raise RuntimeError(detail or f"git {args[0]} failed")
        print(f"git {args[0]} attempt {attempt} failed. Retrying. {detail}", flush=True)
        time.sleep(attempt)


def pin_lazy(plugins: Path, revision: str) -> None:
    repo = plugins / "lazy.nvim"
    if git_head(repo) == revision:
        return
    if repo.exists():
        if not (repo / ".git").exists():
            raise RuntimeError(f"Expected a Git checkout at {repo}")
        subprocess.run(["git", "diff", "--quiet", "HEAD", "--"], cwd=repo, check=True)
        retry_git(["fetch", "--no-tags", "origin", revision], repo)
        retry_git(["checkout", "--detach", revision], repo)
        return

    plugins.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".lazy-pin-", dir=plugins) as temporary:
        staging = Path(temporary) / "lazy.nvim"
        retry_git(
            ["clone", "--no-checkout", "--filter=blob:none", LAZY_URL, str(staging)],
            Path(temporary),
        )
        retry_git(["checkout", "--detach", revision], staging)
        staging.rename(repo)


def restore(plugins: Path, original: bytes, expected: dict[str, str]) -> None:
    with tempfile.TemporaryDirectory(prefix="dotfiles-lazy-") as temporary:
        working_lock = Path(temporary) / "lazy-lock.json"

        def nvim(*commands: str, install: bool) -> None:
            working_lock.write_bytes(original)
            env = dict(
                os.environ,
                DOTFILES_NVIM_RESTORE_LOCK=str(working_lock),
                DOTFILES_NVIM_RESTORE_INSTALL="1" if install else "0",
            )
            subprocess.run(
                ["nvim", "--headless", *commands, "+qa"],
                env=env,
                check=True,
                timeout=1200,
            )

        def missing_checkouts() -> list[str]:
            return [
                name
                for name in expected
                if git_head(plugins / name) is None
                or (plugins / f"{name}.cloning").exists()
            ]

        missing = missing_checkouts()
        for attempt in range(1, 3):
            if not missing:
                break
            print(
                f"Lazy install attempt {attempt}. Missing {len(missing)} checkouts.",
                flush=True,
            )
            nvim(install=True)
            missing = missing_checkouts()
        if missing:
            raise RuntimeError(f"Missing Lazy checkouts: {', '.join(missing)}")

        def wrong_commits() -> list[str]:
            return [
                name
                for name, revision in expected.items()
                if git_head(plugins / name) != revision
            ]

        wrong = wrong_commits()
        for attempt in range(1, 3):
            if not wrong:
                break
            print(
                f"Lazy restore attempt {attempt}. Wrong commits: {', '.join(wrong)}",
                flush=True,
            )
            nvim("+Lazy! restore " + " ".join(wrong), install=False)
            wrong = wrong_commits()
        if wrong:
            raise RuntimeError(f"Wrong Lazy commits: {', '.join(wrong)}")
        if missing := missing_checkouts():
            raise RuntimeError(f"Incomplete Lazy checkouts: {', '.join(missing)}")


def main() -> int:
    paths = subprocess.run(
        [
            "nvim",
            "--headless",
            "-u",
            "NONE",
            "-i",
            "NONE",
            "+lua io.write(vim.fn.stdpath('config'), '\\n', vim.fn.stdpath('data'))",
            "+qa",
        ],
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    )
    config, data = paths.stdout.splitlines()
    if Path(config).resolve() != CONFIG:
        raise RuntimeError(f"Link {config} to {CONFIG} with just sync first")

    original = (CONFIG / "lazy-lock.json").read_bytes()
    expected = {name: pin["commit"] for name, pin in json.loads(original).items()}
    if any(
        not re.fullmatch(r"[A-Za-z0-9_.-]+", name)
        or name in (".", "..")
        or not re.fullmatch(r"[0-9a-f]{40}", revision)
        for name, revision in expected.items()
    ):
        raise RuntimeError("Unexpected plugin name or commit in lazy-lock.json")

    plugins = Path(data) / "lazy"
    lazy_revision = expected.get("lazy.nvim")
    if lazy_revision is None:
        raise RuntimeError("Missing lazy.nvim revision in lazy-lock.json")
    pin_lazy(plugins, lazy_revision)
    restore(plugins, original, expected)
    print(f"Verified {len(expected)} Lazy revisions.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        raise SystemExit(f"Lazy restore failed: {error}") from None
