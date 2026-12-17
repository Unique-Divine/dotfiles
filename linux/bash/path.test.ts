import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const helper = join(import.meta.dir, "path.sh")
const linuxTest = test.skipIf(process.platform !== "linux")

linuxTest("Bash PATH builder exports unique entries in first occurrence order", () => {
  const bash = Bun.which("bash")!
  const entries = [
    "/pin/shims",
    "/usr/bin",
    "/tools with spaces",
    "",
    "/pin/shims",
    "/literal[*]",
    "/tools with spaces",
    "/literal*",
    "",
    "/last",
  ]
  const result = Bun.spawnSync(
    [
      bash,
      "--noprofile",
      "--norc",
      "-c",
      '. "$1"; shift; _dotfiles_set_path "$@"; exec "$0" -c \'printf "%s" "$PATH"\'',
      bash,
      helper,
      ...entries,
    ],
    { env: { PATH: "/usr/bin:/bin" } },
  )
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString()).toBe(
    "/pin/shims:/usr/bin:/tools with spaces::/literal[*]:/literal*:/last",
  )
})

linuxTest("path_prepend and path_append publish groups in argument order", () => {
  const bash = Bun.which("bash")!
  const result = Bun.spawnSync(
    [bash, "--noprofile", "--norc", "-ec", [
      '. "$1"',
      'PATH="/base:/tools with spaces:/base:"',
      'path_prepend "/pin" "/tools with spaces" "/pin"',
      'printf "%s\\n" "$PATH"',
      'path_append "/last" "/base" "/other" "/last"',
      'printf "%s\\n" "$PATH"',
      'path_prepend "/other"',
      'path_prepend "/last"',
      'exec "$0" -c \'printf "%s\\n" "$PATH"\'',
    ].join("\n"), bash, helper],
    { env: { PATH: "/usr/bin:/bin" } },
  )
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString().split("\n")).toEqual([
    "/pin:/tools with spaces:/base:",
    "/pin:/tools with spaces:/base::/last:/other",
    "/last:/other:/pin:/tools with spaces:/base:",
    "",
  ])
})

linuxTest("PATH helpers handle empty input and reject combined entries", () => {
  const bash = Bun.which("bash")!
  const result = Bun.spawnSync(
    [bash, "--noprofile", "--norc", "-ec", [
      '. "$1"',
      'unset PATH',
      'path_prepend',
      'path_append',
      '[[ ! -v PATH ]]',
      'path_append /first',
      '[[ "$PATH" == /first ]]',
      'if path_prepend /valid /one:/two; then exit 1; else [[ $? == 2 ]]; fi',
      '[[ "$PATH" == /first ]]',
      'PATH=""',
      'path_append /last',
      '[[ "$PATH" == :/last ]]',
    ].join("\n"), bash, helper],
    { env: { PATH: "/usr/bin:/bin" } },
  )
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stderr.toString()).toContain("path_prepend: expected one directory per argument")
})

linuxTest("Bash startup PATH keeps pinned tools and adds shell-specific fallbacks", () => {
  const home = mkdtempSync(join(tmpdir(), "bash path policy "))
  try {
    const bash = Bun.which("bash")!
    const dotfiles = join(home, "dotfiles")
    const shims = join(home, ".local/share/mise/shims")
    const localBin = join(home, ".local/bin")
    const inherited = join(home, "inherited bin")
    const bunBin = join(home, "configured Bun bin")
    const explicitBun = join(home, "explicit Bun bin")
    const state = join(home, "state")
    const mason = join(home, "custom Mason")
    const brew = join(home, "linuxbrew")
    const goroot = join(home, "explicit Go")
    const gopath = join(home, "project Go")
    const proc = join(home, "kernel")
    for (const dir of [
      shims, localBin, inherited, bunBin, explicitBun, join(state, "dotfiles"),
      join(mason, "bin"), join(brew, "bin"), join(goroot, "bin"),
      join(gopath, "bin"), join(dotfiles, "bin"),
    ]) {
      mkdirSync(dir, { recursive: true })
    }
    for (const path of [
      join(shims, "example-tool"), join(inherited, "example-tool"),
      join(mason, "bin/example-tool"), join(mason, "bin/example-lsp"),
      join(goroot, "bin/go"), join(brew, "bin/go"), join(dotfiles, "bin/example-repo"),
      join(gopath, "bin/example-gopath"),
    ]) {
      writeFileSync(path, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    }
    writeFileSync(join(state, "dotfiles/bun-global-bin"), bunBin + "\0")
    writeFileSync(proc, "Linux version 6.6.87.2-microsoft-standard-WSL2\n")

    const probe = (mode: "-c" | "-ic", overrides: Record<string, string> = {}) => {
      const result = Bun.spawnSync(
        [bash, "--noprofile", "--norc", mode, [
          '. "$1"; _dotfiles_setup_bash_path',
          'first="$PATH"; _dotfiles_setup_bash_path; [[ "$PATH" == "$first" ]] || exit 9',
          'printf "%s\\n" "$PATH"',
          "command -v example-tool go example-lsp",
          'if [[ $- == *i* ]]; then command -v example-repo example-gopath; fi',
        ].join("\n"), bash, helper],
        {
          env: {
            HOME: home, PATH: `${inherited}:${shims}:${inherited}`, DOTFILES: dotfiles,
            XDG_STATE_HOME: state, MASON_ROOT: mason, GOROOT: goroot,
            GOPATH: `${gopath}:${home}/second GOPATH`, HOMEBREW_PREFIX: brew,
            PROC_VERSION: proc, USER: "fixture",
            ...overrides,
          },
        },
      )
      expect(result.exitCode, result.stderr.toString()).toBe(0)
      const [path, ...commands] = result.stdout.toString().trimEnd().split("\n")
      return { path: path!.split(":"), commands }
    }

    const login = probe("-c")
    expect(login.path.slice(0, 4)).toEqual([shims, localBin, inherited, bunBin])
    expect(login.path.slice(-2)).toEqual([join(goroot, "bin"), join(mason, "bin")])
    expect(login.path).toContain("/mnt/c/Program Files/dotnet")
    expect(login.path).toContain("/mnt/c/Users/fixture/AppData/Local/Microsoft/WindowsApps")
    expect(login.path).not.toContain(join(dotfiles, "bin"))
    expect(login.commands).toEqual([
      join(shims, "example-tool"), join(goroot, "bin/go"), join(mason, "bin/example-lsp"),
    ])

    const interactive = probe("-ic", { BUN_INSTALL_BIN: explicitBun })
    expect(interactive.path).toContain(explicitBun)
    expect(interactive.path).not.toContain(bunBin)
    expect(interactive.path.indexOf(join(dotfiles, "bin"))).toBeLessThan(
      interactive.path.indexOf(inherited),
    )
    expect(interactive.commands).toEqual([
      ...login.commands, join(dotfiles, "bin/example-repo"), join(gopath, "bin/example-gopath"),
    ])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
