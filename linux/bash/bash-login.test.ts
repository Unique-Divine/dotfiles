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
  "fresh Bash uses the mounted workspace for scratch",
  () => {
    const home = mkdtempSync(join(tmpdir(), "dotfiles-bash-temp-"))
    try {
      const userboxTmp = join(home, "userbox-tmp")
      const workstationTmp = join(home, "workstation-tmp")
      const override = join(home, "caller-tmp")
      const config = join(home, ".config", "dotfiles")
      mkdirSync(config, { recursive: true })
      const fragment = join(config, "bash-login.sh")
      const shellDir = join(home, "boku", "dotfiles", "linux", "bash")
      mkdirSync(shellDir, { recursive: true })
      const hook = readFileSync(join(import.meta.dir, "workspace-temp.sh"), "utf8")
      writeFileSync(fragment, readFileSync(join(import.meta.dir, "bash-login.sh")))
      writeFileSync(
        join(shellDir, "workspace-temp.sh"),
        hook.replaceAll("/w/tmp", '"$DOTFILES_TEST_USERBOX_TMP"')
          .replaceAll("/srv/workstation/tmp", '"$DOTFILES_TEST_WORKSTATION_TMP"'),
      )
      writeFileSync(join(home, ".profile"), '. "$1"\n')
      mkdirSync(userboxTmp)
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
            'printf "%s\\n" "${TMPDIR-unset}" "${CLAUDE_CODE_TMPDIR-unset}"',
          ],
          {
            env: {
              HOME: home,
              PATH: "/usr/bin:/bin",
              DOTFILES_TEST_USERBOX_TMP: userboxTmp,
              DOTFILES_TEST_WORKSTATION_TMP: workstationTmp,
              ...(explicit === undefined ? {} : { TMPDIR: explicit }),
            },
          },
        )
        expect(result.exitCode, result.stderr.toString()).toBe(0)
        return result.stdout.toString().trimEnd().split("\n")
      }

      expect(loginTmp()).toEqual([userboxTmp, userboxTmp])
      expect(loginTmp("/tmp")).toEqual([userboxTmp, userboxTmp])
      expect(loginTmp(override)).toEqual([override, userboxTmp])

      rmdirSync(userboxTmp)
      expect(loginTmp()).toEqual([workstationTmp, workstationTmp])
      expect(loginTmp(override)).toEqual([override, workstationTmp])

      rmdirSync(workstationTmp)
      expect(loginTmp()).toEqual(["unset", "unset"])
      expect(loginTmp(override)).toEqual([override, "unset"])

      writeFileSync(workstationTmp, "")
      expect(loginTmp()).toEqual(["unset", "unset"])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
)

test.skipIf(process.platform !== "linux")(
  "Bash login and interactive setup load the shared environment",
  () => {
    const home = mkdtempSync(join(tmpdir(), "dotfiles bash environment "))
    try {
      const shellDir = join(home, "boku", "dotfiles", "linux", "bash")
      const shim = join(home, ".local", "share", "mise", "shims")
      const localBin = join(home, ".local", "bin")
      mkdirSync(shellDir, { recursive: true })
      mkdirSync(shim, { recursive: true })
      mkdirSync(localBin, { recursive: true })
      for (const file of ["shell-env.sh", "interactive-env.sh", "path.sh"]) {
        writeFileSync(join(shellDir, file), readFileSync(join(import.meta.dir, file)))
      }
      for (const dir of [shim, localBin]) {
        writeFileSync(join(dir, "example-tool"), "#!/bin/sh\nexit 0\n", {
          mode: 0o755,
        })
      }
      for (const [source, destination] of [
        ["posix_profile.sh", ".profile"],
        ["bash_profile.sh", ".bash_profile"],
        ["bashrc.sh", ".bashrc"],
      ]) {
        writeFileSync(join(home, destination!), readFileSync(join(import.meta.dir, source!)))
      }
      const fragment = join(home, ".config", "dotfiles")
      mkdirSync(fragment, { recursive: true })
      writeFileSync(join(fragment, "bash-login.sh"),
        readFileSync(join(import.meta.dir, "bash-login.sh"), "utf8") +
          'export DOTFILES_TEST_LOADS="$((${DOTFILES_TEST_LOADS:-0} + 1))"\n',
      )
      const assertions = [
        '[[ "$DOTFILES" == "$HOME/boku/dotfiles" ]]',
        '[[ "$PASSWORD_STORE_DIR" == "$HOME/boku/secrets" ]]',
        '[[ "$XDG_CONFIG_HOME" == "$HOME/.config" ]]',
        '[[ "$XDG_STATE_HOME" == "$HOME/explicit-state" ]]',
        '[[ "$SSH_AUTH_SOCK" == "$HOME/runtime/ssh-agent.socket" ]]',
        '[[ -z "${GPG_TTY+x}" ]]',
        '[[ "$PASSWORD_STORE_GPG_OPTS" == "--pinentry-mode error" ]]',
        '[[ "$CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN" == 1 ]]',
        '[[ "$PATH" == "$HOME/.local/share/mise/shims:$HOME/.local/bin:"* ]]',
        '[[ "${PATH#*:}" != *":$HOME/.local/share/mise/shims:"* ]]',
        '[[ "$(command -v example-tool)" == "$HOME/.local/share/mise/shims/example-tool" ]]',
        '[[ -z "${BASH_ENV+x}" && "$DOTFILES_TEST_LOADS" == 1 ]]',
        'if [[ $- == *i* ]]; then [[ "$FZF_DEFAULT_COMMAND" == "rg --files "* ]]; else [[ -z "${FZF_DEFAULT_COMMAND+x}" ]]; fi',
        "if [[ $- == *i* ]]; then [[ $(alias gst) == \"alias gst='git status'\" ]]; else ! alias gst >/dev/null 2>&1; fi",
      ].map((assertion, index) => assertion + ` || exit ${index + 10}`).join("\n")
      const env = {
        HOME: home,
        PATH: "/usr/bin:/bin",
        GPG_TTY: "/dev/stale",
        XDG_RUNTIME_DIR: join(home, "runtime"),
        XDG_STATE_HOME: join(home, "explicit-state"),
      }
      for (const mode of ["-lc", "-ic", "-ilc"]) {
        const result = Bun.spawnSync(["bash", mode, assertions], { env })
        expect(result.exitCode, mode + ": " + result.stderr.toString()).toBe(0)
      }
      const child = Bun.spawnSync(
        ["bash", "-lc", 'exec bash -c "$1"', "bash", assertions],
        { env },
      )
      expect(child.exitCode, child.stderr.toString()).toBe(0)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
)
