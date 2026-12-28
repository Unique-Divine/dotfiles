import { expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { settings } from "./config.ts"
import { render } from "./statusline.ts"

test("AGY command shows one yellow effort label with context and mode instead of Git", () => {
  const home = mkdtempSync(join(tmpdir(), "agy line "))
  try {
    writeFileSync(join(home, "bunfig.toml"), 'preload = ["./missing-preload.ts"]')
    expect(Bun.spawnSync(["git", "init", "-b", "ud/userbox", home]).success).toBe(true)
    const session = {
      model: { id: "neon", display_name: "Gemini Neon (Medium)", effort: "medium" },
      workspace: { project_dir: home, current_dir: join(home, "elsewhere") }, context_window: { used_percentage: 5.2197265625, total_input_tokens: 26725, context_window_size: 1048576 },
      vim: { mode: "INSERT" }, cycle_mode: "auto",
    }
    const result = Bun.spawnSync(["sh", "-c", settings.statusLine.command], {
      stdin: Buffer.from(JSON.stringify(session)),
      cwd: home, env: { ...process.env, HOME: home },
    })
    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString()).toBe(
      "\x1b[1;7;34m 入れる \x1b[0m \x1b[34m ~\x1b[0m  " +
      "\x1b[33m󰚩 Gemini Neon (m)\x1b[0m  \x1b[36m󰧑 5% (512K)\x1b[0m  " +
      "\x1b[33m⏵⏵ yolo mode\x1b[0m \x1b[2m(esc shift+tab)\x1b[0m",
    )
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("handles setup, visual mode, cycle modes, unknown efforts and model variants", () => {
  expect(render({ model: null, context_window: { used_percentage: null } })).toBe("")
  expect(render({ model: { id: "Carbon", effort: "high" }, vim: { mode: "VISUAL LINE" } }))
    .toBe(
      "\x1b[1;7;35m VISUAL LINE \x1b[0m \x1b[33m󰚩 Carbon (h)\x1b[0m  " +
      "\x1b[32m⏵⏵ default mode\x1b[0m \x1b[2m(shift+tab)\x1b[0m",
    )
  expect(render({ cycle_mode: "plan" }))
    .toBe("\x1b[36m⏵⏵ plan mode\x1b[0m \x1b[2m(shift+tab)\x1b[0m")
  expect(render({ cycle_mode: "accept-edits" }))
    .toBe("\x1b[35m⏵⏵ accept edits\x1b[0m \x1b[2m(shift+tab)\x1b[0m")
  expect(render({ model: { display_name: "Neon (Preview)", effort: "future" }, cycle_mode: "custom" }))
    .toBe(
      "\x1b[33m󰚩 Neon (Preview) (future)\x1b[0m  " +
      "\x1b[33m⏵⏵ custom\x1b[0m \x1b[2m(shift+tab)\x1b[0m",
    )
})

test("the first frame can carry effort only in the model label", () => {
  const model = { display_name: "Gemini Carbon (Medium)" }
  expect(render({ model, cycle_mode: "auto" })).toBe(
    "\x1b[33m󰚩 Gemini Carbon (m)\x1b[0m  " +
    "\x1b[33m⏵⏵ yolo mode\x1b[0m \x1b[2m(shift+tab)\x1b[0m",
  )
  expect(render({ model, cycle_mode: "auto" }))
    .toBe(render({ model: { ...model, effort: "medium" }, cycle_mode: "auto" }))
})

test("uses the active ceiling and omits it without a usable reading", () => {
  const context = { context_window_size: 1048576, total_input_tokens: 26807 }
  expect(render({ context_window: { ...context, used_percentage: 5.2357421875 } })).toContain("5% (512K)")
  expect(render({ context_window: { ...context, used_percentage: 25, total_input_tokens: 262144 } })).toContain("25% (1M)")
  for (const used_percentage of [0, 1, 100]) {
    expect(render({ context_window: { ...context, used_percentage } })).not.toContain("% (")
  }
})

test("falls back to the current path when the project is missing", () => {
  expect(render({ workspace: { current_dir: "/tmp" } })).toContain(" /tmp")
  expect(render({ cwd: "/tmp" })).toContain(" /tmp")
})
