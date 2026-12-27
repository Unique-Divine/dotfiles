import { expect, test } from "bun:test"
import {
  mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("interactive Bash loads shared shortcuts, history and the directory stack", () => {
  const home = mkdtempSync(join(tmpdir(), "bash home "))
  try {
    mkdirSync(join(home, "a", "b"), { recursive: true })
    writeFileSync(join(home, ".bash_aliases"), "alias la='ls -al'\n")
    const result = Bun.spawnSync([
      "bash", "--rcfile", join(import.meta.dir, "bashrc.sh"), "-ic", [
        "set -e",
        '[[ $HISTSIZE == 100000 && $HISTFILESIZE == 100000 ]]',
        '[[ ${BASH_ALIASES[rm]} == _dotfiles_trash_rm ]]',
        '[[ ${BASH_ALIASES[la]} == "ls -al" ]]',
        '[[ ${BASH_ALIASES[gst]} == "git status" ]]',
        "declare -F ssh_setup codex grep",
        "cd a/b",
        "cd ...",
        '[[ $PWD == "$HOME" ]]',
        "cd -1",
        '[[ $PWD == "$HOME/a/b" && ${#DIRSTACK[@]} == 2 ]]',
        "cd missing && exit 5",
        '[[ $PWD == "$HOME/a/b" && ${DIRSTACK[1]} == "$HOME" ]]',
      ].join("\n"),
    ], {
      cwd: home,
      env: { HOME: home, PATH: "/usr/bin:/bin", DOTFILES: join(import.meta.dir, "../..") },
    })
    expect(result.exitCode, result.stderr.toString()).toBe(0)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test.skipIf(process.platform !== "linux")(
  "history cleanup keeps the newest copy of each command and loses none",
  () => {
    const home = mkdtempSync(join(tmpdir(), "bash history "))
    const file = join(home, ".bash_history")
    const run = (command: string) => {
      const result = Bun.spawnSync([
        "bash", "--rcfile", join(import.meta.dir, "bashrc.sh"), "-ic", command,
      ], {
        cwd: home,
        env: {
          HOME: home, EDITOR: "true", PATH: `${home}/bin:/usr/bin:/bin`,
          DOTFILES: join(import.meta.dir, "../.."),
        },
      })
      expect(result.exitCode, result.stderr.toString()).toBe(0)
    }
    try {
      // Plain Bash can store here-documents as raw lines, so leave them alone.
      const raw = "cat <<END\nalpha\nEND\ncat <<END\nbeta\nEND\n"
      writeFileSync(file, raw, { mode: 0o600 })
      run("histedit")
      expect(readFileSync(file, "utf8")).toBe(raw)

      // Another pane saves a command just before the file is replaced.
      mkdirSync(join(home, "bin"))
      writeFileSync(
        join(home, "bin/mv"),
        `#!/bin/sh\necho late >>"$HOME/.bash_history"\nexec /usr/bin/mv "$@"\n`,
        { mode: 0o755 },
      )
      writeFileSync(file, "ls\ngit st\nls\n日本\ngit st\n")
      run("_dotfiles_dedupe_history")
      expect(readFileSync(file, "utf8")).toBe("ls\n日本\ngit st\nlate\n")
      expect(statSync(file).mode & 0o777).toBe(0o600)
      expect(readdirSync(home).filter((name) => name.startsWith(".bash_history")))
        .toHaveLength(1)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
)

test.skipIf(process.platform !== "linux")(
  "sync generates Bash completions under Zsh and preserves local Ghostty settings",
  () => {
    const home = mkdtempSync(join(tmpdir(), "bash bootstrap "))
    try {
      const result = Bun.spawnSync(["python3", "-B", "-c", `
from pathlib import Path
import os
import subprocess
from bootstrap import completions, ghostty_default

root = Path.home()
ghostty = root / 'ghostty'
ghostty.mkdir()
(ghostty / 'config.ghostty').touch()
config = ghostty / 'config'
config.write_text("font-size = 12")
ghostty_default(root)
ghostty_default(root)
assert config.read_text() == "font-size = 12\\ncommand = /bin/bash\\n"
config.write_text("command = /bin/zsh")
ghostty_default(root)
assert config.read_text() == "command = /bin/zsh"

completions(root)
script = root / "dotfiles/completions/bun"
mtime = script.stat().st_mtime_ns
del os.environ['SHELL']
completions(root)
assert script.stat().st_mtime_ns == mtime
subprocess.run(["bash", "-c", 'source "$1" && complete -p bun', "test", script], check=True)
`], {
        cwd: import.meta.dir,
        env: { HOME: home, SHELL: "/bin/zsh", PATH: process.env.PATH! },
      })
      expect(result.exitCode, result.stderr.toString()).toBe(0)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
)
