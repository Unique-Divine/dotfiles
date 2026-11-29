import json
import os
import shutil
import subprocess
import sys
import time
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


@pytest.mark.skipif(os.name != "posix", reason="uses a Unix Git transport fixture")
def test_pin_lazy_retries_timed_out_clone(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = tmp_path / "source"
    pin = make_repository(source)
    actual_git = shutil.which("git")
    assert actual_git is not None

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    git_proxy = bin_dir / "git"
    upload_pack = bin_dir / "slow-upload-pack"
    started = tmp_path / "clone-started"
    git_proxy.write_text(
        '#!/bin/sh\n'
        'if [ "$1" = clone ] && [ ! -e "$FIXTURE_STARTED" ]; then\n'
        '  shift\n'
        '  exec "$FIXTURE_GIT" clone --upload-pack="$FIXTURE_UPLOAD_PACK" "$@"\n'
        'fi\n'
        'exec "$FIXTURE_GIT" "$@"\n'
    )
    upload_pack.write_text(
        '#!/bin/sh\n'
        'test -d lazy.nvim/.git || exit 1\n'
        'touch "$FIXTURE_STARTED"\n'
        'exec sleep 2\n'
    )
    git_proxy.chmod(0o700)
    upload_pack.chmod(0o700)
    monkeypatch.setenv("PATH", f"{bin_dir}{os.pathsep}{os.environ['PATH']}")
    monkeypatch.setenv("FIXTURE_GIT", actual_git)
    monkeypatch.setenv("FIXTURE_STARTED", str(started))
    monkeypatch.setenv("FIXTURE_UPLOAD_PACK", str(upload_pack))
    monkeypatch.setattr(lazy_restore, "LAZY_URL", source.as_uri())
    monkeypatch.setattr(lazy_restore, "GIT_TIMEOUT", 0.5)

    plugins = tmp_path / "plugins"
    lazy_restore.pin_lazy(plugins, pin)

    assert started.exists()
    assert sorted(path.name for path in plugins.iterdir()) == ["lazy.nvim"]
    assert git(plugins / "lazy.nvim", "rev-parse", "HEAD") == pin


@pytest.mark.skipif(os.name != "posix", reason="checks the Unix process group")
def test_restore_timeout_stops_neovim_children(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config = tmp_path / "config" / "nvim"
    config.mkdir(parents=True)
    (config / "init.lua").write_text("""
local command = [[
  printf '%s' "$DOTFILES_NVIM_RESTORE_LOCK" > "$FIXTURE_STARTED"
  sleep 1
  touch "$FIXTURE_ESCAPED"
]]
assert(vim.uv.spawn("/bin/sh", {args = {"-c", command}}, function() end))
vim.wait(3000, function() return false end)
""")
    for name in ("config", "data", "state", "cache"):
        monkeypatch.setenv(f"XDG_{name.upper()}_HOME", str(tmp_path / name))
    started = tmp_path / "started"
    escaped = tmp_path / "escaped"
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("NVIM_APPNAME", "nvim")
    monkeypatch.setenv("FIXTURE_STARTED", str(started))
    monkeypatch.setenv("FIXTURE_ESCAPED", str(escaped))
    monkeypatch.setattr(lazy_restore, "NVIM_TIMEOUT", 0.5)

    with pytest.raises(subprocess.TimeoutExpired):
        lazy_restore.restore(tmp_path / "plugins", b"{}\n", {"plugin": "a" * 40})

    working_lock = Path(started.read_text())
    assert working_lock.name == "lazy-lock.json"
    assert not working_lock.exists()
    time.sleep(1)
    assert not escaped.exists()


def native_fixture(plugins):
    for name, targets, library, symbol, extra_files in lazy_restore.NATIVE_BUILDS:
        repo = plugins / name
        repo.mkdir(parents=True)
        output = repo / library
        output.parent.mkdir(parents=True)
        (repo / "native.c").write_text(f"int {symbol}(void) {{ return 0; }}\n")
        if name == "LuaSnip":
            consumer = repo / "lua/luasnip/util/jsregexp.lua"
            consumer.parent.mkdir(parents=True)
            consumer.write_text(
                'local ok, wrapper = pcall(require, "luasnip-jsregexp")\n'
                'if not ok then wrapper = require("jsregexp") end\n'
                "return wrapper.compile or false\n"
            )
            (repo / "wrapper.lua").write_text("""
return {
  compile = function(pattern)
    return { exec = function(_, text) return text:match(pattern) end }
  end,
}
""")
        commands = [
            f"$(CC) -shared -fPIC native.c -o {library}",
            *(f"cp wrapper.lua {path}" for path in extra_files),
            "echo built >> builds.log",
        ]
        (repo / "Makefile").write_text(
            f"{targets[0] if targets else 'all'}:\n"
            + "".join(f"\t{command}\n" for command in commands)
        )


@pytest.mark.skipif(os.name != "posix", reason="uses a Unix C compiler fixture")
def test_native_restore_repairs_nonempty_luasnip_wrapper(tmp_path, monkeypatch):
    native_fixture(tmp_path)
    name = "LuaSnip"
    repo = tmp_path / name
    expected = {name: "a" * 40}
    wrapper = repo / "lua/luasnip-jsregexp.lua"
    library = repo / "deps/luasnip-jsregexp.so"
    stamp = tmp_path / f".dotfiles-native-{name}"
    lazy_restore.restore_native(tmp_path, expected)
    original_library = library.read_bytes()
    original_wrapper = wrapper.read_text()

    # A global fallback must not mask a broken generated wrapper.
    (tmp_path / "jsregexp.lua").write_text(original_wrapper)
    monkeypatch.setenv("LUA_PATH", str(tmp_path / "?.lua"))
    wrapper.write_text("local jsregexp =")
    assert stamp.read_text() == expected[name]
    assert library.read_bytes() == original_library

    lazy_restore.restore_native(tmp_path, expected)
    lazy_restore.restore_native(tmp_path, expected)

    assert wrapper.read_text() == original_wrapper
    assert (repo / "builds.log").read_text() == "built\nbuilt\n"
    assert stamp.read_text() == expected[name]


@pytest.mark.skipif(os.name != "posix", reason="uses a Unix C compiler fixture")
def test_native_restore_repairs_missing_or_unloadable_artifacts(tmp_path):
    native_fixture(tmp_path)
    luasnip = tmp_path / "LuaSnip"
    fzf = tmp_path / "telescope-fzf-native.nvim"
    expected = {luasnip.name: "a" * 40, fzf.name: "b" * 40}
    lazy_restore.restore_native(tmp_path, expected)
    lazy_restore.restore_native(tmp_path, expected)
    assert (luasnip / "builds.log").read_text() == "built\n"
    assert (fzf / "builds.log").read_text() == "built\n"

    (luasnip / "deps/luasnip-jsregexp.so").unlink()
    (fzf / "build/libfzf.so").write_text("incomplete native output")
    lazy_restore.restore_native(tmp_path, expected)
    assert (luasnip / "builds.log").read_text() == "built\nbuilt\n"
    assert (fzf / "builds.log").read_text() == "built\nbuilt\n"

    lazy_restore.restore_native(tmp_path, expected | {fzf.name: "c" * 40})
    assert (luasnip / "builds.log").read_text() == "built\nbuilt\n"
    assert (fzf / "builds.log").read_text() == "built\nbuilt\nbuilt\n"


@pytest.mark.parametrize(
    ("command", "message"),
    [
        ("false", "native build failed"),
        ("true", "native build did not verify"),
    ],
)
def test_native_restore_rejects_a_failed_build_or_missing_output(
    tmp_path, command, message
):
    name = "telescope-fzf-native.nvim"
    repo = tmp_path / name
    repo.mkdir()
    (repo / "Makefile").write_text(f"all:\n\t{command}\n")
    stamp = tmp_path / f".dotfiles-native-{name}"
    stamp.write_text("a" * 40)
    with pytest.raises(RuntimeError, match=message):
        lazy_restore.restore_native(tmp_path, {name: "a" * 40})
    assert not stamp.exists()


@pytest.mark.skipif(os.name != "posix", reason="checks the Unix process group")
def test_timeout_stops_native_build_children(tmp_path, monkeypatch):
    (tmp_path / "Makefile").write_text(
        "all:\n\ttouch started; sleep 1; touch escaped\n"
    )
    monkeypatch.setattr(lazy_restore, "NATIVE_BUILD_TIMEOUT", 0.25)
    with pytest.raises(RuntimeError, match="native build exceeded"):
        lazy_restore.build_native(tmp_path, ())
    assert (tmp_path / "started").exists()
    time.sleep(1)
    assert not (tmp_path / "escaped").exists()
