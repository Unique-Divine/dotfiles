import { afterEach, expect, test } from "bun:test"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ManagedLinkLine, ManagedLinkOs } from "./symlinks.ts"

interface Workspace {
  dotfiles: string
  home: string
  config: string
}
const script = join(import.meta.dir, "symlinks.ts")
const scratch: string[] = []
const managed = "managed-links.jsonl"
const retired = "retired-links.jsonl"
const platforms: ManagedLinkOs[] = ["linux/base", "linux/wsl", "mac", "windows"]

afterEach(() => {
  for (const path of scratch.splice(0)) {
    rmSync(path, { force: true, recursive: true })
  }
})

function workspace(): Workspace {
  const root = mkdtempSync(join(tmpdir(), "managed links "))
  scratch.push(root)
  const dotfiles = join(root, "dotfiles checkout")
  const home = join(root, "test home")
  const config = join(root, "xdg config")
  mkdirSync(join(dotfiles, "linux", "zsh"), { recursive: true })
  mkdirSync(home)
  writeFileSync(join(dotfiles, "source file"), "repo config\n")
  return { dotfiles, home, config }
}

function writeLinks(ws: Workspace, rows: ManagedLinkLine[], filename = managed) {
  writeFileSync(
    join(ws.dotfiles, "linux", "zsh", filename),
    rows.map((row) => JSON.stringify(row) + "\n").join(""),
  )
}

function runLinks(
  ws: Workspace, mode: string, os: string | null = "linux/base", useXdg = true,
  env: Record<string, string> = {},
) {
  return Bun.spawnSync(
    [process.execPath, "--no-install", script, mode,
      "--dotfiles", ws.dotfiles, ...(os === null ? [] : ["--os", os])],
    {
      env: {
        ...process.env,
        HOME: ws.home,
        USERPROFILE: ws.home,
        XDG_CONFIG_HOME: useXdg ? ws.config : "",
        ...env,
      },
    },
  )
}

function expectSuccess(result: ReturnType<typeof runLinks>) {
  expect(result.stderr.toString()).toBe("")
  expect(result.exitCode).toBe(0)
}

test("check reports drift and resolves correct dangling links", () => {
  const ws = workspace()
  writeLinks(ws, [{ src: "source file", dst: ".config/tool name" }])
  const dest = join(ws.home, ".config/tool name")
  let checked = runLinks(ws, "check")
  expect(checked.exitCode).toBe(1)
  expect(checked.stderr.toString()).toContain("managed link is missing")
  expect(existsSync(join(ws.home, ".config"))).toBe(false)

  expectSuccess(runLinks(ws, "apply"))
  expectSuccess(runLinks(ws, "check"))
  unlinkSync(join(ws.dotfiles, "source file"))
  expectSuccess(runLinks(ws, "check"))

  unlinkSync(dest)
  const other = join(ws.home, "missing", "other")
  symlinkSync(other, dest)
  checked = runLinks(ws, "check")
  expect(checked.exitCode).toBe(1)
  expect(checked.stderr.toString()).toContain("wrong target")
  expect(readlinkSync(dest)).toBe(other)
})

test.each(platforms)("applies only links for %s and preserves backups", (os) => {
  const ws = workspace()
  writeLinks(ws, [
    { src: "source file", dst: "shared" },
    {
      src: "source file",
      dst: "$XDG_CONFIG_HOME/ghostty/config.ghostty",
      os: "linux/base",
    },
    ...platforms.map((scope) => ({
      src: "source file", dst: `selected/${scope}`, os: scope,
    })),
  ])
  mkdirSync(join(ws.config, "ghostty"), { recursive: true })
  const dest = join(ws.config, "ghostty/config.ghostty")
  writeFileSync(dest, "original\n", { mode: 0o600 })

  expectSuccess(runLinks(ws, "apply", os))
  expectSuccess(runLinks(ws, "apply", os))
  expectSuccess(runLinks(ws, "check", os))
  expect(readlinkSync(join(ws.home, "shared"))).toBe(
    join(ws.dotfiles, "source file"),
  )
  for (const scope of platforms) {
    expect(existsSync(join(ws.home, "selected", scope))).toBe(scope === os)
  }

  const backup = dest + ".~1~"
  if (os === "linux/base") {
    expect(readlinkSync(dest)).toBe(join(ws.dotfiles, "source file"))
    expect(readFileSync(backup, "utf8")).toBe("original\n")
    expect(lstatSync(backup).mode & 0o777).toBe(0o600)
    expect(existsSync(dest + ".~2~")).toBe(false)
  } else {
    expect(lstatSync(dest).isSymbolicLink()).toBe(false)
    expect(readFileSync(dest, "utf8")).toBe("original\n")
    expect(existsSync(backup)).toBe(false)
  }
})

