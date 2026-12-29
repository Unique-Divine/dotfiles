import { expect, test } from "bun:test"
import {
  copyFile,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const aliases = join(import.meta.dir, "aliases.sh")
const zsh = Bun.which("zsh")

async function writeCommand(dir: string, name: string): Promise<void> {
  await writeFile(
    join(dir, name),
    '#!/bin/sh\nprintf "%s:%s:%s\n" "${0##*/}" "${XDG_SESSION_TYPE:-}" "$*"\n',
    { mode: 0o755 },
  )
}

async function fixture(directory: string) {
  const base = join(directory, "system")
  const tools = join(directory, "optional")
  await mkdir(base)
  await mkdir(tools)
  const systemLs = Bun.which("ls", { PATH: "/usr/bin:/bin" })
  if (!systemLs) throw new Error("system ls is required")
  await symlink(systemLs, join(base, "ls"))
  for (const name of [
    "cat",
    "cursor",
    "df",
    "diff",
    "grep",
    "rm",
    "vi",
    "vim",
  ]) {
    await writeCommand(base, name)
  }
  await writeFile(join(directory, "marker"), "keep this file")
  await writeFile(join(directory, ".zshrc"), 'source "$DOTFILES_ALIAS_FILE"\n')
  return {
    base,
    tools,
    run: (script: string, path: string) => {
      if (!zsh) throw new Error("zsh is required")
      const result = Bun.spawnSync([zsh, "-dlic", script], {
        cwd: directory,
        env: {
          HOME: directory,
          ZDOTDIR: directory,
          DOTFILES_ALIAS_FILE: aliases,
          SYSTEM_BIN: base,
          PATH: path,
        },
        timeout: 5000,
      })
      return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
      }
    },
  }
}

test.skipIf(!zsh)(
  "interactive aliases preserve installed tool redirects",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "dotfiles alias tools "))
    try {
      const { base, tools, run } = await fixture(home)
      for (const name of [
        "agent",
        "bat",
        "cmd.exe",
        "eza",
        "focustime",
        "jq",
        "nvim",
        "rg",
        "trash",
        "tuicr",
        "wsl-clipboard",
      ]) {
        await writeCommand(tools, name)
      }
      const result = run(
        `
      setopt errexit
      ls marker
      la marker
      cat marker
      rm -- "file with spaces"
      cursor --version
      vi marker
      vim marker
      vv
      jqvv
      grep needle marker
      diff before after
      df marker
      start https://example.test
      ft focus
      tuicr copy
    `,
        `${tools}:${base}`,
      )
      expect(result).toEqual({
        exitCode: 0,
        stderr: "",
        stdout: [
          "eza::marker",
          "eza::-a marker",
          "bat::marker",
          "trash::-v -- file with spaces",
          "agent::--version",
          "nvim::marker",
          "nvim::marker",
          "nvim::-",
          "nvim::-",
          "rg::--color=auto needle marker",
          "diff::--color=auto before after",
          "df::-h marker",
          "cmd.exe::/C start https://example.test",
          "focustime::focus",
          "tuicr:x11:copy",
          "",
        ].join("\n"),
      })
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  },
)

test.skipIf(!zsh)(
  "missing tools leave safe fallbacks and block rm and cursor",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "dotfiles alias fallbacks "))
    try {
      const { base, run } = await fixture(home)
      const result = run(
        `
      for name in ls cat vi vim vv jqvv grep start ft tuicr; do
        if alias -- "$name" >/dev/null 2>&1; then exit 90; fi
      done
      ls marker
      la marker
      cat marker
      grep needle marker
      vi marker
      vim marker
      rm marker
      [[ $? == 127 && -f marker ]] || exit 91
      cursor --version
      [[ $? == 127 ]] || exit 92
    `,
        base,
      )
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(
        "marker\nmarker\ncat::marker\ngrep::needle marker\nvi::marker\nvim::marker\n",
      )
      expect(result.stderr).toContain("rm: trash is not installed")
      expect(result.stderr).toContain("cursor: agent is not installed")
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  },
)

