import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve, win32 } from "node:path"
import { parseArgs } from "node:util"

export type ManagedLinkOs =
  | "linux/base" | "linux/omarchy" | "linux/wsl" | "mac" | "windows"

export interface ManagedLinkLine {
  src: string
  dst: string
  os?: ManagedLinkOs
}

type HostPlatform = ManagedLinkOs | "other"

const platforms: Record<ManagedLinkOs, true> = {
  "linux/base": true,
  "linux/omarchy": true,
  "linux/wsl": true,
  mac: true,
  windows: true,
}
const protectedWslDestinations = new Set([
  ".profile",
  ".bash_profile",
  ".bashrc",
  "$XDG_CONFIG_HOME/starship.toml",
])
const xdgPrefix = "$XDG_CONFIG_HOME/"

interface Link {
  src: string
  dst: string
  protect: boolean
  allowDirectory: boolean
}

interface LinkPaths {
  dotfiles: string
  home: string
  config: string
}

function isManagedLinkOs(value: unknown): value is ManagedLinkOs {
  return typeof value === "string" && Object.hasOwn(platforms, value)
}

function relativePath(value: string): string {
  if (
    value.startsWith("/") ||
    value.includes("\0") || value.includes("\\") || win32.parse(value).root ||
    value.split("/").includes("..") ||
    value.split("/").every((part) => part === "" || part === ".")
  ) {
    throw new Error(`expected a relative path: ${value}`)
  }
  return value
}

function parseRecord(line: string): ManagedLinkLine {
  const value: unknown = JSON.parse(line)
  if (
    typeof value !== "object" || value === null || Array.isArray(value) ||
    !Object.hasOwn(value, "src") || !Object.hasOwn(value, "dst")
  ) {
    throw new Error("expected an object with src and dst")
  }
  if (Object.keys(value).some((key) => !["src", "dst", "os"].includes(key))) {
    throw new Error("only src, dst, and os fields are supported")
  }

  // JSON.parse keeps only the last value for a repeated key.
  const keys = new Set<string>()
  for (const match of line.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
    if (!/^\s*:/.test(line.slice(match.index + match[0].length))) continue
    const key: string = JSON.parse(match[0])
    if (keys.has(key)) throw new Error(`duplicate field ${JSON.stringify(key)}`)
    keys.add(key)
  }
  const { src, dst, os } = value as Record<string, unknown>
  if (typeof src !== "string" || typeof dst !== "string") {
    throw new Error("src and dst must be path strings")
  }
  if (!Object.hasOwn(value, "os")) return { src, dst }
  if (!isManagedLinkOs(os)) {
    throw new Error(`unknown os selector: ${String(os)}`)
  }
  return { src, dst, os }
}

function readLinks(
  manifest: string,
  paths: LinkPaths,
  platform: HostPlatform,
  claimed: Map<string, string>,
): Link[] {
  const links: Link[] = []
  const lines = readFileSync(manifest, "utf8").split("\n")
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue
    const location = `${manifest}:${index + 1}`
    try {
      const record = parseRecord(line)
      const scope = record.os
      const src = join(paths.dotfiles, relativePath(record.src))
      const raw = record.dst
      let dst: string
      if (raw.startsWith(xdgPrefix)) {
        dst = join(paths.config, relativePath(raw.slice(xdgPrefix.length)))
      } else {
        if (raw.startsWith("$")) {
          throw new Error(`unsupported destination prefix: ${raw}`)
        }
        dst = join(paths.home, relativePath(raw))
      }

      const inherited = platform === "linux/omarchy" && scope === "linux/base"
      if (scope !== undefined && scope !== platform && !inherited) continue
      const previous = claimed.get(dst)
      if (previous) {
        throw new Error(`destination ${dst} is already set at ${previous}`)
      }
      claimed.set(dst, location)
      const protect = scope === "linux/base" || scope === "linux/omarchy" ||
        (scope === "linux/wsl" && protectedWslDestinations.has(raw))
      links.push({ src, dst, protect, allowDirectory: scope === "linux/omarchy" })
    } catch (error) {
      throw new Error(`${location}: ${errorMessage(error)}`)
    }
  }
  return links
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code
}

function statEntry(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })
}

function canonicalPath(path: string, seen = new Set<string>()): string {
  try {
    return realpathSync(path)
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error
  }
  // Resolve missing tails as Python's Path.resolve(strict=False) does.
  if (seen.has(path)) throw new Error(`symbolic link loop: ${path}`)
  seen.add(path)
  const parent = dirname(path)
  if (statEntry(path)?.isSymbolicLink()) {
    return canonicalPath(resolve(parent, readlinkSync(path)), seen)
  }
  if (parent === path) return path
  return join(canonicalPath(parent, seen), basename(path))
}

