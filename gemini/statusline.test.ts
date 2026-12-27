import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { settings } from "./config.ts"
import { render } from "./statusline.ts"

test("AGY command shows one yellow effort label with context before Git", () => {
  const home = mkdtempSync(join(tmpdir(), "agy line "))
  try {
    expect(Bun.spawnSync(["git", "init", "-b", "ud/userbox", home]).success).toBe(true)
    const session = {
      model: { id: "neon", display_name: "Gemini Neon (Medium)", effort: "medium" },
      workspace: { current_dir: home }, context_window: { used_percentage: 14.24 },
      vim: { mode: "INSERT" },
    }
    const result = Bun.spawnSync(["sh", "-c", settings.statusLine.command], {
      stdin: Buffer.from(JSON.stringify(session)), env: { ...process.env, HOME: home },
    })
    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString()).toBe(
      "\x1b[1;7;34m 入れる \x1b[0m \x1b[34m~\x1b[0m  " +
      "\x1b[33m󰚩 Gemini Neon (m)\x1b[0m  \x1b[36m󰧑 14%\x1b[0m  " +
      "\x1b[35m ud/userbox\x1b[0m",
    )
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("handles setup, visual mode, unknown efforts and model variants", () => {
  expect(render({ model: null, context_window: { used_percentage: null } })).toBe("")
  expect(render({ model: { id: "Carbon", effort: "high" }, vim: { mode: "VISUAL LINE" } }))
    .toBe("\x1b[1;7;35m VISUAL LINE \x1b[0m \x1b[33m󰚩 Carbon (h)\x1b[0m")
  expect(render({ model: { display_name: "Neon (Preview)", effort: "future" } }))
    .toBe("\x1b[33m󰚩 Neon (Preview) (future)\x1b[0m")
})

test("the first frame can carry effort only in the model label", () => {
  const model = { display_name: "Gemini Carbon (Medium)" }
  expect(render({ model })).toBe("\x1b[33m󰚩 Gemini Carbon (m)\x1b[0m")
  expect(render({ model })).toBe(render({ model: { ...model, effort: "medium" } }))
})