test.skipIf(!zsh)(
  "reloading clears stale guards and preserves local overrides",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "dotfiles alias reload "))
    try {
      const { base, tools, run } = await fixture(home)
      const nvimOnly = join(home, "nvim")
      await mkdir(nvimOnly)
      for (const name of [
        "agent",
        "eza",
        "jq",
        "nvim",
        "rg",
        "trash",
        "tuicr",
      ]) {
        await writeCommand(tools, name)
      }
      await writeCommand(nvimOnly, "nvim")
      const result = run(
        `
      alias -- jqvv >/dev/null || exit 90
      alias grep='print local-grep'
      PATH="$HOME/nvim:$SYSTEM_BIN"
      eval 'rm marker'
      [[ $? == 127 && -f marker ]] || exit 93
      eval 'cursor'
      [[ $? == 127 ]] || exit 94
      source "$DOTFILES_ALIAS_FILE"
      for name in ls jqvv tuicr; do
        if alias -- "$name" >/dev/null 2>&1; then exit 91; fi
      done
      alias -- vv >/dev/null || exit 92
      eval 'grep'
    `,
        `${tools}:${base}`,
      )
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe("local-grep\n")
      expect(result.stderr).toContain("rm: trash is not installed")
      expect(result.stderr).toContain("cursor: agent is not installed")
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  },
)

test.skipIf(!zsh)(
  "interactive startup fills aliases for late PATH tools",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "dotfiles late aliases "))
    try {
      const { base, run } = await fixture(home)
      const homeBin = join(home, "bin")
      const checkout = join(home, "boku", "dotfiles")
      const checkoutBin = join(checkout, "bin")
      const checkoutZsh = join(checkout, "linux", "zsh")
      await mkdir(homeBin)
      await mkdir(checkoutBin, { recursive: true })
      await mkdir(checkoutZsh, { recursive: true })
      const checkoutBash = join(checkout, "linux", "bash")
      await mkdir(checkoutBash)
      for (const file of ["shell-env.sh", "interactive-env.sh", "bashlib.sh"]) {
        await symlink(join(import.meta.dir, "../bash", file), join(checkoutBash, file))
      }
      for (const file of [
        "aliases.sh",
        "quick.sh",
        "../bash/ssh-agent.sh",
      ]) {
        await symlink(join(import.meta.dir, file), join(checkoutZsh, file))
      }
      await symlink(join(import.meta.dir, "zshenv"), join(home, ".zshenv"))
      await copyFile(join(import.meta.dir, "zshrc.zsh"), join(home, ".zshrc"))
      await writeFile(
        join(checkoutZsh, "zinit.sh"),
        `
      for tool in eza focustime nvim rg; do
        if command -v "$tool" >/dev/null 2>&1; then exit 90; fi
      done
      alias grep='print plugin-grep'
      vi() { print plugin-vi; }
    `,
      )
      for (const name of ["eza", "nvim", "rg"])
        await writeCommand(homeBin, name)
      await writeCommand(checkoutBin, "eza")
      await writeCommand(checkoutBin, "focustime")
      const result = run(
        `
      [[ "$(whence -p eza)" == "$HOME/bin/eza" ]] || exit 91
      [[ "$FZF_DEFAULT_COMMAND" == "rg --files "* ]] || exit 92
      ls marker
      ft focus
      vim marker
      grep marker
      vi marker
    `,
        base,
      )
      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe("")
      expect(result.stdout).toEndWith(
        "eza::marker\nfocustime::focus\nnvim::marker\nplugin-grep marker\nplugin-vi\n",
      )
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  },
)

test.skipIf(!zsh)(
  "shells can define grep() after sourcing aliases",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "dotfiles grep wrapper "))
    try {
      const { base, tools, run } = await fixture(home)
      await writeCommand(tools, "rg")
      // Grok's command wrapper defines grep(); a grep alias breaks that parse.
      const result = run(
        `
      if alias -- grep >/dev/null 2>&1; then exit 90; fi
      grep needle marker
      grep() { print wrapped "$@"; }
      grep needle
    `,
        `${tools}:${base}`,
      )
      expect(result).toEqual({
        exitCode: 0,
        stderr: "",
        stdout: "rg::--color=auto needle marker\nwrapped needle\n",
      })
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  },
)
