import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import lazy_restore


def git(repo, *arguments):
    return subprocess.run(
        ["git", "-C", str(repo), *arguments],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


def make_repository(repo):
    repo.mkdir(parents=True)
    git(repo, "init", "-q")
    git(repo, "config", "user.name", "Fixture")
    git(repo, "config", "user.email", "fixture@example.com")
    git(repo, "commit", "--allow-empty", "-m", "Pin")
    pin = git(repo, "rev-parse", "HEAD")
    git(repo, "commit", "--allow-empty", "-m", "Newer")
    return pin


@pytest.mark.parametrize("allow_delayed", [True, False])
def test_managed_restore(tmp_path, allow_delayed):
    config = tmp_path / "config/nvim"
    config.mkdir(parents=True)
    plugins = tmp_path / "data/nvim/lazy"
    lazy = make_repository(plugins / "lazy.nvim")
    git(plugins / "lazy.nvim", "checkout", "--detach", lazy)
    sources = tmp_path / "sources"
    pin = make_repository(sources / "plugin")
    delayed_pin = make_repository(sources / "delayed")
    lock = config / "lazy-lock.json"
    original = json.dumps(
        {
            "lazy.nvim": {"commit": lazy},
            "plugin": {"commit": pin},
            "delayed": {"commit": delayed_pin},
        }
    )
    lock.write_text(original)
    script = config / "lazy_restore.py"
    shutil.copy(lazy_restore.__file__, script)

    # The fixture uses a real Neovim process and local Git repositories. It
    # rewrites the private lock and makes one clone appear on the second start.
    (config / "init.lua").write_text("""
local working = assert(vim.env.DOTFILES_NVIM_RESTORE_LOCK)
local original = vim.fn.readfile(assert(vim.env.FIXTURE_LOCK))
assert(vim.deep_equal(original, vim.fn.readfile(working)))
local expected = vim.json.decode(table.concat(original, '\\n'))
vim.fn.writefile({ 'rewritten' }, working)
local trace = assert(vim.env.FIXTURE_TRACE)
local mode = vim.env.DOTFILES_NVIM_RESTORE_INSTALL
vim.fn.writefile({ mode }, trace, 'a')
local function git(...)
  local result = vim.fn.system({ 'git', ... })
  assert(vim.v.shell_error == 0, result)
end
local function clone(name)
  local src = vim.env.FIXTURE_SOURCES .. '/' .. name
  local dst = vim.fn.stdpath('data') .. '/lazy/' .. name
  if not vim.uv.fs_stat(dst) then
    git('clone', '-q', src, dst)
  end
  return dst
end
local attempt = #vim.fn.readfile(trace)
if mode == '1' then
  clone('plugin')
  if attempt == 2 and vim.env.FIXTURE_ALLOW_DELAYED == 'yes' then
    git('-C', clone('delayed'), 'checkout', '--detach', expected.delayed.commit)
  end
else
  vim.api.nvim_create_user_command('Lazy', function(opts)
    assert(opts.bang and opts.args == 'restore plugin')
    if attempt == 4 then
      git('-C', clone('plugin'), 'checkout', '--detach', expected.plugin.commit)
    end
  end, { nargs = '*', bang = true })
end
""")
    trace = tmp_path / "trace"
    result = subprocess.run(
        [sys.executable, "-I", str(script)],
        cwd=tmp_path,
        env=dict(
            os.environ,
            HOME=str(tmp_path),
            XDG_CONFIG_HOME=str(tmp_path / "config"),
            XDG_DATA_HOME=str(tmp_path / "data"),
            XDG_STATE_HOME=str(tmp_path / "state"),
            XDG_CACHE_HOME=str(tmp_path / "cache"),
            NVIM_APPNAME="nvim",
            FIXTURE_LOCK=str(lock),
            FIXTURE_SOURCES=str(sources),
            FIXTURE_TRACE=str(trace),
            FIXTURE_ALLOW_DELAYED="yes" if allow_delayed else "no",
        ),
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    assert lock.read_text() == original
    if allow_delayed:
        assert result.returncode == 0, result.stderr
        assert trace.read_text().splitlines() == ["1", "1", "0", "0"]
        assert git(plugins / "plugin", "rev-parse", "HEAD") == pin
        assert git(plugins / "delayed", "rev-parse", "HEAD") == delayed_pin
    else:
        assert result.returncode == 1
        assert trace.read_text().splitlines() == ["1", "1"]
        assert "Missing Lazy checkouts: delayed" in result.stderr


def test_git_does_not_retry_permanent_failure(tmp_path, capsys):
    with pytest.raises(RuntimeError, match="does not exist"):
        lazy_restore.retry_git(["clone", str(tmp_path / "missing")], tmp_path)
    assert "Retrying" not in capsys.readouterr().out
