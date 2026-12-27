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
    const root = join(data, "herdr-jiyuu/plugin")
    const packageDir = join(home, "mise/installs/herdr-jiyuu")
    const dotfilesDir = join(
      home,
      "mise/installs/github-unique-divine-dotfiles",
    )
    const install = join(packageDir, "0.3.1")
    const previous = join(packageDir, "0.3.0/herdr-jiyuu")
    // The resolved binary can be nested inside the selected install directory.
    const current = join(install, "bin/herdr-jiyuu")
    const herdr = join(home, "herdr")
    const mise = join(home, ".local/bin/mise")
    const receipt = join(home, "registered")
    const listing = join(home, "listing.json")
    const oldListing = join(home, "old.json")
    const unlinked = join(home, "unlinked")
    for (const [file, script] of [
      [
        herdr,
        'case "$*" in *unlink*|*reload*) echo "$*" >> "$TEST_UNLINKED";; *herdr-tmux*) cat "$TEST_OLD_LIST";; *) cat "$TEST_PLUGIN_LIST";; esac',
      ],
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
    const unrelated = join(packageDir, "custom/herdr-jiyuu")
    const old = (program: string, paneProgram = program) => ({
      ...entry(program, paneProgram),
      plugin_root: join(data, "herdr-tmux/plugin"),
    })
    const oldBinary = join(dotfilesDir, "0.3.1/herdr-tmux")
    const ours = old(oldBinary)
    const cargo = join(home, ".cargo/bin/herdr-tmux")
    const cases: [string, object[], boolean, object?][] = [
      ["fresh install", [], true],
      ["replaces our herdr-tmux", [], true, ours],
      [
        "keeps herdr-tmux from another root",
        [],
        true,
        { ...ours, plugin_root: join(home, "plugin") },
      ],
      ["keeps a Cargo herdr-tmux", [], true, old(cargo)],
      ["keeps a mixed herdr-tmux", [], true, old(oldBinary, cargo)],
      ["keeps a disabled herdr-tmux", [], true, { ...ours, enabled: false }],
      ["keeps herdr-tmux without a new plugin", [entry(unrelated)], false, ours],
      ["pruned prior install", [entry(previous)], true],
      [
        "older prior install",
        [entry(join(packageDir, "0.2.0/herdr-jiyuu"))],
        true,
      ],
      [
        "install from dotfiles",
        [entry(join(dotfilesDir, "0.4.1/herdr-jiyuu"))],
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
    for (const [label, plugins, registers, oldPlugin] of cases) {
      await writeFile(listing, JSON.stringify({ result: { plugins } }))
      await writeFile(
        oldListing,
        JSON.stringify({ result: { plugins: oldPlugin ? [oldPlugin] : [] } }),
      )
      await rm(receipt, { force: true })
      await rm(unlinked, { force: true })
      const result = Bun.spawnSync(["just", "herdr-jiyuu-register"], {
        env: {
          ...process.env,
          HOME: home,
          XDG_DATA_HOME: data,
          HERDR_BIN_PATH: herdr,
          TEST_PLUGIN_LIST: listing,
          TEST_OLD_LIST: oldListing,
          TEST_UNLINKED: unlinked,
          TEST_CURRENT: current,
          TEST_INSTALL: install,
          TEST_RECEIPT: receipt,
        },
      })
      expect(result.exitCode, `${label}: ${result.stderr}`).toBe(0)
      expect(await readFile(receipt, "utf8").catch(() => ""), label).toBe(
        registers ? `${data}\n` : "",
      )
      expect(await readFile(unlinked, "utf8").catch(() => ""), label).toBe(
        registers && oldPlugin === ours
          ? "server reload-config\nplugin unlink unique-divine.herdr-tmux\n"
          : "",
      )
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