test.skipIf(process.platform !== "linux")(
  "detects Omarchy after WSL and inherits native Linux links",
  () => {
    const ws = workspace()
    const clockSource = join(ws.dotfiles, "clock plugin")
    mkdirSync(clockSource)
    writeLinks(ws, [
      { src: "source file", dst: "native", os: "linux/base" },
      { src: "clock plugin", dst: "clock", os: "linux/omarchy" },
      { src: "source file", dst: "wsl", os: "linux/wsl" },
    ])
    const release = join(ws.home, "os-release")
    const kernel = join(ws.home, "proc-version")
    const env = {
      DOTFILES_OS_RELEASE: release,
      PROC_VERSION: kernel,
      WSL_DISTRO_NAME: "",
    }
    const apply = () => expectSuccess(runLinks(ws, "apply", null, true, env))
    const clock = join(ws.home, "clock")
    writeFileSync(release, "ID=arch\nID_LIKE=omarchy\n")
    writeFileSync(kernel, "Linux version native\n")
    apply()
    expect(readlinkSync(join(ws.home, "native"))).toBe(
      join(ws.dotfiles, "source file"),
    )
    expect(existsSync(clock)).toBe(false)

    writeFileSync(release, 'ID="omarchy"\n')
    writeFileSync(kernel, "Linux version Microsoft-WSL2\n")
    apply()
    expect(existsSync(join(ws.home, "wsl"))).toBe(true)
    expect(existsSync(clock)).toBe(false)

    writeFileSync(kernel, "Linux version native\n")
    unlinkSync(join(ws.home, "native"))
    writeFileSync(clock, "existing clock")
    expect(runLinks(ws, "check", null, true, env).exitCode).toBe(1)
    apply()
    apply()
    expectSuccess(runLinks(ws, "check", null, true, env))
    expect(readlinkSync(clock)).toBe(clockSource)
    expect(readFileSync(clock + ".~1~", "utf8")).toBe("existing clock")
    expect(existsSync(clock + ".~2~")).toBe(false)
  },
)

test("retires only matching links, including dangling ones", () => {
  const ws = workspace()
  writeLinks(ws, [])
  writeLinks(ws, [
    { src: "source file", dst: "retired" },
    { src: "source file", dst: "owned" },
    { src: "source file", dst: "custom" },
  ], retired)
  unlinkSync(join(ws.dotfiles, "source file"))
  symlinkSync(join(ws.dotfiles, "source file"), join(ws.home, "retired"))
  symlinkSync(join(ws.home, "another file"), join(ws.home, "custom"))
  writeFileSync(join(ws.home, "owned"), "mine\n")

  expectSuccess(runLinks(ws, "apply"))
  expect(lstatSync(join(ws.home, "retired"), { throwIfNoEntry: false }))
    .toBeUndefined()
  expect(readFileSync(join(ws.home, "owned"), "utf8")).toBe("mine\n")
  expect(readlinkSync(join(ws.home, "custom"))).toBe(
    join(ws.home, "another file"),
  )
})

test("defaults XDG config to .config", () => {
  const ws = workspace()
  writeLinks(ws, [
    { src: "source file", dst: "$XDG_CONFIG_HOME/ghostty/config.ghostty" },
  ])

  expectSuccess(runLinks(ws, "apply", "linux/base", false))
  const dest = join(ws.home, ".config/ghostty/config.ghostty")
  expect(lstatSync(dest).isSymbolicLink()).toBe(true)
})

