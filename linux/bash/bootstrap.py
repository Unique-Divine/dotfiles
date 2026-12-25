"""Provision the Linux interactive shell during sync, never during startup."""

import hashlib
import os
from pathlib import Path
import pwd
import re
import shutil
import subprocess
import sys
import tempfile

BLE = "ble-nightly-20261031+1529427"
SHA256 = "d80197ac0733872d1795134df8cd252d07f49813996312da0e40827e9abc451c"


def output(*args):
    return subprocess.check_output(args, text=True)


def write_changed(path, contents):
    if path.is_file() and path.read_text() == contents:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as tmp:
        tmp.write(contents)
    os.replace(tmp.name, path)


def install_editor(data):
    root = data / "dotfiles"
    root.mkdir(parents=True, exist_ok=True)
    dest = root / BLE
    if not (dest / "ble.sh").is_file():
        with tempfile.TemporaryDirectory(dir=root) as staging:
            archive = Path(staging) / "ble.tar.xz"
            url = f"https://github.com/akinomyoga/ble.sh/releases/download/nightly/{BLE}.tar.xz"
            subprocess.run(["curl", "-fsSL", "--retry", "3", url, "-o", archive], check=True)
            if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
                raise SystemExit("ble.sh checksum mismatch")
            subprocess.run(["tar", "-xJf", archive, "-C", staging], check=True)
            if dest.is_dir():
                dest.rename(Path(staging) / "incomplete")
            (Path(staging) / BLE).rename(dest)

    # Let ble.sh intercept the redraw request when fzf closes.
    bindings = output("fzf", "--bash")
    for name in ("key-bindings.bash", "completion.bash"):
        start = f"### {name} ###"
        end = f"### end: {name} ###"
        body, marker, _ = bindings.partition(start)[2].partition(end)
        if not marker or not body.strip():
            raise SystemExit(f"Unexpected fzf --bash output for {name}")
        body = body.replace(r"builtin printf '\e[5n'", r"printf '\e[5n'")
        write_changed(dest / "fzf" / name, body)
    link = root / "blesh"
    if link.resolve() != dest:
        with tempfile.TemporaryDirectory(dir=root) as staging:
            staged = Path(staging) / "blesh"
            staged.symlink_to(dest)
            staged.replace(link)


def completions(data):
    directory = data / "dotfiles/completions"
    # Bun selects the output language from SHELL even with a positional argument.
    script = subprocess.check_output(
        ["bun", "completions", "bash"], env={**os.environ, "SHELL": "/bin/bash"},
        text=True,
    )
    if "complete -F _bun_completions bun" not in script:
        raise SystemExit("Expected Bash completions from Bun")
    write_changed(directory / "bun", script)
    if shutil.which("go") and not shutil.which("gocomplete"):
        help_text = output("go", "help").partition("The commands are:")[2]
        commands = re.findall(r"^\s+([a-z]+)\s+", help_text.split(
            "Additional help topics")[0], re.M)
        if "build" in commands:
            write_changed(directory / "go", f"complete -o default -W '{' '.join(commands)}' go\n")


def ghostty_default(config):
    local = config / "ghostty/config"
    managed = config / "ghostty/config.ghostty"
    if not managed.is_file():
        return
    if local.exists() and re.search(r"^\s*command\s*=", local.read_text(), re.M):
        return
    with local.open("a") as stream:
        stream.write("\ncommand = /bin/bash\n")


def defaults(home, state, config):
    account = pwd.getpwuid(os.getuid())
    # A fixture HOME or a staged image must never change the host account.
    if home.resolve() != Path(account.pw_dir).resolve():
        return
    marker = state / "dotfiles/bash-defaults"
    pending = state / "dotfiles/bash-first-install"
    if not marker.exists():
        ghostty_default(config)
        if pending.exists() and Path(account.pw_shell).name == "zsh":
            subprocess.run(["sudo", "usermod", "--shell", "/bin/bash", account.pw_name],
                           check=True)
        write_changed(marker, "1\n")
    pending.unlink(missing_ok=True)
    if Path("/run/systemd/system").is_dir() and shutil.which("systemctl"):
        if subprocess.run(["systemctl", "--user", "show-environment"],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            subprocess.run(["systemctl", "--user", "enable", "--now", "ssh-agent.service"],
                           check=True)


def main():
    if sys.platform != "linux":
        return
    home = Path.home()
    data = Path(os.getenv("XDG_DATA_HOME") or home / ".local/share")
    state = Path(os.getenv("XDG_STATE_HOME") or home / ".local/state")
    config = Path(os.getenv("XDG_CONFIG_HOME") or home / ".config")
    if "--check" in sys.argv:
        required = ["blesh/ble.sh", "blesh/fzf/key-bindings.bash",
                    "blesh/fzf/completion.bash", "completions/bun"]
        for name in required:
            if not (data / "dotfiles" / name).is_file():
                raise SystemExit(f"Missing {name}. Run just sync")
        if (state / "dotfiles/bash-first-install").exists():
            raise SystemExit("Bash defaults pending. Run just sync")
        if not Path("/usr/share/bash-completion/bash_completion").exists():
            raise SystemExit("Missing bash-completion. Run just i-bash")
        return
    install_editor(data)
    completions(data)
    defaults(home, state, config)


if __name__ == "__main__":
    main()
