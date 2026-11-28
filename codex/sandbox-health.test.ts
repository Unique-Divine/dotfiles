import { expect, test } from "bun:test"
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const ubuntu =
  process.platform === "linux" &&
  (await Bun.file("/etc/os-release").text().catch(() => ""))
    .split("\n")
    .includes("ID=ubuntu")

test.skipIf(!ubuntu)("health distinguishes missing bwrap from a failed sandbox", async () => {
  const path = await mkdtemp(join(tmpdir(), "codex-sandbox-health-"))
  try {
    await symlink("/usr/bin/uname", join(path, "uname"))
    await symlink("/usr/bin/timeout", join(path, "timeout"))
    const run = () =>
      Bun.spawnSync(
        ["/bin/bash", join(import.meta.dir, "sandbox-health.sh")],
        { env: { PATH: path } },
      )

    let result = run()
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain("Bubblewrap is missing")

    await writeFile(join(path, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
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
    await rm(path, { recursive: true, force: true })
  }
})
