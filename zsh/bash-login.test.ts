import { expect, test } from "bun:test"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

test.skipIf(process.platform !== "linux")(
  "fresh Bash chooses the workstation temp directory when available",
  () => {
    const home = mkdtempSync(join(tmpdir(), "dotfiles-bash-temp-"))
    try {
      const workstationTmp = join(home, "workstation-tmp")
      const override = join(home, "caller-tmp")
      const fragment = join(home, "bash-login.sh")
      // Keep the fixture path out of the shell source.
      const hook = readFileSync(join(import.meta.dir, "bash-login.sh"), "utf8")
      writeFileSync(
        fragment,
        hook.replaceAll(
          "/srv/workstation/tmp",
          '"$DOTFILES_TEST_WORKSTATION_TMP"',
        ),
      )
      writeFileSync(join(home, ".profile"), '. "$1"\n')
      mkdirSync(workstationTmp)
      mkdirSync(override)

      const loginTmp = (explicit?: string) => {
        const result = Bun.spawnSync(
          [
            "bash",
            "--login",
            "-c",
            'exec bash -c "$2"',
            "bash",
            fragment,
            'printf "%s\\n" "${TMPDIR-unset}"',
          ],
          {
            env: {
              HOME: home,
              PATH: "/usr/bin:/bin",
              DOTFILES_TEST_WORKSTATION_TMP: workstationTmp,
              ...(explicit === undefined ? {} : { TMPDIR: explicit }),
            },
          },
        )
        expect(result.exitCode, result.stderr.toString()).toBe(0)
        return result.stdout.toString().trimEnd()
      }

      expect(loginTmp()).toBe(workstationTmp)
      expect(loginTmp(override)).toBe(override)

      rmdirSync(workstationTmp)
      expect(loginTmp()).toBe("unset")
      expect(loginTmp(override)).toBe(override)

      writeFileSync(workstationTmp, "")
      expect(loginTmp()).toBe("unset")
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
)