test.each([
  ["{", ""],
  [
    '{"src":"source file","dst":"second","platform":"mac"}',
    "only src, dst, and os",
  ],
  [
    '{"src":"source file","dst":"second","os":"linux/native"}',
    "unknown os selector",
  ],
  ['{"src":"source file","dst":"second","os":null}', "unknown os selector"],
  ['{"src":"source file","dst":12}', "src and dst must be path strings"],
  ['{"src":"source file","dst":"one","dst":"two"}', "duplicate field"],
  [
    String.raw`{"src":"source file","dst":"one","\u0064st":"two"}`,
    "duplicate field",
  ],
  ['{"src":"../source","dst":"second","os":"mac"}', "expected a relative path"],
  ['{"src":"source file","dst":"first"}', "is already set at"],
  [
    '{"src":"source file","dst":"$XDG_CACHE_HOME/tool"}',
    "unsupported destination prefix",
  ],
])("rejects invalid row %s before any changes", (row, message) => {
  const ws = workspace()
  writeFileSync(
    join(ws.dotfiles, "linux", "zsh", managed),
    '{"src":"source file","dst":"first"}\n' + row + "\n",
  )

  const result = runLinks(ws, "apply")
  expect(result.exitCode).toBe(1)
  expect(result.stderr.toString()).toContain("managed-links.jsonl:2")
  if (message) expect(result.stderr.toString()).toContain(message)
  expect(existsSync(join(ws.home, "first"))).toBe(false)
})

test("validates the retired manifest before applying any links", () => {
  const ws = workspace()
  writeLinks(ws, [{ src: "source file", dst: "first" }])
  writeLinks(ws, [{ src: "source file", dst: "first" }], retired)

  const result = runLinks(ws, "apply")
  expect(result.exitCode).toBe(1)
  expect(result.stderr.toString()).toContain("retired-links.jsonl:1")
  expect(result.stderr.toString()).toContain("managed-links.jsonl:1")
  expect(existsSync(join(ws.home, "first"))).toBe(false)
})

test.each(platforms)("protects Bash startup links on %s", (os) => {
  const ws = workspace()
  const destinations = [".profile", ".bash_profile", ".bashrc"]
  const bashRows = readFileSync(join(import.meta.dir, managed), "utf8")
    .trim().split("\n")
    .map((line: string): ManagedLinkLine => JSON.parse(line))
    .filter(({ dst }) => destinations.includes(dst))
  for (const { src } of bashRows) {
    mkdirSync(join(ws.dotfiles, "linux", "bash"), { recursive: true })
    writeFileSync(join(ws.dotfiles, src), "#!/usr/bin/env bash\n")
  }
  writeLinks(ws, bashRows)
  const profile = join(ws.home, ".profile")
  const rc = join(ws.home, ".bashrc")
  const oldRc = join(ws.home, "old rc")
  writeFileSync(profile, "previous profile\n")
  symlinkSync(oldRc, rc)

  expectSuccess(runLinks(ws, "apply", os))
  expectSuccess(runLinks(ws, "apply", os))
  expectSuccess(runLinks(ws, "check", os))
  if (os === "mac" || os === "windows") {
    expect(readFileSync(profile, "utf8")).toBe("previous profile\n")
    expect(readlinkSync(rc)).toBe(oldRc)
    expect(existsSync(profile + ".~1~")).toBe(false)
    expect(existsSync(join(ws.home, ".bash_profile"))).toBe(false)
    return
  }
  expect(readFileSync(profile + ".~1~", "utf8")).toBe("previous profile\n")
  expect(readlinkSync(rc + ".~1~")).toBe(oldRc)
  expect(lstatSync(rc + ".~2~", { throwIfNoEntry: false })).toBeUndefined()
  expect(readlinkSync(join(ws.home, ".bash_profile"))).toBe(
    join(ws.dotfiles, "linux/bash/bash_profile.sh"),
  )
})

test("preserves a Bash startup path that is a directory", () => {
  const ws = workspace()
  const dir = join(ws.home, ".bashrc")
  mkdirSync(dir)
  writeLinks(ws, [{ src: "source file", dst: ".bashrc", os: "linux/wsl" }])
  const run = runLinks(ws, "apply", "linux/wsl")
  expect(run.exitCode).toBe(1)
  expect(run.stderr.toString()).toContain("destination is a directory")
  expect(lstatSync(dir).isDirectory()).toBe(true)
})