function saveBackup(dst: string, symbolic: boolean): void {
  for (let number = 1; ; number++) {
    const backup = `${dst}.~${number}~`
    try {
      if (symbolic) symlinkSync(readlinkSync(dst), backup)
      else linkSync(dst, backup)
      return
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error
    }
  }
}

function applyLink({ src, dst, protect, allowDirectory }: Link): void {
  const source = statEntry(src)
  if (protect && !source?.isFile() && !(allowDirectory && source?.isDirectory())) {
    throw new Error(
      `managed link source is missing or has the wrong type: ${src}`,
    )
  }
  if (source?.isSymbolicLink()) return
  const old = statEntry(dst)
  if (old?.isSymbolicLink() && readlinkSync(dst) === src) return
  if (old?.isDirectory()) {
    throw new Error(`managed link destination is a directory: ${dst}`)
  }

  const parent = dirname(dst)
  mkdirSync(parent, { recursive: true })
  const linkType = source?.isDirectory() ? "dir" : "file"
  if (!old) {
    symlinkSync(src, dst, linkType)
    return
  }

  const directory = mkdtempSync(join(parent, ".dotfiles-link-"))
  try {
    const replacement = join(directory, "link")
    symlinkSync(src, replacement, linkType)
    if (protect) saveBackup(dst, old.isSymbolicLink())
    renameSync(replacement, dst)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function checkLinks(links: Link[]): number {
  let status = 0
  for (const { src, dst } of links) {
    let problem: string
    if (!statEntry(dst)?.isSymbolicLink()) problem = "is missing"
    else if (canonicalPath(dst) !== canonicalPath(src)) {
      problem = "points to the wrong target"
    } else continue

    console.error(`managed link ${problem}: ${dst} (repair: just sync)`)
    status = 1
  }
  return status
}

function retireLink({ src, dst }: Link): void {
  if (!statEntry(dst)?.isSymbolicLink()) return
  try {
    if (!statSync(dirname(src), { throwIfNoEntry: false })?.isDirectory()) return
    if (canonicalPath(dst) !== canonicalPath(src)) return
    unlinkSync(dst)
    console.log(`removed retired link: ${dst}`)
  } catch (error) {
    console.error(
      `WARNING: could not retire link ${dst}: ${errorMessage(error)}`,
    )
  }
}

function detectHostPlatform(): HostPlatform {
  switch (process.platform) {
    case "darwin": return "mac"
    case "win32": return "windows"
    case "linux": {
      if (process.env.WSL_DISTRO_NAME) return "linux/wsl"
      try {
        const version = readFileSync(process.env.PROC_VERSION || "/proc/version", "utf8")
        if (/microsoft/i.test(version)) return "linux/wsl"
      } catch {
        // Some containers do not expose the kernel version file.
      }
      try {
        const release = readFileSync(
          process.env.DOTFILES_OS_RELEASE || "/etc/os-release", "utf8",
        )
        if (/^ID=(?:omarchy|"omarchy"|'omarchy')[ \t]*\r?$/m.test(release)) {
          return "linux/omarchy"
        }
      } catch {
        // A Linux host without os-release still receives the base links.
      }
      return "linux/base"
    }
    default: return "other"
  }
}

function main(): number {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options: {
      dotfiles: { type: "string" },
      os: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  })
  const usage = "Usage: symlinks.ts <apply|check> [--dotfiles PATH] [--os PLATFORM]"
  if (values.help) {
    console.log(usage)
    return 0
  }
  const [mode, extra] = positionals
  const platform = values.os ?? detectHostPlatform()
  if (
    extra || (mode !== "apply" && mode !== "check") ||
    (platform !== "other" && !isManagedLinkOs(platform))
  ) throw new Error(usage)
  const home = homedir()
  const paths = {
    dotfiles: resolve(values.dotfiles ?? join(import.meta.dir, "../..")),
    home,
    config: process.env.XDG_CONFIG_HOME || join(home, ".config"),
  }
  const manifests = join(paths.dotfiles, "linux", "zsh")
  const claimed = new Map<string, string>()
  const links = readLinks(
    join(manifests, "managed-links.jsonl"), paths, platform, claimed,
  )
  const retiredPath = join(manifests, "retired-links.jsonl")
  const retired = existsSync(retiredPath)
    ? readLinks(retiredPath, paths, platform, claimed)
    : []
  if (mode === "check") return checkLinks(links)
  for (const link of links) applyLink(link)
  for (const link of retired) retireLink(link)
  return 0
}

try {
  process.exitCode = main()
} catch (error) {
  console.error(`dotfiles links: ${errorMessage(error)}`)
  process.exitCode = 1
}
