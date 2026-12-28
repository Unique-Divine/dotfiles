import { afterEach, beforeEach, expect, test } from "bun:test"
import { readlinkSync, symlinkSync } from "node:fs"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { settings } from "./config.ts"

let home: string
let path: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "agy settings "))
  path = join(home, ".gemini/antigravity-cli/settings.json")
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

function run(...args: string[]) {
  return Bun.spawnSync([process.execPath, join(import.meta.dir, "config.ts"), ...args], {
    env: { ...process.env, HOME: home },
  })
}

test("sync creates private settings, then leaves them alone", () => {
  expect(run("--check").exitCode).toBe(1)
  expect(run("--dry-run").success).toBe(true)
  expect(existsSync(path)).toBe(false)
  expect(run("--run").success).toBe(true)
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(settings)
  const before = statSync(path)
  expect(before.mode & 0o777).toBe(0o600)
  expect(run("--run").success).toBe(true)
  expect(statSync(path).ino).toBe(before.ino)
  expect(run("--check").success).toBe(true)
})

test("repair preserves personal settings and explicit permission rules", () => {
  const local = {
    model: "custom", trustedWorkspaces: ["private"], telemetry: false,
    permissions: { ask: ["command(special)"], deny: ["command(blocked)"] },
  }
  mkdirSync(dirname(path), { recursive: true })
  const text = JSON.stringify({
    ...local, toolPermission: "proceed-in-sandbox", enableTerminalSandbox: true,
    statusLine: { command: "old private command" },
  })
  writeFileSync(path, text)
  const check = run("--run", "--check")
  expect(check.exitCode).toBe(1)
  expect(check.stdout.toString()).toContain("statusLine.command")
  expect(check.stdout.toString()).not.toContain("private")
  expect(readFileSync(path, "utf8")).toBe(text)
  expect(run("--run").success).toBe(true)
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
    ...local, ...settings,
    agentMode: "auto",
    toolPermission: "always-proceed",
    artifactReviewPolicy: "always-proceed",
    enableTerminalSandbox: false,
  })
})

test.each(["null", "[]", "{private"])("rejects bad input %s without rewriting", text => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  const result = run("--run")
  expect(result.success).toBe(false)
  expect(result.stderr.toString()).not.toContain("{private")
  expect(readFileSync(path, "utf8")).toBe(text)
})

test("preflight and repair keybindings without touching personal shortcuts", () => {
  const keys = join(dirname(path), "keybindings.json")
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(keys, "[]")
  expect(run("--run").success).toBe(false)
  expect(existsSync(path)).toBe(false)
  const local = { "edit.yank": ["ctrl+y"], "cli.escape": ["esc"] }
  writeFileSync(keys, JSON.stringify(local))
  expect(run("--dry-run").success).toBe(true)
  expect(JSON.parse(readFileSync(keys, "utf8"))).toEqual(local)
  expect(run("--run").success).toBe(true)
  expect(JSON.parse(readFileSync(keys, "utf8"))).toEqual({
    ...local,
    "cli.escape": ["ctrl+o", "ctrl+c"],
    "view.toggle_trajectory": ["ctrl+t"],
    "cli.cycle_mode": ["shift+tab"],
  })
  expect(run("--check").success).toBe(true)
  writeFileSync(keys, JSON.stringify(local))
  expect(run("--check").success).toBe(false)
})

test("preflight linked AGY keys and update their target in place", () => {
  const link = join(dirname(path), "keybindings.json")
  const target = join(home, "keys.json")
  mkdirSync(dirname(path), { recursive: true })
  symlinkSync(target, link)
  expect(run("--run").success).toBe(false)
  for (const invalid of [42, [42]]) {
    writeFileSync(target, JSON.stringify({ "edit.yank": invalid }))
    expect(run("--run").success).toBe(false)
    expect(existsSync(path)).toBe(false)
  }
  writeFileSync(target, "{}")
  expect(run("--run").success).toBe(true)
  expect(readlinkSync(link)).toBe(target)
  expect(JSON.parse(readFileSync(target, "utf8"))["cli.escape"]).toEqual(["ctrl+o", "ctrl+c"])
  expect(run("--check").success).toBe(true)
})

test("reject AGY shortcut links to settings before writing", () => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, "{}")
  symlinkSync(path, join(dirname(path), "keybindings.json"))
  expect(run("--run").success).toBe(false)
  expect(readFileSync(path, "utf8")).toBe("{}")
})

test("preserve linked AGY settings and reject dangling links before writing keys", () => {
  const target = join(home, "settings.json")
  const keys = join(dirname(path), "keybindings.json")
  mkdirSync(dirname(path), { recursive: true })
  symlinkSync(target, path)
  expect(run("--run").success).toBe(false)
  expect(existsSync(keys)).toBe(false)
  expect(existsSync(target)).toBe(false)

  writeFileSync(target, JSON.stringify({ model: "custom" }))
  expect(run("--run").success).toBe(true)
  expect(readlinkSync(path)).toBe(target)
  expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ model: "custom", ...settings })
  const before = statSync(target)
  expect(run("--run").success).toBe(true)
  expect(statSync(target).ino).toBe(before.ino)
  expect(run("--check").success).toBe(true)
})

test("reject AGY settings and shortcut links to the same target", () => {
  const target = join(home, "shared.json")
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(target, "{}")
  symlinkSync(target, path)
  symlinkSync(target, join(dirname(path), "keybindings.json"))
  expect(run("--run").success).toBe(false)
  expect(readFileSync(target, "utf8")).toBe("{}")
  expect(readlinkSync(path)).toBe(target)
})
