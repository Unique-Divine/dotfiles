import { expect, test } from "bun:test"
import picomatch from "picomatch"

import { changedFiles, planTests } from "./ci-bun.ts"

function runs(paths: string[], testFile: string) {
  return !planTests(paths).ignore.some((glob) =>
    picomatch.isMatch(testFile, glob, { dot: true }),
  )
}

test("client changes include consumers and leave unrelated slow suites out", () => {
  for (const client of ["aicli", "gemini", "codex", "claude", "cursor", "mcp"]) {
    const paths = [client === "aicli" ? "aicli/statusline.ts" : `${client}/config.ts`]
    for (const file of [
      "aicli/statusline.test.ts", "claude/statusline.test.ts", "codex/statusline.test.ts",
      "gemini/statusline.test.ts", "gemini/config.test.ts",
      "codex/config.test.ts", "claude/mcp.test.ts", "cursor/mcp.test.ts",
      "mcp/sync.test.ts", "herdr-cfg/integrations.test.ts",
      "windows/codex-sync.test.ts", "configDiff.test.ts", "new/unknown.test.ts",
    ]) expect(runs(paths, file)).toBe(true)
    for (const file of [
      "runlog/redact-parity.test.ts", "linux/zsh/sync-jiyuu.test.ts",
      "bin/git_mf.test.ts", "mori/reindex.test.ts", "email/gmailctl.test.ts",
    ]) expect(runs(paths, file)).toBe(false)
  }
})

test("Git and logging inputs cover the Jiyuu integration", () => {
  for (const path of ["bin/git_mf", "bin/git-test-repo.ts", "runlog/redact-patterns.json"]) {
    expect(runs([path], "linux/zsh/sync-jiyuu.test.ts")).toBe(true)
    expect(runs([path], "bin/git_mf.runlog.test.ts")).toBe(true)
    expect(runs([path], "runlog/runlog-sh.test.ts")).toBe(true)
    expect(runs([path], "email/mail-state-sync.test.ts")).toBe(false)
  }
})

test("mixed changes and renames select the union", () => {
  const paths = ["mori/old.ts", "email/new.ts", "linux/bash/bashrc.sh"]
  for (const file of ["mori/repos.test.ts", "email/gmailctl.test.ts", "linux/zsh/aliases.test.ts"]) {
    expect(runs(paths, file)).toBe(true)
  }
  expect(runs(paths, "bin/git_mf.test.ts")).toBe(false)
})

test("every changed suite includes itself", () => {
  for (const file of new Bun.Glob("**/*.test.ts").scanSync({ onlyFiles: true })) {
    if (file.startsWith("node_modules/")) continue
    expect(runs([file], file), file).toBe(true)
  }
})

test("shared, unknown and incomplete input runs the full suite", () => {
  for (const file of ["justfile", "bun.lock", "package.json", ".github/filters.yml",
    "ci-bun.ts", "email/tsconfig.json", "scripts/unmapped.sh"]) {
    expect(planTests(["email/example.ts", file]).ignore).toEqual([])
  }
  for (const raw of [undefined, "", "[]", "bad", "{}", '["email/a.ts", false]']) {
    expect(planTests(changedFiles(raw)).ignore).toEqual([])
  }
  expect(changedFiles('["codex/config.ts"]')).toEqual(["codex/config.ts"])
})
