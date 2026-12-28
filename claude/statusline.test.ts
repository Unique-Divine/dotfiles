import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { dotfileSettings } from "./config.ts"
import { render } from "./statusline.ts"

test("omits absent data and preserves Vim labels and reverse video", () => {
  expect(render({ context_window: { used_percentage: null } })).toBe("")
  for (const [mode, color, label] of [
    ["INSERT", 34, "入れる"], ["NORMAL", 32, "普通"], ["VISUAL", 35, "VISUAL"],
  ] as const) {
    expect(render({ vim: { mode }, context_window: { used_percentage: 93 } }))
      .toBe(`\x1b[1;7;${color}m ${label} \x1b[0m \x1b[31m󰧑 93%\x1b[0m`)
  }
})

test("configured command reads JSON and the current theme on every invocation", () => {
  const home = mkdtempSync(join(tmpdir(), "claude line "))
  try {
    writeFileSync(join(home, "bunfig.toml"), 'preload = ["./missing-preload.ts"]')
    expect(Bun.spawnSync(["git", "init", "-b", "ud/sync", home]).success).toBe(true)
    const theme = join(home, ".local/state/omarchy/current/theme")
    mkdirSync(theme, { recursive: true })
    for (const [colors, orange] of [
      ["", "38;5;166"], ['red = "#d14d41"', "38;5;166"],
      ['orange = "tomato"', "38;5;166"], ['orange = "#D0772b"', "38;2;208;119;43"],
    ]) {
      if (colors) writeFileSync(join(theme, "colors.toml"), colors)
      const session = {
        workspace: { project_dir: home, current_dir: join(home, "elsewhere") }, model: { display_name: "Opus" },
        effort: { level: "medium" }, context_window: { used_percentage: 50 },
      }
      const result = Bun.spawnSync(["sh", "-c", dotfileSettings.statusLine.command], {
        cwd: home, env: { ...process.env, HOME: home },
        stdin: Buffer.from(JSON.stringify(session)),
      })
      expect(result.exitCode).toBe(0)
      expect(result.stdout.toString()).toBe(
        `\x1b[34m ~\x1b[0m  \x1b[${orange}m󰚩 Opus (m)\x1b[0m  ` +
        "\x1b[36m󰧑 50%\x1b[0m  \x1b[35m ud/sync\x1b[0m",
      )
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test.each([
  [48011, 12, " (400K)"], [344000, 86, " (400K)"],
  [430000, 86, " (500K)"], [860000, 86, " (1M)"],
  [4000, 1, ""], [0, 0, ""], [420000, 100, ""], [51000, 30, ""],
] as const)("infers the working window for %d tokens at %d%%", (tokens, percent, suffix) => {
  const context_window = { total_input_tokens: tokens, used_percentage: percent, context_window_size: 1000000 }
  expect(render({ context_window })).toContain(`󰧑 ${percent}%${suffix}\x1b[0m`)
})

test("falls back to the current path when the project is missing", () => {
  expect(render({ workspace: { current_dir: "/tmp" } })).toContain(" /tmp")
  expect(render({ cwd: "/tmp" })).toContain(" /tmp")
})
