import { expect, test } from "bun:test"
import {
  linkSync,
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

function withBunHome(
  check: (home: string, custom: string, link: string) => void,
) {
  const home = mkdtempSync(join(tmpdir(), "bun-bootstrap-"))
  try {
    const custom = join(home, "custom Bun")
    writeBun(join(home, ".bun"), "default")
    writeBun(custom, "custom A")
    const link = join(home, ".local/bin/bun")
    mkdirSync(dirname(link), { recursive: true })
    check(home, custom, link)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function writeBun(root: string, version: string) {
  const bin = join(root, "bin/bun")
  mkdirSync(dirname(bin), { recursive: true })
  writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' '${version}'\n`, {
    mode: 0o755,
  })
}

function versionAt(link: string): string {
  return Bun.spawnSync([link]).stdout.toString()
}

function bootstrap(home: string, root: string) {
  const result = Bun.spawnSync(["just", "bun-bootstrap"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { HOME: home, BUN_INSTALL: root, PATH: process.env.PATH },
  })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
}

test("bootstrap switches from default Bun through two custom roots", () => {
  withBunHome((home, custom, link) => {
    const defaultRoot = join(home, ".bun")
    const another = join(home, "second custom Bun")
    const managed = join(home, ".local/lib/dotfiles/bun")
    writeBun(another, "custom B")
    bootstrap(home, defaultRoot)
    expect(versionAt(link)).toBe("default\n")
    bootstrap(home, join(home, "missing"))
    bootstrap(home, join(home, ".local"))
    expect(versionAt(link)).toBe("default\n")
    bootstrap(home, custom)
    expect(versionAt(link)).toBe("custom A\n")
    bootstrap(home, another)
    expect(versionAt(link)).toBe("custom B\n")
    expect(readlinkSync(link)).toBe(managed)
    expect(readlinkSync(managed)).toBe(join(another, "bin/bun"))
  })
})

test("bootstrap adopts the previous direct default link", () => {
  withBunHome((home, custom, link) => {
    symlinkSync(join(home, ".bun/bin/bun"), link)
    bootstrap(home, custom)
    expect(versionAt(link)).toBe("custom A\n")
  })
})

test("bootstrap follows the selected root after a shared Bun executable is replaced", () => {
  withBunHome((home, custom, link) => {
    const another = join(home, "second custom Bun")
    const bunB = join(another, "bin/bun")
    mkdirSync(dirname(bunB), { recursive: true })
    linkSync(join(custom, "bin/bun"), bunB)

    bootstrap(home, custom)
    bootstrap(home, another)
    rmSync(bunB)
    writeBun(another, "updated custom B")

    expect(versionAt(link)).toBe("updated custom B\n")
    expect(versionAt(join(custom, "bin/bun"))).toBe("custom A\n")
  })
})

test("bootstrap keeps working when a selected alias uses a managed link", () => {
  withBunHome((home, custom, link) => {
    const alias = join(home, "Bun alias")
    const aliasBin = join(alias, "bin")
    const managed = join(home, ".local/lib/dotfiles/bun")
    const aliasBun = join(aliasBin, "bun")
    mkdirSync(aliasBin, { recursive: true })
    bootstrap(home, custom)

    symlinkSync(".local/bin", join(home, "public bin"))
    const viaPublic = "via public\n"
    symlinkSync("../../public bin/bun", join(aliasBin, viaPublic))
    symlinkSync(viaPublic, aliasBun)
    bootstrap(home, alias)
    expect(versionAt(link)).toBe("custom A\n")
    expect(readlinkSync(managed)).toBe(join(custom, "bin/bun"))

    rmSync(link)
    rmSync(aliasBun)
    symlinkSync(managed, aliasBun)
    bootstrap(home, alias)
    expect(versionAt(link)).toBe("custom A\n")
    expect(readlinkSync(managed)).toBe(join(custom, "bin/bun"))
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
