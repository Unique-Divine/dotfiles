/** Read-only workstation checks behind `just health`. */
import {
  accessSync, constants, lstatSync, readFileSync, realpathSync, statSync,
} from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { checkTools } from "./health-tools"

const bashFiles = [
  "linux/bash/ssh-agent.sh", "linux/bash/navigation.sh",
  "linux/zsh/zshenv", "linux/bash/bashlib.sh", "linux/bash/bash_profile.sh",
  "linux/bash/bashrc.sh", "linux/zsh/aliases.sh", "linux/zsh/quick.sh",
  "linux/zsh/zinit-install.sh", "linux/zsh/ud/shell.sh", "ud/source-hash.sh",
  "claude/native.sh", "cursor/native.sh", "grok/native.sh",
]
const zshFiles = [
  "linux/zsh/zshrc.zsh", "linux/zsh/zinit.sh", "linux/zsh/goenv-init.zsh",
  "linux/zsh/docker-init.zsh", "linux/zsh/completions.zsh",
]

export function accessible(path: string, mode: number): boolean {
  try {
    accessSync(path, mode)
    return true
  } catch {
    return false
  }
}

export function regularExecutable(path: string): boolean {
  try {
    return lstatSync(path).isFile() && accessible(path, constants.X_OK)
  } catch {
    return false
  }
}

export function linkPointsTo(link: string, target: string): boolean {
  try {
    return lstatSync(link).isSymbolicLink() && realpathSync(link) === realpathSync(target)
  } catch {
    return false
  }
}

/** A failed or missing executable is one finding; later checks still run. */
export function runHealthCommand(
  args: string[], env: Record<string, string> = {},
): boolean {
  try {
    const result = Bun.spawnSync(args, {
      env: { ...process.env, ...env }, stdout: "inherit", stderr: "inherit",
    })
    if (result.exitCode === 0) return true
    console.error(`${args.join(" ")} exited with status ${result.exitCode}`)
  } catch (error) {
    console.error(`${args.join(" ")} failed: ${error}`)
  }
  return false
}

function output(args: string[]): string | undefined {
  try {
    const result = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe" })
    return result.exitCode === 0 ? result.stdout.toString().trim() : undefined
  } catch {
    return undefined
  }
}

