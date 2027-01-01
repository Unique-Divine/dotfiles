/** Inspect or provision encrypted SSD swap on an Omarchy machine. */
import { execFileSync } from "node:child_process"
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync,
  readFileSync, realpathSync, statfsSync, writeFileSync,
} from "node:fs"
import { join } from "node:path"

const gib = 2 ** 30
const rootFile = "/swap/overflow"
const workDir = "/w/.swap"
const mapper = "/dev/mapper/ud_work_swap"
const units = ["swap-overflow.swap", "work-swap.service"]
const system = "/etc/systemd/system"

// Use system binaries directly. No shell, PATH lookup, or package install.
function run(program: string, ...args: string[]) {
  return execFileSync("/usr/bin/" + program, args, { encoding: "utf8" }).trim()
}

function inspect() {
  console.log(run("swapon", "--show"))
  console.log(run("df", "-hT", "/", "/w"))
  if (run("findmnt", "-nro", "FSTYPE", "-M", "/") !== "btrfs") {
    throw new Error("Expected Btrfs on /")
  }
  const device = run("findmnt", "-nro", "SOURCE", "-M", "/").split("[")[0]
  if (run("lsblk", "-dnro", "TYPE", device) !== "crypt") {
    throw new Error("Expected an encrypted root device")
  }
  if (run("findmnt", "-nro", "FSTYPE", "-M", "/w") !== "ext4") {
    throw new Error("Expected a distinct ext4 mount at /w")
  }
  run("systemctl", "is-active", "w.mount")
  run("systemd-analyze", "verify", "/run/systemd/generator/w.mount",
    ...units.map(name => join(import.meta.dir, name)))
}

export function checkSwaps(table: string, workDevice: string, pageSize: number) {
  const rows = table.trim().split("\n").slice(1).map(line => line.split(/\s+/))
  for (const [path, priority] of [[rootFile, "50"], [workDevice, "10"]] as const) {
    const row = rows.find(fields => fields[0] === path)
    if (!row || Number(row[2]) * 1024 !== 16 * gib - pageSize || row[4] !== priority) {
      throw new Error(`Expected 16 GiB swap at priority ${priority}: ${path}`)
    }
  }
}

function verify() {
  for (const name of units) {
    if (!readFileSync(join(system, name)).equals(readFileSync(join(import.meta.dir, name)))) {
      throw new Error(`Installed unit differs from dotfiles: ${name}`)
    }
    run("systemctl", "is-enabled", name)
    run("systemctl", "is-active", name)
  }
  checkSwaps(readFileSync("/proc/swaps", "utf8"), realpathSync(mapper),
    Number(run("getconf", "PAGESIZE")))
  if (run("lsblk", "-dnro", "TYPE", mapper) !== "crypt") {
    throw new Error("Expected encrypted work swap")
  }
  console.log("Both 16 GiB swap areas are active and enabled at boot.")
}

function preflight() {
  for (const path of ["/swap", workDir, mapper, ...units.map(name => join(system, name))]) {
    if (lstatSync(path, { throwIfNoEntry: false })) {
      throw new Error(`Existing path, inspect before retry: ${path}`)
    }
  }
  for (const mount of ["/", "/w"]) {
    const { bavail, bsize } = statfsSync(mount)
    if (bavail * bsize < 24 * gib) throw new Error(`Need 24 GiB free on ${mount}`)
  }
}

function install() {
  process.umask(0o077)
  // /w belongs to the desktop user. Pin the directory before creating the
  // backing file, then prevent renames and verify the original path still fits.
  mkdirSync(workDir, { mode: 0o700 })
  const fd = openSync(workDir, constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try {
    const info = fstatSync(fd)
    if (info.uid !== 0 || (info.mode & 0o7777) !== 0o700) {
      throw new Error("Unexpected work swap directory owner or mode")
    }
    process.chdir(`/proc/self/fd/${fd}`)
    closeSync(openSync("overflow", "wx", 0o600))
    run("fallocate", "--length", "16GiB", "overflow")
    run("chattr", "+i", ".")
    const path = lstatSync(workDir)
    if (info.dev !== path.dev || info.ino !== path.ino) throw new Error("Work directory moved")
  } finally {
    process.chdir("/")
    closeSync(fd)
  }

  run("btrfs", "subvolume", "create", "/swap")
  run("btrfs", "filesystem", "mkswapfile", "--size", "16G", rootFile)
  run("btrfs", "inspect-internal", "map-swapfile", rootFile)
  process.umask(0o022)
  for (const name of units) {
    writeFileSync(join(system, name), readFileSync(join(import.meta.dir, name)),
      { flag: "wx", mode: 0o644 })
  }
  run("systemctl", "daemon-reload")
  run("systemctl", "start", ...units)
  run("systemctl", "enable", ...units)
  run("sync", "-f", "/")
}

function main() {
  const [option, ...extra] = Bun.argv.slice(2)
  if (extra.length || (option !== undefined && option !== "--run" && option !== "--apply")) {
    throw new Error("Usage: bun install.ts [--run]")
  }
  inspect()
  if (units.every(name => lstatSync(join(system, name), { throwIfNoEntry: false })?.isFile())) {
    return verify()
  }
  preflight()
  if (!option) return console.log("Ready to allocate 16 GiB each on / and /w. Use --run to install.")
  if (process.geteuid!() !== 0) {
    execFileSync("/usr/bin/sudo", [
      process.execPath, "--no-env-file", "--no-install", import.meta.path, "--run",
    ], { cwd: "/", stdio: "inherit" })
    return
  }
  install()
  inspect()
  verify()
}

if (import.meta.main) main()
