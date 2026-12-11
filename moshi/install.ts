/**
 * Install the pinned moshi-hook and keep its systemd user service running.
 *
 * Usage: bun moshi/install.ts --check | --run
 *
 * moshi-hook is the host program for the Moshi mobile terminal app
 * (https://getmoshi.app/docs/install-moshi-hook). This script downloads the
 * release archive named in pin.ts, checks it against the SHA-256 recorded
 * there, and puts the binary in ~/.local/bin. It never runs the vendor's
 * install script.
 *
 * The daemon's `auto-update` setting is moved from `auto` to `ask`, so the
 * daemon reports new releases and the pin decides which one runs.
 *
 * It never pairs the host (`moshi-hook host setup`, `moshi-hook pair`) and
 * never writes agent hook configs (`moshi-hook install`). Those stay manual.
 *
 * macOS, Windows, and Linux hosts without a systemd user manager are
 * skipped: the service is the reason to install the binary.
 */
import { createHash } from "node:crypto"
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rename,
  rm,
  symlink,
} from "node:fs/promises"
import { homedir, userInfo } from "node:os"
import { join } from "node:path"

import { moshiHookPin, type MoshiPin } from "./pin"

export const serviceUnit = "moshi-hook.service"
const defaultCdn = "https://cdn.getmoshi.app"
const repair = "repair: just moshi-install"

/** What the host looks like before any change. */
export interface HostState {
  platform: string
  arch: string
  /** `systemctl --user` reaches a user manager. */
  systemdUser: boolean
  /** Version that ~/.local/bin/moshi-hook reports; null if missing or broken. */
  installedVersion: string | null
  serviceActive: boolean
  serviceEnabled: boolean
  /** The running daemon is a moshi-hook file that has since been replaced. */
  serviceStale: boolean
  /** `moshi-hook set auto-update` value; null if the binary cannot say. */
  autoUpdate: string | null
}

export type Plan =
  | { kind: "skip"; reason: string }
  | {
      kind: "apply"
      asset: string
      /** Download the pinned release and replace the binary. */
      install: boolean
      /** Run `moshi-hook service install` (writes, enables, starts the unit). */
      serviceInstall: boolean
      /** Restart a running service so it leaves the replaced binary. */
      restart: boolean
      /** Stop the daemon from installing releases other than the pin. */
      holdUpdates: boolean
    }

/** Release archive for this host, or null where sync does not manage Moshi. */
export function releaseAsset(platform: string, arch: string): string | null {
  if (platform !== "linux") return null
  const cpu = arch === "x64" ? "x86_64" : arch === "arm64" ? "arm64" : null
  return cpu ? `moshi-hook_Linux_${cpu}.tar.gz` : null
}

/** Reads `0.4.68` out of `moshi-hook 0.4.68`. */
export function parseVersion(output: string): string | null {
  const match = /^moshi-hook v?(\d+\.\d+\.\d+)\s*$/.exec(output.trim())
  return match ? match[1] : null
}

/** Decides what to change. Pure: reads nothing from the host. */
export function planMoshi(pin: MoshiPin, host: HostState): Plan {
  const asset = releaseAsset(host.platform, host.arch)
  if (!asset) {
    return {
      kind: "skip",
      reason:
        `sync manages moshi-hook on Linux x64 and arm64 only ` +
        `(this host: ${host.platform}/${host.arch})`,
    }
  }
  if (!host.systemdUser) {
    return { kind: "skip", reason: "no systemd user manager on this host" }
  }
  const install = host.installedVersion !== pin.version
  return {
    kind: "apply",
    asset,
    install,
    // `service install` runs `enable --now`, which leaves a running service
    // on the old binary, so an upgrade needs its own restart.
    serviceInstall: !host.serviceActive || !host.serviceEnabled,
    // A stale daemon is what an interrupted earlier run leaves behind.
    restart: host.serviceActive && (install || host.serviceStale),
    // Since 0.4.34 the daemon installs new releases by default, which would
    // trade versions with the pin on every sync. A new install is checked
    // again once the pinned binary can report its setting.
    holdUpdates: host.autoUpdate === "auto",
  }
}

export function needsWork(plan: Plan): boolean {
  return (
    plan.kind === "apply" &&
    (plan.install || plan.serviceInstall || plan.restart || plan.holdUpdates)
  )
}