function main(): number {
  let healthy = true
  const check = (ok: boolean, message?: string): void => {
    if (ok) return
    if (message) console.error(message)
    healthy = false
  }
  const run = (args: string[], env?: Record<string, string>): void => {
    check(runHealthCommand(args, env))
  }

  const home = homedir()
  const cwd = process.cwd()
  const dataDir = process.env.XDG_DATA_HOME || join(home, ".local/share")
  const stateDir = process.env.XDG_STATE_HOME || join(home, ".local/state")
  // Reuse the platform and workspace detection shared with `just sync`.
  const bashHelper = (script: string, ...args: string[]) =>
    output(["bash", "-c", `source linux/bash/bashlib.sh; ${script}`, "health", ...args])
  const omarchy = bashHelper("is_omarchy") !== undefined
  const wsl = bashHelper("is_wsl") !== undefined

  check(checkTools() === 0)
  let loginShell = ""
  if (process.platform === "linux") {
    if (!wsl) run(["bun", "--no-install", "linux/omarchy/swap/swappiness.ts", "--check"])
    run(["python3", "linux/bash/bootstrap.py", "--check"])
    const account = output(["getent", "passwd", String(process.getuid!())])
    loginShell = account?.split(":").at(-1) ?? ""
    check(account !== undefined, "could not look up the login shell")
    if (account !== undefined) {
      check(/\/(bash|zsh)$/.test(loginShell),
        `unsupported login shell: ${loginShell || "unset"}; choose Bash or Zsh`)
    }
  }
  for (const file of bashFiles) run(["bash", "-n", file])
  for (const file of zshFiles) run(["zsh", "-n", file])

  const ud = join(home, ".local/bin/ud")
  const stamp = join(stateDir, "ud/install.sha256")
  const completion = join(dataDir, loginShell.endsWith("/bash")
    ? "bash-completion/completions/ud" : "zsh/site-functions/_ud")
  if (!regularExecutable(ud)) {
    check(false, `Rust ud binary is missing or invalid: ${ud} (repair: just ud-install)`)
  } else if (!/^ud [0-9]/.test(output([ud, "--version"]) ?? "")) {
    check(false, `ud executable does not identify itself as the Rust CLI: ${ud}`)
  } else if (!accessible(stamp, constants.R_OK)) {
    check(false, `ud installation fingerprint is missing: ${stamp} (repair: just ud-install)`)
  } else {
    const expected = output(["bash", "ud/source-hash.sh"])
    check(expected !== undefined && expected === readFileSync(stamp, "utf8").trim(),
      "installed ud binary is stale (repair: just ud-install)")
  }
  check(accessible(completion, constants.R_OK),
    `ud completion is missing: ${completion} (repair: just ud-install)`)
  if (accessible(ud, constants.X_OK)) {
    check(runHealthCommand([ud, "lint", "just", "--hide-info", cwd]),
      "check justfile recipe docs with ud lint just")
  }

  run(["bun", "--no-install", "linux/zsh/symlinks.ts", "check"])
  const hook = join(home, ".config/git/hooks/commit-msg")
  check(accessible(hook, constants.X_OK),
    `git commit-msg hook is missing or not executable: ${hook} (repair: just sync)`)
  if (Bun.which("nvim")) {
    run(["nvim", "--headless", "-u", "NONE", "-l", "nvim/mason-health.lua"],
      { MASON_LOCK_PATH: join(cwd, "nvim/mason.lock") })
  }
  if (Bun.which("tailscale")) run(["bun", "tailscale/health.ts"])
  run(["bun", "--no-install", "bun/sync.ts", "--check"])
  run(["bash", "claude/native.sh", "--check"])
  if (omarchy) {
    if (!wsl) run(["bash", "linux/omarchy/sync-input.sh", "--check"])
    check(runHealthCommand(["cmp", "-s", "linux/omarchy/tmux.conf",
      join(home, ".config/tmux/tmux.conf")]),
      "Omarchy's tmux.conf overrides ~/.tmux.conf; run: just sync")
    check(Bun.spawnSync(["pacman", "-Q", "openai-codex"]).exitCode !== 0,
      "Omarchy's openai-codex package duplicates Codex; run: just codex-install")
  }
  run(["bash", "codex/native.sh", "--check"])

  run(["bash", "codex/sandbox-health.sh"])
  run(["bun", "run", "codex/config.ts", "--check"])
  run(["bun", "run", "gemini/config.ts", "--check"])
  run(["bash", "cursor/native.sh", "--check"])
  run(["bash", "grok/native.sh", "--check"])
  run(["bun", "run", "grok/config.ts", "--check"])
  run(["bun", "run", "grok/herdr.ts", "--check"])
  for (const script of ["cursor/cli-config.ts", "mcp/sync.ts"]) {
    run(["bun", "run", script, "--check"])
  }
  run(["bun", "run", "mcp/discord.ts"])
  run(["bun", "run", "claude/config.ts", "--check"])

  const herdrInstalled = runHealthCommand(["bun", "run", "herdr-release/install.ts", "--check"])
  check(herdrInstalled)
  if (herdrInstalled) {
    const config = join(cwd, "herdr-cfg/config.toml")
    run(["herdr", "config", "check"], { HERDR_CONFIG_PATH: config })
    check(linkPointsTo(join(home, ".config/herdr/config.toml"), config),
      "Herdr config link is missing or points outside dotfiles")
  }
  run(["bun", "run", "herdr-cfg/integrations.ts", "--check"])
  if (Bun.which("herdr")) run(["bun", "run", "herdr-cfg/plugins.ts", "--check"])
  else check(false, "herdr is missing from PATH (repair: just herdr-install)")
  check(!!Bun.which("herdr-jiyuu"), "herdr-jiyuu is not installed; run: just mise-install")
  if (wsl) {
    check(accessible(join(home, ".local/bin/wsl-clipboard"), constants.X_OK),
      "wsl-clipboard is not installed; run: just clipboard-install")
  }
  for (const script of ["mise/health.ts", "mise/links.ts", "mise/dead-shims.ts"]) {
    run(["bun", script, "--check"])
  }
  const zinit = process.env.ZINIT_HOME || join(dataDir, "zinit/zinit.git")
  check(statSync(join(zinit, "zinit.zsh"), { throwIfNoEntry: false })?.isFile() === true,
    "zinit is not installed; run: just sync")

  const repo = bashHelper('dotfiles_repo_root "$1"', process.env.DOTFILES || cwd)
  if (repo === undefined) check(false, "could not resolve the Boku workspace root")
  else {
    run(["bun", "run", "skillsSync.ts", "--health"], { REPO: repo })
    const boku = process.env.BOKU || join(repo, "boku")
    const ssh = join(boku, "dotfiles-priv/ssh/health.ts")
    if (accessible(ssh, constants.F_OK)) run(["bun", ssh, "--optional"])
  }
  return healthy ? 0 : 1
}

if (import.meta.main) process.exit(main())
