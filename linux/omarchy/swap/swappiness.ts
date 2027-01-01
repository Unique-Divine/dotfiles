import { execFileSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { lstatSync, readFileSync } from "node:fs"
import { hostname } from "node:os"

const guide = `# Linux weighs swapping idle application pages against dropping cached files.
# Higher values make swapping relatively cheaper. These are examples on a
# continuous scale, not RAM percentages or thresholds for starting swap.
#
#   0  Wait until free and file-backed pages fall below a zone's high watermark.
#   1  Omarchy default here. Strongly favor dropping file cache.
#  20  Still strongly prefer file cache reclaim, with more room for swapping.
#  40  Favor file cache reclaim less strongly than at 20.
#  60  Linux default. Still favor reclaiming file cache. First trial for agents.
# 100  Assume equal I/O cost for swapping and reading files back.
# 150  Favor swapping. May suit fast compressed swap, but watch SSD activity.
# 200  Strongest bias toward swapping. Hot pages may have to come right back.
#
# https://docs.kernel.org/admin-guide/sysctl/vm.html#swappiness`

const machines = [
  { name: "userbox", host: "ud-microsoft-surfacelaptop", value: 60 },
  { name: "homebox", host: "ud-alienware-x14r2", value: null },
]

export function profile(host: string) {
  return machines.find(machine => machine.host === host.toLowerCase())
}

export function render(name: string, value: number): string {
  if (!Number.isInteger(value) || value < 0 || value > 200) {
    throw new Error("Swappiness must be an integer from 0 through 200")
  }
  return `# Generated for ${name} by linux/omarchy/swap/swappiness.ts\n${guide}\nvm.swappiness = ${value}\n`
}

export function bootValue(config: string): string | undefined {
  return [...config.matchAll(/^\s*-?vm[./]swappiness\s*=\s*(\S+)/gm)].at(-1)?.[1]
}

function readOverride(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) return
  if (!info.isFile()) throw new Error(`Expected a regular file: ${path}`)
  return readFileSync(path, "utf8")
}

const oldUserboxHash = "c0c4f416c8de8f96e0bb0ed5965876c7e7915a9d52760fc6c48b48fdc7b41f2a"

export function validateReplacement(expected: string, current?: string, legacy?: string) {
  if (current !== undefined && current.split("\n")[0] !== expected.split("\n")[0]) {
    throw new Error("Refusing to replace an unmanaged swappiness override")
  }
  if (legacy !== undefined && (!expected.startsWith("# Generated for userbox ") ||
      createHash("sha256").update(legacy).digest("hex") !== oldUserboxHash)) {
    throw new Error("Inspect modified 99- override before migrating")
  }
}

function liveValue() {
  return readFileSync("/proc/sys/vm/swappiness", "utf8").trim()
}

function install(path: string, expected: string, value: number) {
  const oldPath = path.replace("/zz-", "/99-")
  const legacy = readOverride(oldPath)
  const current = readOverride(path)
  validateReplacement(expected, current, legacy)

  // Only system utilities run as root. Stage beside the destination for
  // an atomic rename, without a user-writable intermediate file.
  if (current !== expected) {
    const tmp = path + "." + randomUUID()
    execFileSync("/usr/bin/sudo", ["/usr/bin/install", "-m", "0644", "/dev/stdin", tmp],
      { input: expected, stdio: ["pipe", "inherit", "inherit"] })
    execFileSync("/usr/bin/sudo", ["/usr/bin/mv", "-T", tmp, path], { stdio: "inherit" })
  }
  if (liveValue() !== String(value)) {
    execFileSync("/usr/bin/sudo", ["/usr/bin/sysctl", "-w", `vm.swappiness=${value}`],
      { stdio: "inherit" })
    if (liveValue() !== String(value)) throw new Error("Swappiness readback failed")
  }
  if (legacy !== undefined) {
    execFileSync("/usr/bin/sudo", ["/usr/bin/unlink", oldPath], { stdio: "inherit" })
  }
}

function main() {
  const [option, ...extra] = Bun.argv.slice(2)
  if (extra.length || (option !== undefined && option !== "--check" && option !== "--run")) {
    throw new Error("Usage: bun swappiness.ts [--run | --check]")
  }
  const machine = profile(hostname())
  if (machine?.value == null) {
    if (option === "--check") return
    throw new Error(`No swappiness configured for ${hostname()}`)
  }
  const { name, value } = machine
  const expected = render(name, value)
  if (!option) return process.stdout.write(expected)

  const path = `/etc/sysctl.d/zz-${name}-swappiness.conf`
  if (option === "--run") install(path, expected, value)
  const errors: string[] = []
  if (readOverride(path) !== expected) {
    errors.push(`${path} missing or differs from dotfiles`)
  }
  const config = execFileSync("/usr/bin/systemd-analyze", ["cat-config", "sysctl.d"],
    { encoding: "utf8" })
  const boot = bootValue(config)
  const live = liveValue()
  if (boot !== String(value)) errors.push(`sysctl.d resolves to ${boot ?? "unset"}`)
  if (live !== String(value)) errors.push(`kernel reports ${live}`)
  if (errors.length) {
    throw new Error(`${name} expects ${value}. ${errors.join(". ")}. See linux/README.md#swappiness-for-agent-workloads`)
  }
  console.log(`Swappiness: ${name} file, sysctl.d and kernel agree at ${value}`)
}

if (import.meta.main) {
  try {
    main()
  } catch (error) {
    console.error("Swappiness:", error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
