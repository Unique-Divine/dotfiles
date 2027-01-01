import { bash } from "@uniquedivine/bash"
import { existsSync, readFileSync } from "node:fs"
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

async function main() {
  const check = Bun.argv[2] === "--check"
  if (Bun.argv.length > 2 && (!check || Bun.argv.length > 3)) {
    throw new Error("Usage: bun linux/omarchy/swap/swappiness.ts [--check]")
  }
  const machine = profile(hostname())
  if (machine?.value == null) {
    if (check) return
    throw new Error(`No swappiness configured for ${hostname()}`)
  }
  const { name, value } = machine
  const expected = render(name, value)
  if (!check) return process.stdout.write(expected)

  const path = `/etc/sysctl.d/zz-${name}-swappiness.conf`
  const errors: string[] = []
  if (!existsSync(path) || readFileSync(path, "utf8") !== expected) {
    errors.push(`${path} missing or differs from dotfiles`)
  }
  const config = await bash("systemd-analyze cat-config sysctl.d")
  if (config.exitCode) throw new Error(config.stderr || "Cannot read sysctl.d")
  const boot = bootValue(config.stdout)
  const live = readFileSync("/proc/sys/vm/swappiness", "utf8").trim()
  if (boot !== String(value)) errors.push(`sysctl.d resolves to ${boot ?? "unset"}`)
  if (live !== String(value)) errors.push(`kernel reports ${live}`)
  if (errors.length) {
    throw new Error(`${name} expects ${value}. ${errors.join(". ")}. See linux/README.md#swappiness-for-agent-workloads`)
  }
  console.log(`Swappiness: ${name} file, sysctl.d and kernel agree at ${value}`)
}

if (import.meta.main) {
  main().catch(error => {
    console.error("Swappiness:", error.message)
    process.exitCode = 1
  })
}
