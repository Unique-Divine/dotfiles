import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

test.skipIf(process.platform !== "linux")(
  "health reports Bubblewrap and sandbox drift",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "codex-sandbox-health-"))
    try {
      const path = join(root, "bin")
      await mkdir(path)
      await symlink("/usr/bin/timeout", join(path, "timeout"))
      const systemBwrap = join(root, "system-bwrap")
      const run = () =>
        Bun.spawnSync(
          [
            "/bin/bash",
            "-c",
            'source "$1"; check_codex_sandbox "$2"',
            "test",
            join(import.meta.dir, "sandbox-health.sh"),
            systemBwrap,
          ],
          { env: { PATH: path } },
        )

      const pathBwrap = join(path, "bwrap")
      await writeFile(pathBwrap, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
      let result = run()
      expect(result.exitCode).toBe(1)
      expect(result.stderr.toString()).toContain("install or repair Bubblewrap")

      await writeFile(systemBwrap, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
      result = run()
      expect(result.exitCode).toBe(1)
      expect(result.stderr.toString()).toContain("front of PATH")

      await rm(pathBwrap)
      await symlink(systemBwrap, pathBwrap)
      const probe = join(path, "codex")
      await writeFile(probe, "#!/bin/sh\nexit 1\n", { mode: 0o755 })
      result = run()
      expect(result.exitCode).toBe(1)
      expect(result.stderr.toString()).toContain("read-only probe failed")

      await writeFile(
        probe,
        '#!/bin/sh\ntest "$*" = "sandbox -c sandbox_mode=read-only -- /bin/true"\n',
      )
      expect(run().exitCode).toBe(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)
