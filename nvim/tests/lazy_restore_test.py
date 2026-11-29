import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import lazy_restore


def test_restore_reseeds_lock_and_disables_automatic_install(tmp_path, monkeypatch):
    original = b'{"plugin":{"commit":"pin"},"delayed":{"commit":"other-pin"}}\n'
    expected = {"plugin": "pin", "delayed": "other-pin"}
    heads = {}
    calls = []

    def nvim(command, *, env, check, timeout):
        lock = Path(env["DOTFILES_NVIM_RESTORE_LOCK"])
        assert lock.read_bytes() == original
        mode = env["DOTFILES_NVIM_RESTORE_INSTALL"]
        calls.append(mode)
        if mode == "1":
            heads["plugin"] = "newer"
            if calls.count("1") == 2:
                heads["delayed"] = "other-pin"
        else:
            assert "+Lazy! restore plugin" in command
            if calls.count("0") == 2:
                heads["plugin"] = "pin"
        lock.write_bytes(b"rewritten by Lazy")
        return subprocess.CompletedProcess(command, 0)

    monkeypatch.setattr(lazy_restore, "git_head", lambda repo: heads.get(repo.name))
    monkeypatch.setattr(lazy_restore.subprocess, "run", nvim)
    lazy_restore.restore(tmp_path, original, expected)
    assert calls == ["1", "1", "0", "0"]


def test_no_restore_when_any_clone_is_still_missing(tmp_path, monkeypatch):
    calls = []

    def nvim(command, *, env, check, timeout):
        calls.append(env["DOTFILES_NVIM_RESTORE_INSTALL"])

    monkeypatch.setattr(lazy_restore, "git_head", lambda repo: None)
    monkeypatch.setattr(lazy_restore.subprocess, "run", nvim)
    with pytest.raises(RuntimeError, match="Missing Lazy checkouts: plugin"):
        lazy_restore.restore(tmp_path, b"{}", {"plugin": "pin"})
    assert calls == ["1", "1"]


@pytest.mark.parametrize(
    "message, attempts",
    [("Failure when receiving data", 3), ("repository not found", 1)],
)
def test_git_retries_only_transient_failures(tmp_path, monkeypatch, message, attempts):
    calls = []

    def git(command, *, cwd, capture_output, text, timeout, check, env):
        assert env["GIT_TERMINAL_PROMPT"] == "0"
        calls.append(command)
        return subprocess.CompletedProcess(command, 128, stderr=message)

    monkeypatch.setattr(lazy_restore.subprocess, "run", git)
    monkeypatch.setattr(lazy_restore.time, "sleep", lambda seconds: None)
    with pytest.raises(RuntimeError, match=message):
        lazy_restore.retry_git(["fetch", "origin"], tmp_path)
    assert len(calls) == attempts
