import { expect, test } from "bun:test"
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

test("register upgrades only an enabled local mise manifest", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "herdr register ")))
  try {
    const data = join(home, "data")
    const root = join(data, "herdr-tmux/plugin")
    const packageDir = join(home, "mise/installs/github-unique-divine-dotfiles")
    const install = join(packageDir, "0.3.1")
    const previous = join(packageDir, "0.3.0/herdr-tmux")
    // The resolved binary can be nested inside the selected install directory.
    const current = join(install, "bin/herdr-tmux")
    const herdr = join(home, "herdr")
    const mise = join(home, ".local/bin/mise")
    const receipt = join(home, "registered")
    const listing = join(home, "listing.json")
    for (const [file, script] of [
      [herdr, 'cat "$TEST_PLUGIN_LIST"'],
      [
        mise,
        'case "$1" in which) printf "%s\\n" "$TEST_CURRENT";; where) printf "%s\\n" "$TEST_INSTALL";; *) exit 2;; esac',
      ],
      [
        current,
        'test "$*" = "plugin register" && printf "%s\\n" "$XDG_DATA_HOME" > "$TEST_RECEIPT"',
      ],
    ]) {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    }
    const entry = (program: string, paneProgram = program) => ({
      plugin_root: root,
      source: { kind: "local" },
      enabled: true,
      actions: [{ command: [program] }],
      panes: [{ command: [paneProgram] }],
    })
    const unrelated = join(packageDir, "custom/herdr-tmux")
    const cases: [string, object[], boolean][] = [
      ["fresh install", [], true],
      ["pruned prior install", [entry(previous)], true],
      [
        "older prior install",
        [entry(join(packageDir, "0.2.0/herdr-tmux"))],
        true,
      ],
      ["current install", [entry(current)], true],
      ["custom binary", [entry(unrelated)], false],
      ["mixed entrypoints", [entry(previous, current)], false],
      [
        "different source",
        [{ ...entry(previous), source: { kind: "github" } }],
        false,
      ],
      [
        "different root",
        [{ ...entry(previous), plugin_root: join(home, "plugin") }],
        false,
      ],
      ["disabled", [{ ...entry(previous), enabled: false }], false],
    ]
    for (const [label, plugins, registers] of cases) {
      await writeFile(listing, JSON.stringify({ result: { plugins } }))
      await rm(receipt, { force: true })
      const result = Bun.spawnSync(["just", "herdr-tmux-register"], {
        env: {
          ...process.env,
          HOME: home,
          XDG_DATA_HOME: data,
          HERDR_BIN_PATH: herdr,
          TEST_PLUGIN_LIST: listing,
          TEST_CURRENT: current,
          TEST_INSTALL: install,
          TEST_RECEIPT: receipt,
        },
      })
      expect(result.exitCode, `${label}: ${result.stderr}`).toBe(0)
      expect(await readFile(receipt, "utf8").catch(() => ""), label).toBe(
        registers ? `${data}\n` : "",
      )
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
