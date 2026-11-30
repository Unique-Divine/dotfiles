"""Restore the checked-in Lazy revisions using the linked Neovim config."""

import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
from pathlib import Path

LAZY_URL = "https://github.com/folke/lazy.nvim.git"
CONFIG = Path(__file__).resolve().parent
GIT_TIMEOUT = 90
NVIM_TIMEOUT = 1200
NATIVE_BUILD_TIMEOUT = 300
NATIVE_BUILDS = (
    (
        "LuaSnip",
        ("install_jsregexp",),
        "deps/luasnip-jsregexp.so",
        "luaopen_jsregexp_core",
        ("lua/luasnip-jsregexp.lua",),
    ),
    (
        "telescope-fzf-native.nvim",
        (),
        "build/libfzf.dll" if os.name == "nt" else "build/libfzf.so",
        "fzf_parse_pattern",
        (),
    ),
)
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


def run_managed_process(
    command: list[str],
    *,
    env: dict[str, str],
    timeout: float,
    cwd: Path | None = None,
    capture_output: bool = False,
    stdin: int | None = None,
) -> subprocess.CompletedProcess[str]:
    # Stop workers before their checkout or working lock can be reused.
    posix = os.name == "posix"
    output = subprocess.PIPE if capture_output else None
    with subprocess.Popen(
        command,
        env=env,
        cwd=cwd,
        stdin=stdin,
        stdout=output,
        stderr=output,
        text=True,
        start_new_session=posix,
    ) as process:
        try:
            stdout, stderr = process.communicate(timeout=timeout)
        except (subprocess.TimeoutExpired, KeyboardInterrupt):
            try:
                if posix:
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            except ProcessLookupError:
                pass
            process.wait()
            raise
    return subprocess.CompletedProcess(command, process.returncode, stdout, stderr)


def retry_git(
    args: list[str], cwd: Path, *, clone_staging: Path | None = None
) -> None:
    for attempt in range(1, 4):
        try:
            result = run_managed_process(
                ["git", *args],
                cwd=cwd,
                capture_output=True,
                timeout=GIT_TIMEOUT,
                env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
            )
            if result.returncode == 0:
                return
            detail = result.stderr.strip()
            retryable = GIT_RECEIVE_ERROR.search(detail) is not None
        except subprocess.TimeoutExpired:
            detail = f"Git exceeded its {GIT_TIMEOUT}-second deadline"
            retryable = True
        if not retryable or attempt == 3:
            raise RuntimeError(detail or f"git {args[0]} failed")
        if clone_staging is not None and clone_staging.exists():
            # Git may leave a partial checkout when the timeout kills it.
            shutil.rmtree(clone_staging)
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
            clone_staging=staging,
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
            run_managed_process(
                ["nvim", "--headless", *commands, "+qa"],
                env=env,
                timeout=NVIM_TIMEOUT,
            ).check_returncode()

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


def native_error(
    repo: Path, library: str, symbol: str, extra_files: tuple[str, ...]
) -> str | None:
    for relative in (library, *extra_files):
        path = repo / relative
        if not path.is_file() or path.stat().st_size == 0:
            return f"missing or empty {path}"
    probe = (
        "assert(package.loadlib(vim.env.DOTFILES_NATIVE_LIBRARY, "
        "vim.env.DOTFILES_NATIVE_SYMBOL)); "
    )
    if repo.name == "LuaSnip":
        # LuaSnip falls back to a globally installed jsregexp on wrapper errors.
        probe += (
            "vim.opt.rtp:prepend(vim.env.DOTFILES_NATIVE_REPO); "
            "package.preload.jsregexp = function() "
            "error('global jsregexp disabled') end; "
            "local compile = require('luasnip.util.jsregexp'); "
            "assert(type(compile) == 'function', "
            "'LuaSnip jsregexp wrapper did not load'); "
            "local expression = assert(compile('^dotfiles$', '')); "
            "assert(expression:exec('dotfiles'), 'LuaSnip jsregexp did not match'); "
        )
    result = subprocess.run(
        [
            "nvim",
            "--headless",
            "-u",
            "NONE",
            "-i",
            "NONE",
            (
                f"+lua local ok, err = pcall(function() {probe}end); "
                "if not ok then io.stderr:write(tostring(err), '\\n'); "
                "vim.cmd.cquit() end"
            ),
            "+qa",
        ],
        env=dict(
            os.environ,
            DOTFILES_NATIVE_REPO=str(repo),
            DOTFILES_NATIVE_LIBRARY=str(repo / library),
            DOTFILES_NATIVE_SYMBOL=symbol,
        ),
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    if result.returncode:
        detail = result.stderr.strip()
        return f"cannot verify native artifact in {repo}: {detail}"
    return None


def build_native(repo: Path, targets: tuple[str, ...]) -> None:
    try:
        result = run_managed_process(
            ["make", "-B", "-j1", *targets],
            cwd=repo,
            env=dict(os.environ, GIT_TERMINAL_PROMPT="0"),
            stdin=subprocess.DEVNULL,
            timeout=NATIVE_BUILD_TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError(
            f"{repo.name} native build exceeded {NATIVE_BUILD_TIMEOUT} seconds"
        ) from None
    if result.returncode:
        raise RuntimeError(
            f"{repo.name} native build failed (exit {result.returncode})"
        )


def restore_native(plugins: Path, expected: dict[str, str]) -> None:
    for name, targets, library, symbol, extra_files in NATIVE_BUILDS:
        if name not in expected:
            continue
        revision = expected[name]
        repo = plugins / name
        stamp = plugins / f".dotfiles-native-{name}"
        native_problem = native_error(repo, library, symbol, extra_files)
        if native_problem or not stamp.is_file() or stamp.read_text() != revision:
            reason = native_problem or "no verified build for the pinned revision"
            print(f"Building {name} native artifact: {reason}", flush=True)
            stamp.unlink(missing_ok=True)
            build_native(repo, targets)
            if problem := native_error(repo, library, symbol, extra_files):
                raise RuntimeError(f"{name} native build did not verify: {problem}")
            stamp.write_text(revision)
        print(f"Verified {name} native artifact: {library}.", flush=True)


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
    print(f"Verified {len(expected)} Lazy revisions.", flush=True)
    restore_native(plugins, expected)
    return 0


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit("Lazy restore interrupted") from None
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        raise SystemExit(f"Lazy restore failed: {error}") from None
