import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

import { segments } from "./statusline.ts"

test.each([
  ["none", "none"], ["minimal", "min"], ["low", "l"], ["medium", "m"],
  ["high", "h"], ["xhigh", "xh"], ["max", "max"], ["ultra", "ult"],
  ["persistent", "per"], ["future", "future"],
])("labels %s effort", (effort, label) => {
  expect(segments({ model: "Opus", effort })[0].text).toBe(`󰚩 Opus (${label})`)
})

test.each([
  [0, "cyan", 0], [22.5, "cyan", 22], [50, "cyan", 50], [59, "cyan", 59],
  [59.5, "yellow", 60], [60, "yellow", 60], [72, "yellow", 72], [92, "yellow", 92],
  [92.5, "yellow", 92], [92.6, "red", 93], [93, "red", 93], [100, "red", 100],
] as const)("colors %d percent", (used, style, rounded) => {
  expect(segments({ used })).toEqual([{ style, text: `󰧑 ${rounded}%` }])
})

test("shortens only the home directory and its descendants", () => {
  const home = homedir()
  expect(segments({ cwd: home })[0].text).toBe(" ~")
  expect(segments({ cwd: home + "/my repo" })[0].text).toBe(" ~/my repo")
  expect(segments({ cwd: home + "-other" })[0].text).toBe(" " + home + "-other")
})

test("omits missing data and puts Git last, including detached HEAD", () => {
  expect(segments({ used: null })).toEqual([])
  const cwd = mkdtempSync(join(tmpdir(), "status line "))
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["git", "-C", cwd, ...args])
    expect(result.exitCode).toBe(0)
    return result.stdout.toString().trim()
  }
  try {
    const path = segments({ cwd })
    expect(path).toHaveLength(1)
    git("init", "-b", "ud/sync")
    expect(segments({ cwd, model: "Opus", used: 34 })).toEqual([
      ...path,
      { style: "model", text: "󰚩 Opus" },
      { style: "cyan", text: "󰧑 34%" },
      { style: "branch", text: " ud/sync" },
    ])
    expect(segments({ cwd, git: false })).toEqual(path)
    git("-c", "user.name=test", "-c", "user.email=t@t", "commit",
      "--no-gpg-sign", "--allow-empty", "-m", "init")
    git("checkout", "--detach")
    expect(segments({ cwd }).at(-1)?.text).toBe(` ${git("rev-parse", "--short", "HEAD")}`)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test("only appends a known, positive window", () => {
  for (const windowSize of [0, null, NaN, Infinity, -1]) {
    expect(segments({ used: 86, windowSize })[0].text).toBe("󰧑 86%")
  }
  expect(segments({ used: 86, windowSize: 475000 })[0].text).toBe("󰧑 86% (475K)")
})
