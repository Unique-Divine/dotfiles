import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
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
