import { expect, test } from "bun:test"
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { linkPointsTo, regularExecutable, runHealthCommand } from "./health"

test("rejects missing, nonexecutable, and symlinked ud binaries", () => {
  const fixture = mkdtempSync(join(tmpdir(), "dotfiles-health-"))
  try {
    const binary = join(fixture, "ud")
    expect(regularExecutable(binary)).toBe(false)
    writeFileSync(binary, "#!/bin/sh\nexit 0\n", { mode: 0o644 })
    expect(regularExecutable(binary)).toBe(false)
    chmodSync(binary, 0o755)
    expect(regularExecutable(binary)).toBe(true)
    const link = join(fixture, "link")
    symlinkSync(binary, link)
    expect(regularExecutable(link)).toBe(false)
    expect(regularExecutable(fixture)).toBe(false)
  } finally {
    rmSync(fixture, { recursive: true, force: true })
  }
})

test("requires a real link to the expected Herdr config", () => {
  const fixture = mkdtempSync(join(tmpdir(), "dotfiles-health-"))
  try {
    const config = join(fixture, "config.toml")
    const other = join(fixture, "other.toml")
    const link = join(fixture, "runtime.toml")
    writeFileSync(config, "")
    writeFileSync(other, "")
    expect(linkPointsTo(config, config)).toBe(false)
    expect(linkPointsTo(link, config)).toBe(false)
    symlinkSync(config, link)
    expect(linkPointsTo(link, config)).toBe(true)
    expect(linkPointsTo(link, other)).toBe(false)
  } finally {
    rmSync(fixture, { recursive: true, force: true })
  }
})

test("health commands return failures without throwing", () => {
  expect(runHealthCommand(["bash", "-c", "exit 0"])).toBe(true)
  expect(runHealthCommand(["bash", "-c", "exit 7"])).toBe(false)
  expect(runHealthCommand(["/nonexistent/dotfiles-tool"])).toBe(false)
  expect(runHealthCommand(["bash", "-c", 'test "$HEALTH_TEST" = yes'],
    { HEALTH_TEST: "yes" })).toBe(true)
})
