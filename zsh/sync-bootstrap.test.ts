import { expect, test } from "bun:test"
import {
  copyFile, mkdir, mkdtemp, readlink, realpath, rm, writeFile,
} from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"

async function justExecutable(): Promise<string> {
  const just = Bun.which("just")
  if (!just) throw new Error("just is required to test sync")
  if (basename(await realpath(just)) !== "mise") return just

  // Resolve the real binary before switching to the empty fixture home.
  const result = Bun.spawnSync(["mise", "which", "just"], { cwd: homedir() })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}

test("sync uses checkout paths from a shell without zshenv", async () => {
  const root = await mkdtemp(join(tmpdir(), "sync bootstrap's "))
  try {
    const home = join(root, "home")
    const bin = join(home, ".local", "bin")
    const repo = join(root, "repos")
    const dotfiles = join(repo, "boku", "dotfiles")
    const source = dirname(import.meta.dir)
    for (const file of [
      "justfile", "symlinks.sh", "runlog/runlog.sh", "zsh/zshenv",
      "zsh/bashlib.sh", "zsh/aliases.sh", "zsh/quick.sh", "zsh/managed-links.txt",
    ]) {
      const destination = join(dotfiles, file)
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(join(source, file), destination)
    }

    // Avoid system and package installs. Stop after real shell and link setup.
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, "bun"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    await writeFile(join(bin, "just"), `#!/bin/sh
case "$1" in
  i-bash|mise-install)
    printf '%s\\n' "$1" "$DOTFILES" "$REPO" "$BOKU" "\${LOCAL_ENV_LOADED:-absent}"
    ;;
esac
[ "$1" != mise-install ] || exit 77
`, { mode: 0o755 })
    const just = await justExecutable()
    const sync = (overrides: Record<string, string> = {}) => {
      const result = Bun.spawnSync(
        [just, "--justfile", join(dotfiles, "justfile"), "sync"],
        {
          cwd: root,
          env: { HOME: home, PATH: "/usr/bin:/bin", BOKU_RUNLOG: "0", ...overrides },
        },
      )
      expect(result.stderr.toString()).toContain("exit code 77")
      expect(result.exitCode).toBe(77)
      return result.stdout.toString().trim().split("\n")
    }

    expect(sync()).toEqual([
      "i-bash", dotfiles, repo, join(repo, "boku"), "absent",
      "mise-install", dotfiles, repo, join(repo, "boku"), "absent",
    ])
    expect(await readlink(join(home, ".zshenv"))).toBe(join(dotfiles, "zsh/zshenv"))

    await writeFile(join(dotfiles, "env.sh"), "export LOCAL_ENV_LOADED=present\n")
    const repoOverride = join(root, "explicit repos")
    expect(sync({ DOTFILES: dotfiles, REPO: repoOverride })).toEqual([
      "i-bash", dotfiles, repoOverride, join(repoOverride, "boku"), "absent",
      "mise-install", dotfiles, repoOverride, join(repoOverride, "boku"), "present",
    ])

    const zsh = Bun.spawnSync([
      "zsh", "-f", "-c",
      'source "$1"; printf "%s\\n" "$DOTFILES" "$REPO" "$LOCAL_ENV_LOADED"',
      "zsh", join(dotfiles, "zsh/zshenv"),
    ], { env: { HOME: repo, DOTFILES: "/old", REPO: "/old", PATH: "/usr/bin:/bin" } })
    expect(zsh.exitCode).toBe(0)
    expect(zsh.stdout.toString().trim().split("\n")).toEqual([dotfiles, repo, "present"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a fresh noninteractive Zsh login resolves managed Bun commands", async () => {
  const home = await mkdtemp(join(tmpdir(), "noninteractive bun path "))
  try {
    const zshDir = join(home, "boku", "dotfiles", "zsh")
    const bunBin = join(home, ".bun", "bin")
    await mkdir(zshDir, { recursive: true })
    await mkdir(bunBin, { recursive: true })
    for (const file of ["bashlib.sh", "aliases.sh", "quick.sh"]) {
      await copyFile(join(import.meta.dir, file), join(zshDir, file))
    }
    await copyFile(join(import.meta.dir, "zshenv"), join(home, ".zshenv"))
    await writeFile(join(bunBin, "astro-ls"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    // Disable later global startup files such as macOS zprofile's path_helper.
    const shell = Bun.spawnSync(
      ["zsh", "-d", "-l", "-c", 'command -v astro-ls && print -rl -- "$path[1]" "$path[2]"'],
      { env: { HOME: home, PATH: "/usr/bin:/bin" } },
    )
    expect(shell.exitCode).toBe(0)
    expect(shell.stdout.toString().trim().split("\n")).toEqual([
      join(bunBin, "astro-ls"), join(home, ".local", "share", "mise", "shims"),
      join(home, ".local", "bin"),
    ])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
