import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("node prefers installed Bun over the package lifecycle PATH", async () => {
  const home = await mkdtemp(join(tmpdir(), "node-shim-"))
  try {
    const installBun = async (dir: string, label: string) => {
      await mkdir(dir, { recursive: true })
      const path = join(dir, "bun")
      await writeFile(path, `#!/bin/sh\nprintf '%s\\n' ${label} "$@"\n`, {
        mode: 0o755,
      })
      return path
    }
    const lifecycleBin = join(home, "node_modules", ".bin")
    const localBun = await installBun(join(home, ".local", "bin"), "local")
    await installBun(lifecycleBin, "path")
    const run = (overrides: Record<string, string> = {}) => {
      const proc = Bun.spawnSync([join(import.meta.dir, "node"), "arg space"], {
        env: {
          HOME: home,
          PATH: `${lifecycleBin}:/usr/bin:/bin`,
          ...overrides,
        },
      })
      expect(proc.exitCode, proc.stderr.toString()).toBe(0)
      return proc.stdout.toString().trim().split("\n")
    }

    expect(run()).toEqual(["local", "arg space"])
    const defaultBun = await installBun(join(home, ".bun", "bin"), "default")
    expect(run()).toEqual(["default", "arg space"])
    const override = join(home, "custom install")
    await installBun(join(override, "bin"), "override")
    expect(run({ BUN_INSTALL: override })).toEqual(["override", "arg space"])
    await unlink(defaultBun)
    await unlink(localBun)
    expect(run()).toEqual(["path", "arg space"])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