export function describePlan(
  pin: MoshiPin,
  host: HostState,
  plan: Plan,
): string[] {
  if (plan.kind === "skip") return [`moshi-hook: skipped, ${plan.reason}`]
  const lines: string[] = []
  if (plan.install) {
    const from = host.installedVersion ?? "none"
    lines.push(`moshi-hook: install ${pin.version} (installed: ${from})`)
  } else {
    lines.push(`moshi-hook: ${pin.version} is installed`)
  }
  if (plan.holdUpdates) {
    lines.push("moshi-hook: set auto-update from auto to ask")
  }
  if (plan.serviceInstall) {
    lines.push(`${serviceUnit}: install and start`)
  } else if (plan.restart) {
    lines.push(`${serviceUnit}: restart on the new binary`)
  } else {
    lines.push(`${serviceUnit}: active and enabled`)
  }
  return lines
}

export interface Options {
  pin?: MoshiPin
  /** Environment for every child process; HOME picks the install dir. */
  env?: Record<string, string | undefined>
  platform?: string
  arch?: string
  log?: (line: string) => void
}

interface Context {
  pin: MoshiPin
  env: Record<string, string | undefined>
  binDir: string
  bin: string
  log: (line: string) => void
}

interface Result {
  code: number
  stdout: string
  stderr: string
}

