import { expect, test } from "bun:test"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

function withBunHome(check: (home: string, custom: string, link: string) => void) {
  const home = mkdtempSync(join(tmpdir(), "bun-bootstrap-"))
  try {
    const custom = join(home, "custom Bun")
    for (const [root, version] of [[join(home, ".bun"), "default"], [custom, "custom"]]) {
      const bin = join(root, "bin/bun")
      mkdirSync(dirname(bin), { recursive: true })
      writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' '${version}'\n`, { mode: 0o755 })
    }
    const link = join(home, ".local/bin/bun")
    mkdirSync(dirname(link), { recursive: true })
    check(home, custom, link)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function bootstrap(home: string, root: string) {
  const result = Bun.spawnSync(["just", "bun-bootstrap"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { HOME: home, BUN_INSTALL: root, PATH: process.env.PATH },
  })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
}

test("bootstrap switches the default link to a valid custom Bun", () => {
  withBunHome((home, custom, link) => {
    const defaultRoot = join(home, ".bun")
    bootstrap(home, defaultRoot)
    bootstrap(home, join(home, "missing"))
    expect(readlinkSync(link)).toBe(join(defaultRoot, "bin/bun"))
    bootstrap(home, join(home, ".local"))
    expect(readlinkSync(link)).toBe(join(defaultRoot, "bin/bun"))
    bootstrap(home, custom)
    expect(readlinkSync(link)).toBe(join(custom, "bin/bun"))
    expect(Bun.spawnSync([link]).stdout.toString()).toBe("custom\n")
  })
})

test("bootstrap preserves an unrelated executable or symlink", () => {
  withBunHome((home, custom, link) => {
    const original = "#!/bin/sh\nexit 0\n"
    writeFileSync(link, original, { mode: 0o755 })
    bootstrap(home, custom)
    expect(readFileSync(link, "utf8")).toBe(original)
  })
  withBunHome((home, custom, link) => {
    const original = join(home, "unrelated/bun")
    symlinkSync(original, link)
    bootstrap(home, custom)
    expect(readlinkSync(link)).toBe(original)
  })
})
