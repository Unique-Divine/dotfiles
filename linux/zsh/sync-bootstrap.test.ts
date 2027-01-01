import { expect, test } from "bun:test"
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"

async function toolExecutable(tool: string): Promise<string | null> {
  const executable = Bun.which(tool)
  if (!executable || basename(await realpath(executable)) !== "mise") {
    return executable
  }

  // Resolve the real binary before switching to the empty fixture home.
  const result = Bun.spawnSync(["mise", "which", tool], { cwd: homedir() })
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
    const source = join(import.meta.dir, "../..")
    const clockPlugin = "linux/omarchy/plugins/ud.clock"
    const manaPlugin = "linux/omarchy/plugins/ud.mana"
    for (const file of [
      "bin/pbcopy",
      "bin/pbpaste",
      "bin/paste-dictation",
      "justfile",
      "linux/ghostty/config.ghostty",
      "linux/omarchy/hypr/autostart.lua",
      "linux/omarchy/hypr/bindings.lua",
      "linux/omarchy/hypr/input.lua",
      "linux/omarchy/hypr/looknfeel.lua",
      "linux/omarchy/shell.json",
      "linux/omarchy/sync-clock.sh",
      "linux/omarchy/sync-input.sh",
      "linux/omarchy/sync-superwhisper.sh",
      "linux/omarchy/tmux.conf",
      "linux/omarchy/bin/omarchy-refresh-config",
      `${clockPlugin}/manifest.json`,
      `${manaPlugin}/manifest.json`,
      "runlog/runlog.sh",
      "systemd/codex-update.service",
      "systemd/codex-update.timer",
      "linux/bash/posix_profile.sh",
      "linux/bash/bash_profile.sh",
      "linux/bash/bashrc.sh",
      "linux/bash/bash-login.sh",
      "linux/bash/gitconfig.ini",
      "linux/bash/starship.toml",
      "linux/zsh/zshenv",
      "linux/bash/shell-env.sh",
      "linux/bash/workspace-temp.sh",
      "linux/bash/bashlib.sh",
      "linux/zsh/aliases.sh",
      "linux/zsh/quick.sh",
      "linux/zsh/managed-links.jsonl",
      "linux/zsh/retired-links.jsonl",
      "linux/zsh/symlinks.ts",
    ]) {
      const destination = join(dotfiles, file)
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(join(source, file), destination)
    }
    const starshipConfig = join(home, ".config", "starship.toml")
    const release = join(root, "os-release")
    await writeFile(release, "ID=arch\n")
    await mkdir(dirname(starshipConfig), { recursive: true })
    await writeFile(starshipConfig, "add_newline = false\n")
    const gitConfig = join(home, ".gitconfig")
    await symlink(join(dotfiles, "linux/zsh/gitconfig.ini"), gitConfig)

    // Avoid system and package installs. Stop after real shell and link setup.
    await mkdir(bin, { recursive: true })
    await writeFile(
      join(bin, "bun"),
      `#!/bin/sh
case "$2" in
  */linux/zsh/symlinks.ts) exec "$DOTFILES_TEST_BUN" "$@" ;;
esac
exit 0
`,
      { mode: 0o755 },
    )
    await writeFile(
      join(bin, "just"),
      `#!/bin/sh
case "$1" in
  i-bash|mise-install)
    printf '%s\\n' "$1" "$DOTFILES" "$REPO" "$BOKU" "\${LOCAL_ENV_LOADED:-absent}"
    ;;
esac
[ "$1" != mise-install ] || exit 77
`,
      { mode: 0o755 },
    )
    const just = await toolExecutable("just")
    if (!just) throw new Error("just is required to test sync")
    const sync = (overrides: Record<string, string> = {}) => {
      const result = Bun.spawnSync(
        [just, "--justfile", join(dotfiles, "justfile"), "sync"],
        {
          cwd: root,
          env: {
            HOME: home,
            PATH: "/usr/bin:/bin",
            BOKU_RUNLOG: "0",
            DOTFILES_TEST_BUN: process.execPath,
            DOTFILES_OS_RELEASE: release,
            ...overrides,
          },
        },
      )
      expect(result.stderr.toString()).toContain("exit code 77")
      expect(result.exitCode).toBe(77)
      return result.stdout.toString().trim().split("\n")
    }

    expect(sync({ XDG_STATE_HOME: join(home, "custom-state") })).toEqual([
      "i-bash",
      dotfiles,
      repo,
      join(repo, "boku"),
      "absent",
      "mise-install",
      dotfiles,
      repo,
      join(repo, "boku"),
      "absent",
    ])
    // The fixture interrupts sync at mise-install, after links are installed.
    const pending = join(home, ".local/state/dotfiles/bash-first-install")
    expect(await readFile(pending, "utf8")).toBe("")
    sync()
    expect(await readFile(pending, "utf8")).toBe("")
    await rm(pending)
    sync()
    expect(await Bun.file(pending).exists()).toBe(false)
    expect(await readlink(join(home, ".zshenv"))).toBe(
      join(dotfiles, "linux/zsh/zshenv"),
    )
    expect(await readlink(gitConfig)).toBe(
      join(dotfiles, "linux/bash/gitconfig.ini"),
    )
    expect(await readlink(starshipConfig)).toBe(
      join(dotfiles, "linux/bash/starship.toml"),
    )
    expect(await readFile(starshipConfig + ".~1~", "utf8")).toBe(
      "add_newline = false\n",
    )

    await writeFile(
      join(dotfiles, "env.sh"),
      "export LOCAL_ENV_LOADED=present\n",
    )
    const repoOverride = join(root, "explicit repos")
    expect(sync({ DOTFILES: dotfiles, REPO: repoOverride })).toEqual([
      "i-bash",
      dotfiles,
      repoOverride,
      join(repoOverride, "boku"),
      "absent",
      "mise-install",
      dotfiles,
      repoOverride,
      join(repoOverride, "boku"),
      "present",
    ])

    if (process.platform === "linux") {
      const shellLink = join(home, ".config/omarchy/shell.json")
      await expect(readlink(shellLink)).rejects.toMatchObject({ code: "ENOENT" })
      await mkdir(dirname(shellLink), { recursive: true })
      await writeFile(shellLink, "{}")
      const clockLink = join(home, ".config/omarchy/plugins/ud.clock")
      const manaLink = join(home, ".config/omarchy/plugins/ud.mana")
      await expect(readlink(clockLink)).rejects.toMatchObject({ code: "ENOENT" })
      const tmuxOverride = join(home, ".config/tmux/tmux.conf")
      await mkdir(dirname(tmuxOverride), { recursive: true })
      await writeFile(tmuxOverride, "stock\n")
      await writeFile(release, "ID=omarchy\n")
      const omarchySync = sync()
      expect(omarchySync).toContain(
        "Omarchy clock linked. Sync again from the desktop to activate it.",
      )
      expect(omarchySync).toContain(
        "Japanese input setup deferred. Sync again from the desktop.",
      )
      expect(await readlink(shellLink)).toBe(join(dotfiles, "linux/omarchy/shell.json"))
      expect(await readFile(shellLink + ".~1~", "utf8")).toBe("{}")
      for (const name of ["autostart", "bindings", "input", "looknfeel"]) {
        expect(await readlink(join(home, `.config/hypr/${name}.lua`))).toBe(
          join(dotfiles, `linux/omarchy/hypr/${name}.lua`),
        )
      }
      expect(await readFile(tmuxOverride + ".~1~", "utf8")).toBe("stock\n")
      expect(await readFile(tmuxOverride, "utf8")).toBe(
        await readFile(join(dotfiles, "linux/omarchy/tmux.conf"), "utf8"),
      )
      expect(await readlink(clockLink)).toBe(join(dotfiles, clockPlugin))
      expect(await readlink(manaLink)).toBe(join(dotfiles, manaPlugin))

      // Omarchy ignores XDG_CONFIG_HOME, so its file is replaced regardless.
      await writeFile(tmuxOverride, "stock\n")
      expect(sync({ XDG_CONFIG_HOME: join(root, "xdg") })).toContain(
        "Replaced Omarchy's tmux config. Restart tmux if it is running.",
      )
      expect(await readFile(tmuxOverride, "utf8")).not.toBe("stock\n")
    }

    const zsh = Bun.spawnSync(
      [
        "zsh",
        "-f",
        "-c",
        'source "$1"; printf "%s\\n" "$DOTFILES" "$REPO" "$LOCAL_ENV_LOADED"',
        "zsh",
        join(dotfiles, "linux/zsh/zshenv"),
      ],
      {
        env: {
          HOME: repo,
          DOTFILES: "/old",
          REPO: "/old",
          PATH: "/usr/bin:/bin",
        },
      },
    )
    expect(zsh.exitCode).toBe(0)
    expect(zsh.stdout.toString().trim().split("\n")).toEqual([
      dotfiles,
      repo,
      "present",
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("Japanese input health detects missing configuration", async () => {
  const home = await mkdtemp(join(tmpdir(), "mozc-health-"))
  try {
    const script = join(import.meta.dir, "../omarchy/sync-input.sh")
    const check = (args: string[]) => Bun.spawnSync(["bash", script, ...args], {
      env: { HOME: home, PATH: process.env.PATH, XDG_CONFIG_HOME: home },
    })
    expect(check(["--check"]).exitCode).toBe(1)

    const pacman = Bun.which("pacman")
    if (pacman && Bun.spawnSync([pacman, "-Q", "fcitx5-mozc"]).exitCode === 0) {
      const profile = join(home, "fcitx5/profile")
      await mkdir(dirname(profile), { recursive: true })
      const content = "[Groups/0/Items/0]\nName=keyboard-us\n" +
        "[Groups/0/Items/1]\nName=mozc\n"
      await writeFile(profile, content)
      expect(check(["--check"]).exitCode).toBe(0)
      expect(check([]).exitCode).toBe(0)
      expect(check([]).exitCode).toBe(0)
      expect(await readFile(profile, "utf8")).toBe(content)
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test.skipIf(process.platform !== "linux")(
  "fresh Linux Zsh logins find Go without overriding existing selections",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "noninteractive go path "))
    try {
      const zshDir = join(home, "boku", "dotfiles", "linux", "zsh")
      const brewBin = join(home, "linuxbrew", "bin")
      const tarballBin = join(home, "tarball", "bin")
      const goenvShims = join(home, ".goenv", "shims")
      const explicitRoot = join(home, "explicit")
      const earlierBin = join(home, "earlier")
      const localBin = join(home, ".local", "bin")
      const bunBin = join(home, ".bun", "bin")
      const zsh = await toolExecutable("zsh")
      const bash = await toolExecutable("bash")
      if (!zsh || !bash) throw new Error("zsh and bash are required to test Go")

      await mkdir(zshDir, { recursive: true })
      const bashDir = join(zshDir, "../bash")
      await mkdir(bashDir, { recursive: true })
      for (const file of ["shell-env.sh", "bashlib.sh"]) {
        await copyFile(join(import.meta.dir, "../bash", file), join(bashDir, file))
      }
      for (const file of ["aliases.sh", "quick.sh"]) {
        await copyFile(join(import.meta.dir, file), join(zshDir, file))
      }
      const zshenv = await readFile(join(import.meta.dir, "zshenv"), "utf8")
      // Redirect only the two fixed installation paths away from the host.
      await writeFile(
        join(home, ".zshenv"),
        zshenv
          .replaceAll("/home/linuxbrew/.linuxbrew/bin", brewBin)
          .replaceAll("/usr/local/go/bin", tarballBin),
      )

      const installGo = async (bin: string, version: string) => {
        await mkdir(bin, { recursive: true })
        await writeFile(
          join(bin, "go"),
          `#!/bin/sh\necho 'go version ${version}'\n`,
          { mode: 0o755 },
        )
      }
      const start = (command: string, overrides: Record<string, string> = {}) =>
        Bun.spawnSync([zsh, "-d", "-l", "-c", command], {
          env: { HOME: home, PATH: earlierBin, ...overrides },
        })
      const expectGo = (
        bin: string,
        version: string,
        goroot = "",
        overrides: Record<string, string> = {},
      ) => {
        const result = start(
          'set -e; command -v go; go version; print -r -- "${GOROOT:-}"',
          overrides,
        )
        expect(result.stderr.toString()).toBe("")
        expect(result.exitCode).toBe(0)
        expect(result.stdout.toString()).toBe(
          `${join(bin, "go")}\ngo version ${version}\n${goroot}\n`,
        )
      }

      await installGo(brewBin, "linuxbrew")
      expectGo(brewBin, "linuxbrew")
      const path = start('print -rl -- "${path[@]}"')
      expect(path.stdout.toString().trimEnd().split("\n")).toEqual([
        join(home, ".local", "share", "mise", "shims"),
        localBin,
        bunBin,
        earlierBin,
        brewBin,
      ])

      // The Bun CI job may run without Neovim installed.
      const nvim = await toolExecutable("nvim")
      if (nvim) {
        const result = Bun.spawnSync(
          [
            zsh,
            "-d",
            "-l",
            "-c",
            'exec "$@"',
            "zsh",
            nvim,
            "--headless",
            "-u",
            "NONE",
            "-i",
            "NONE",
            '+lua local version = vim.fn.system({"go", "version"}); ' +
              "assert(vim.v.shell_error == 0, version); io.write(version)",
            "+qa!",
          ],
          { env: { HOME: home, PATH: earlierBin } },
        )
        expect(result.stderr.toString()).toBe("")
        expect(result.exitCode).toBe(0)
        expect(result.stdout.toString()).toBe("go version linuxbrew\n")
      }

      const bashSource = Bun.spawnSync(
        [
          bash,
          "--noprofile",
          "--norc",
          "-c",
          '. "$HOME/.zshenv"; command -v go',
        ],
        {
          env: { HOME: home, PATH: earlierBin, DOTFILES: join(zshDir, "../..") },
        },
      )
      expect(bashSource.exitCode).toBe(1)
      expect(bashSource.stderr.toString()).toBe("")
      const interactive = Bun.spawnSync(
        [zsh, "-d", "-i", "-l", "-c", "command -v go"],
        { env: { HOME: home, PATH: earlierBin } },
      )
      expect(interactive.exitCode).toBe(1)
      expect(interactive.stderr.toString()).toBe("")

      const explicitBin = join(explicitRoot, "bin")
      await installGo(explicitBin, "explicit")
      const localEnv = join(join(zshDir, "../.."), "env.sh")
      await writeFile(localEnv, 'export GOROOT="$HOME/explicit"\n')
      expectGo(explicitBin, "explicit", explicitRoot)
      await writeFile(localEnv, 'export PATH="$PATH:$HOME/explicit/bin"\n')
      expectGo(explicitBin, "explicit")
      await rm(localEnv)

      await installGo(goenvShims, "goenv")
      expectGo(goenvShims, "goenv")
      await installGo(tarballBin, "tarball")
      expectGo(tarballBin, "tarball")
      expectGo(explicitBin, "explicit", explicitRoot, { GOROOT: explicitRoot })
      await installGo(earlierBin, "earlier")
      expectGo(earlierBin, "earlier")
      expectGo(earlierBin, "earlier", explicitRoot, { GOROOT: explicitRoot })
      await installGo(bunBin, "bun")
      expectGo(bunBin, "bun")
      await installGo(localBin, "local")
      expectGo(localBin, "local")
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  },
)

test("a fresh noninteractive Zsh login resolves managed Bun commands", async () => {
  const home = await mkdtemp(join(tmpdir(), "noninteractive bun path "))
  try {
    const zshDir = join(home, "boku", "dotfiles", "linux", "zsh")
    const bunBin = join(home, ".bun", "bin")
    await mkdir(zshDir, { recursive: true })
    const bashDir = join(zshDir, "../bash")
    await mkdir(bashDir, { recursive: true })
    for (const file of ["shell-env.sh", "bashlib.sh"]) {
      await copyFile(join(import.meta.dir, "../bash", file), join(bashDir, file))
    }
    await mkdir(bunBin, { recursive: true })
    for (const file of ["aliases.sh", "quick.sh"]) {
      await copyFile(join(import.meta.dir, file), join(zshDir, file))
    }
    await copyFile(join(import.meta.dir, "zshenv"), join(home, ".zshenv"))
    await writeFile(join(bunBin, "astro-ls"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    })
    // Disable later global startup files such as macOS zprofile's path_helper.
    const shell = Bun.spawnSync(
      [
        "zsh",
        "-d",
        "-l",
        "-c",
        'command -v astro-ls && print -rl -- "$path[1]" "$path[2]"',
      ],
      { env: { HOME: home, PATH: "/usr/bin:/bin" } },
    )
    expect(shell.exitCode).toBe(0)
    expect(shell.stdout.toString().trim().split("\n")).toEqual([
      join(bunBin, "astro-ls"),
      join(home, ".local", "share", "mise", "shims"),
      join(home, ".local", "bin"),
    ])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