/** Runs argv without a shell; a missing command reports exit code 127. */
function exec(ctx: Context, argv: string[]): Result {
  const command = argv[0].includes("/")
    ? argv[0]
    : Bun.which(argv[0], { PATH: ctx.env.PATH ?? "" })
  if (!command)
    return { code: 127, stdout: "", stderr: `${argv[0]}: not found` }
  try {
    const proc = Bun.spawnSync([command, ...argv.slice(1)], {
      env: ctx.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    return {
      code: proc.exitCode ?? 1,
      stdout: proc.stdout.toString(),
      stderr: proc.stderr.toString(),
    }
  } catch (error) {
    return { code: 126, stdout: "", stderr: String(error) }
  }
}

function must(ctx: Context, argv: string[]): string {
  const result = exec(ctx, argv)
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim()
    throw new Error(`${argv.join(" ")} failed (${result.code}): ${detail}`)
  }
  return result.stdout
}

const systemctl = (ctx: Context, ...args: string[]) =>
  exec(ctx, ["systemctl", "--user", ...args])

function installedVersion(ctx: Context, bin: string): string | null {
  const result = exec(ctx, [bin, "version"])
  return result.code === 0 ? parseVersion(result.stdout) : null
}

/** Reads `auto` out of the first line, `auto-update: auto`. */
export function parseAutoUpdate(output: string): string | null {
  const match = /^auto-update:\s*(\S+)\s*$/m.exec(output)
  return match ? match[1] : null
}

function autoUpdate(ctx: Context): string | null {
  const result = exec(ctx, [ctx.bin, "set", "auto-update"])
  return result.code === 0 ? parseAutoUpdate(result.stdout) : null
}

/** True when the unit's main process runs a since-replaced ctx.bin. */
async function serviceStale(ctx: Context): Promise<boolean> {
  const shown = systemctl(ctx, "show", "-p", "MainPID", "--value", serviceUnit)
  const pid = Number(shown.stdout.trim())
  if (shown.code !== 0 || !Number.isInteger(pid) || pid <= 0) return false
  try {
    return (await readlink(`/proc/${pid}/exe`)) === `${ctx.bin} (deleted)`
  } catch {
    return false
  }
}

export async function readHost(
  ctx: Context,
  platform: string,
  arch: string,
): Promise<HostState> {
  const linux = platform === "linux"
  const systemdUser = linux && systemctl(ctx, "show-environment").code === 0
  const version = linux ? installedVersion(ctx, ctx.bin) : null
  const serviceActive =
    systemdUser &&
    systemctl(ctx, "is-active", "--quiet", serviceUnit).code === 0
  return {
    platform,
    arch,
    systemdUser,
    installedVersion: version,
    serviceActive,
    serviceEnabled:
      systemdUser &&
      systemctl(ctx, "is-enabled", "--quiet", serviceUnit).code === 0,
    serviceStale: serviceActive && (await serviceStale(ctx)),
    autoUpdate: systemdUser && version ? autoUpdate(ctx) : null,
  }
}

/** Downloads, verifies, and atomically replaces ~/.local/bin/moshi-hook. */
async function installBinary(ctx: Context, asset: string): Promise<void> {
  const expected = ctx.pin.sha256[asset]
  if (!expected) throw new Error(`moshi/pin.ts has no SHA-256 for ${asset}`)
  const cdn = (ctx.env.MOSHI_HOOK_CDN || defaultCdn).replace(/\/+$/, "")
  const url = `${cdn}/hook/v${ctx.pin.version}/${asset}`
  await mkdir(ctx.binDir, { recursive: true })
  // Staged beside the target so the final rename stays on one filesystem.
  const stage = await mkdtemp(join(ctx.binDir, ".moshi-hook-"))
  try {
    const archive = join(stage, asset)
    const download = exec(ctx, [
      "curl",
      "-fsSL",
      "--retry",
      "2",
      "-o",
      archive,
      url,
    ])
    if (download.code !== 0) {
      throw new Error(
        `could not download ${url}: ${download.stderr.trim()}\n` +
          "The vendor removes old releases; bump moshi/pin.ts if this one is gone.",
      )
    }
    const actual = createHash("sha256")
      .update(await readFile(archive))
      .digest("hex")
    if (actual !== expected) {
      throw new Error(
        `SHA-256 mismatch for ${asset}: got ${actual}, pinned ${expected}`,
      )
    }
    must(ctx, ["tar", "-xzf", archive, "-C", stage, "moshi-hook"])
    const staged = join(stage, "moshi-hook")
    if (!(await lstat(staged)).isFile()) {
      throw new Error(`${asset} does not hold a regular moshi-hook file`)
    }
    await chmod(staged, 0o755)
    const version = installedVersion(ctx, staged)
    if (version !== ctx.pin.version) {
      throw new Error(
        `${asset} reports version ${version ?? "unknown"}, pinned ${ctx.pin.version}`,
      )
    }
    await rename(staged, ctx.bin)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

/** Adds the vendor's `moshi` alias when nothing holds that name. */
async function linkAlias(ctx: Context): Promise<void> {
  const alias = join(ctx.binDir, "moshi")
  try {
    await lstat(alias)
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  await symlink("moshi-hook", alias)
}

function lingerHint(ctx: Context): void {
  let user: string
  try {
    user = userInfo().username
  } catch {
    return
  }
  const result = exec(ctx, [
    "loginctl",
    "show-user",
    user,
    "-p",
    "Linger",
    "--value",
  ])
  if (result.code === 0 && result.stdout.trim() === "no") {
    ctx.log(
      "moshi-hook: linger is off, so the service stops at logout and does " +
        "not start at boot. To change that: loginctl enable-linger",
    )
  }
}

/**
 * Checks or applies the plan. Returns the process exit code: `--check`
 * returns 1 when `--run` would change something.
 */
export async function ensureMoshi(
  mode: "--check" | "--run",
  options: Options = {},
): Promise<number> {
  const env = options.env ?? process.env
  const binDir = join(env.HOME || homedir(), ".local/bin")
  const ctx: Context = {
    pin: options.pin ?? moshiHookPin,
    env,
    binDir,
    bin: join(binDir, "moshi-hook"),
    log: options.log ?? ((line: string) => console.log(line)),
  }
  const host = await readHost(
    ctx,
    options.platform ?? process.platform,
    options.arch ?? process.arch,
  )
  const plan = planMoshi(ctx.pin, host)
  for (const line of describePlan(ctx.pin, host, plan)) ctx.log(line)
  if (plan.kind === "skip") return 0
  if (mode === "--check") {
    if (!needsWork(plan)) return 0
    ctx.log(`moshi-hook: changes needed (${repair})`)
    return 1
  }
  if (plan.install) await installBinary(ctx, plan.asset)
  await linkAlias(ctx)
  if (plan.holdUpdates || (plan.install && autoUpdate(ctx) === "auto")) {
    must(ctx, [ctx.bin, "set", "auto-update", "ask"])
    if (!plan.holdUpdates)
      ctx.log("moshi-hook: set auto-update from auto to ask")
  }
  if (plan.serviceInstall) must(ctx, [ctx.bin, "service", "install"])
  if (plan.restart) must(ctx, ["systemctl", "--user", "restart", serviceUnit])
  if (systemctl(ctx, "is-active", "--quiet", serviceUnit).code !== 0) {
    throw new Error(
      `${serviceUnit} is not active. Inspect it with: ` +
        `systemctl --user status ${serviceUnit}`,
    )
  }
  if (needsWork(plan))
    ctx.log(`moshi-hook: ${ctx.pin.version} installed, service active`)
  lingerHint(ctx)
  return 0
}

if (import.meta.main) {
  const mode = process.argv[2] ?? "--check"
  if (mode !== "--check" && mode !== "--run") {
    console.error("Usage: bun moshi/install.ts [--check|--run]")
    process.exit(2)
  }
  try {
    process.exit(await ensureMoshi(mode))
  } catch (error) {
    console.error(
      `moshi-hook: ${error instanceof Error ? error.message : error}`,
    )
    console.error(repair)
    process.exit(1)
  }
}
