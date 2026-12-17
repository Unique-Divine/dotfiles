import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

test("fresh Bash resolves a relocated Boku checkout and honors REPO", () => {
  const scratch = mkdtempSync(join(tmpdir(), "dotfiles-repo-root-"))
  const home = join(scratch, "home")
  const workspace = join(scratch, "relocated workspace")
  const checkout = join(workspace, "boku", "dotfiles")
  const alternate = join(scratch, "explicit root")
  const bashlib = fileURLToPath(new URL("../bash/bashlib.sh", import.meta.url))
  try {
    mkdirSync(home)
    mkdirSync(checkout, { recursive: true })
    for (const [path, explicit, expected] of [
      [checkout, "", workspace],
      [checkout, alternate, alternate],
      [scratch, "", home],
      ["/boku/dotfiles", "", "/"],
    ]) {
      const result = Bun.spawnSync(
        [
          "bash",
          "-lc",
          'source "$1"; dotfiles_repo_root "$2"',
          "fixture",
          bashlib,
          path,
        ],
        {
          cwd: checkout,
          env: {
            HOME: home,
            PATH: "/usr/bin:/bin",
            ...(explicit ? { REPO: explicit } : {}),
          },
        },
      )
      expect(result.exitCode, result.stderr.toString()).toBe(0)
      expect(result.stdout.toString()).toBe(expected + "\n")
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
