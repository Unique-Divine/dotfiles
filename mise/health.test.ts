import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { shadowProblems, toolProblems, type MiseLs } from "./health"

describe("toolProblems", () => {
  test("accepts installed tools at their pinned versions", () => {
    const ls: MiseLs = {
      gh: [
        { version: "2.103.3", requested_version: "2.103.3", installed: true },
      ],
      ripgrep: [
        { version: "15.2.0", requested_version: "15.2.0", installed: true },
      ],
    }
    expect(toolProblems(ls)).toEqual([])
  })

  test("reports missing tools, version drift, and empty entries", () => {
    const ls: MiseLs = {
      gh: [
        { version: "2.103.3", requested_version: "2.103.3", installed: false },
      ],
      just: [
        { version: "1.50.0", requested_version: "1.59.0", installed: true },
      ],
      jq: [],
      zig: [
        { version: "0.16.0", requested_version: "0.16.0", installed: false },
      ],
    }
    expect(toolProblems(ls)).toEqual([
      "gh@2.103.3: not installed",
      "just: installed 1.50.0, pinned 1.59.0",
      "jq: no version configured",
      "zig@0.16.0: not installed",
    ])
  })
})

describe("shadowProblems", () => {
  const shimDir = "/home/u/.local/share/mise/shims"
  const installsDir = "/home/u/.local/share/mise/installs"
  const commands = new Map([
    ["rg", [`${installsDir}/ripgrep/15.2.0/bin/rg`]],
    ["just", [`${installsDir}/just/1.59.0/just`]],
    ["gh", [`${installsDir}/gh/2.103.3/bin/gh`]],
  ])

  test("accepts commands that resolve to their shims", () => {
    const resolve = (command: string) => `${shimDir}/${command}`
    expect(shadowProblems(shimDir, commands, resolve)).toEqual([])
  })

  test("reports commands shadowed by another copy or missing from PATH", () => {
    const paths: Record<string, string | null> = {
      gh: `${shimDir}/gh`,
      just: "/home/u/.cargo/bin/just",
      rg: null,
    }
    const resolve = (command: string) => paths[command] ?? null
    expect(shadowProblems(shimDir, commands, resolve)).toEqual([
      `just: resolves to /home/u/.cargo/bin/just. Expected the mise shim ${shimDir}/just ` +
        `or an active executable: ${installsDir}/just/1.59.0/just`,
      `rg: resolves to nothing. Expected the mise shim ${shimDir}/rg ` +
        `or an active executable: ${installsDir}/ripgrep/15.2.0/bin/rg`,
    ])
  })

  test("accepts install paths a mise-started process sees", () => {
    const resolve = (command: string) => commands.get(command)?.[0] ?? null
    expect(shadowProblems(shimDir, commands, resolve)).toEqual([])
  })

  test("rejects Zig 0.15.2 shadowing the active Zig 0.16.0", () => {
    const active = `${installsDir}/zig/0.16.0/bin/zig`
    const shadow = `${installsDir}/zig/0.15.2/bin/zig`
    const commands = new Map([["zig", [active]]])
    expect(shadowProblems(shimDir, commands, () => shadow)).toEqual([
      `zig: resolves to ${shadow}. Expected the mise shim ${shimDir}/zig ` +
        `or an active executable: ${active}`,
    ])
    expect(shadowProblems(shimDir, commands, () => active)).toEqual([])
  })

  test("accepts the binary behind mise's active Zig symlink", async () => {
    const root = await mkdtemp(join(tmpdir(), "mise-zig-health-"))
    try {
      const bin = join(root, "bin")
      const executable = join(root, "zig")
      const linkedExecutable = join(bin, "zig")
      await mkdir(bin)
      await writeFile(executable, "#!/bin/sh\n", { mode: 0o755 })
      await symlink("../zig", linkedExecutable)
      const commands = new Map([["zig", [linkedExecutable]]])
      const resolve = (name: string) => Bun.which(name, { PATH: root })
      expect(resolve("zig")).toBe(executable)
      expect(shadowProblems(shimDir, commands, resolve)).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
