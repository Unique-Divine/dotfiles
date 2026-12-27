import { afterEach, describe, expect, test } from "bun:test"
import {
  chmod,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import {
  findMissingExecutables,
  formatProblems,
  herdrPlatform,
  parsePluginList,
  repairHint,
  resolveProgram,
  type HerdrPlugin,
} from "./plugins"

const roots: string[] = []
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  )
})

async function pluginRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "herdr plugin ' "))
  roots.push(root)
  return root
}

async function executable(path: string, mode = 0o755): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true })
  await writeFile(path, "#!/bin/sh\n")
  await chmod(path, mode)
}

function plugin(
  root: string,
  overrides: Partial<HerdrPlugin> = {},
): HerdrPlugin {
  return {
    plugin_id: "unique-divine.herdr-jiyuu",
    enabled: true,
    plugin_root: root,
    source: { kind: "local" },
    build: [
      { command: ["cargo", "build", "--release", "--target-dir", "target"] },
    ],
    actions: [
      {
        id: "even-vertical",
        command: ["./target/release/herdr-jiyuu", "layout", "even-vertical"],
      },
      {
        id: "focus-pane",
        command: ["./target/release/herdr-jiyuu", "plugin", "open", "pane"],
      },
    ],
    panes: [
      {
        id: "pane-picker",
        command: ["./target/release/herdr-jiyuu", "focus-pane"],
      },
    ],
    ...overrides,
  }
}

describe("parsePluginList", () => {
  test("reads plugins from the CLI envelope", () => {
    const text = JSON.stringify({
      id: "cli:plugin",
      result: {
        type: "plugin_list",
        plugins: [plugin("/p")],
      },
    })
    expect(parsePluginList(text).map((p) => p.plugin_id)).toEqual([
      "unique-divine.herdr-jiyuu",
    ])
  })

  test("rejects output without a plugins array", () => {
    expect(() => parsePluginList(JSON.stringify({ result: {} }))).toThrow(
      "no plugins array",
    )
  })
})

describe("resolveProgram", () => {
  test("joins relative paths with separators to the plugin root", () => {
    expect(resolveProgram("./bin/tool", "/root", {})).toBe(
      join("/root", "bin/tool"),
    )
    expect(resolveProgram("bin/tool", "/root", {})).toBe(
      join("/root", "bin/tool"),
    )
  })

  test("keeps absolute paths and looks bare names up on PATH", async () => {
    const root = await pluginRoot()
    await executable(join(root, "bin", "tool"))
    expect(resolveProgram("/usr/bin/x", root, {})).toBe("/usr/bin/x")
    expect(
      resolveProgram("tool", "/elsewhere", { PATH: join(root, "bin") }),
    ).toBe(join(root, "bin", "tool"))
    expect(resolveProgram("tool", root, { PATH: "" })).toBeUndefined()
  })
})

describe("findMissingExecutables", () => {
  test("reports every action and pane when the build output is gone", async () => {
    const root = await pluginRoot()
    const missing = await findMissingExecutables([plugin(root)], {})
    expect(missing.map((item) => `${item.kind}:${item.entryId}`)).toEqual([
      "action:even-vertical",
      "action:focus-pane",
      "pane:pane-picker",
    ])
    expect(missing[0]!.executable).toBe(join(root, "target/release/herdr-jiyuu"))
  })

  test("passes once the built executable exists", async () => {
    const root = await pluginRoot()
    await executable(join(root, "target", "release", "herdr-jiyuu"))
    expect(await findMissingExecutables([plugin(root)], {})).toEqual([])
  })

  test("reports a file without execute permission", async () => {
    const root = await pluginRoot()
    await executable(join(root, "target", "release", "herdr-jiyuu"), 0o644)
    expect(await findMissingExecutables([plugin(root)], {})).toHaveLength(3)
  })

  test("reports a directory at the executable path", async () => {
    const root = await pluginRoot()
    await mkdir(join(root, "target", "release", "herdr-jiyuu"), {
      recursive: true,
    })
    expect(await findMissingExecutables([plugin(root)], {})).toHaveLength(3)
  })

  test("skips disabled plugins", async () => {
    const root = await pluginRoot()
    expect(
      await findMissingExecutables([plugin(root, { enabled: false })], {}),
    ).toEqual([])
  })

  test("reports a startup hook whose executable is gone", async () => {
    const root = await pluginRoot()
    const missing = await findMissingExecutables(
      [
        plugin(root, {
          startup: [{ command: ["./bin/boot", "--quiet"] }],
          actions: [],
          panes: [],
        }),
      ],
      {},
    )
    expect(missing.map((item) => `${item.kind}:${item.entryId}`)).toEqual([
      "startup:#1",
    ])
    expect(missing[0]!.executable).toBe(join(root, "bin/boot"))
  })

  test("reports an event hook whose executable is gone", async () => {
    const root = await pluginRoot()
    await executable(join(root, "bin", "present"))
    const missing = await findMissingExecutables(
      [
        plugin(root, {
          events: [
            { on: "pane.created", command: ["./bin/present"] },
            { on: "pane.closed", command: ["./bin/absent"] },
          ],
          actions: [],
          panes: [],
        }),
      ],
      {},
    )
    expect(missing.map((item) => `${item.kind}:${item.entryId}`)).toEqual([
      "event:pane.closed",
    ])
  })

  test("skips commands that do not run on the host platform", async () => {
    const root = await pluginRoot()
    const onlyMacos = plugin(root, {
      startup: [{ command: ["./bin/boot"], platforms: ["macos"] }],
      events: [{ on: "pane.created", command: ["./bin/hook"] }],
      actions: [{ id: "mac-only", command: ["./bin/a"], platforms: ["macos"] }],
      panes: [
        {
          id: "everywhere",
          command: ["./bin/p"],
          platforms: ["linux", "macos"],
        },
      ],
      platforms: ["macos"],
    })
    const linux = await findMissingExecutables([onlyMacos], {}, "linux")
    expect(linux.map((item) => `${item.kind}:${item.entryId}`)).toEqual([
      "pane:everywhere",
    ])
    const macos = await findMissingExecutables([onlyMacos], {}, "macos")
    expect(macos).toHaveLength(4)
  })

  test("reports bare commands that PATH cannot resolve", async () => {
    const root = await pluginRoot()
    const missing = await findMissingExecutables(
      [
        plugin(root, {
          actions: [{ id: "run", command: ["no-such-tool"] }],
          panes: [],
        }),
      ],
      { PATH: "" },
    )
    expect(missing.map((item) => item.executable)).toEqual(["no-such-tool"])
  })
})

describe("repairHint and formatProblems", () => {
  test("reinstall a missing binary from the pinned herdr-jiyuu release", () => {
    const root = "/data/herdr-jiyuu/plugin"
    const executable =
      "/data/mise/installs/herdr-jiyuu/" + "0.2.0/herdr-jiyuu"
    const generated = plugin(root, {
      build: [],
      actions: [{ id: "focus-agent", command: [executable] }],
      panes: [{ id: "agent-picker", command: [executable] }],
    })
    expect(repairHint(generated, "linux", { XDG_DATA_HOME: "/data" })).toBe(
      "just mise-install && just herdr-jiyuu-register",
    )
    const fromDotfiles =
      "/data/mise/installs/github-unique-divine-dotfiles/0.4.1/herdr-jiyuu"
    expect(
      repairHint(
        plugin(root, {
          build: [],
          actions: [{ id: "focus-agent", command: [fromDotfiles] }],
          panes: [],
        }),
        "linux",
        { XDG_DATA_HOME: "/data" },
      ),
    ).toBe("just mise-install && just herdr-jiyuu-register")
    expect(repairHint(generated, "linux", { XDG_DATA_HOME: "/other" })).toBe(
      `rebuild the plugin in ${root}`,
    )

    const manual = plugin(root, {
      build: [],
      actions: [
        { id: "focus-agent", command: ["/home/u/.cargo/bin/herdr-jiyuu"] },
      ],
      panes: [],
    })
    expect(repairHint(manual, "linux", { XDG_DATA_HOME: "/data" })).toBe(
      "restore the herdr-jiyuu binary used by this registration",
    )
  })

  test("recognizes a mise registration through symlinked data and installs", async () => {
    const root = await realpath(await pluginRoot())
    const dataDir = join(root, "data")
    const dataAlias = join(root, "data-alias")
    const backend = join(root, "backend")
    const backendAlias = join(
      dataDir,
      "mise/installs/herdr-jiyuu",
    )
    await mkdir(dirname(backendAlias), { recursive: true })
    await mkdir(backend)
    await symlink(dataDir, dataAlias)
    await symlink(backend, backendAlias)
    const executable = join(backend, "0.2.0/herdr-jiyuu")
    const generated = plugin(join(dataDir, "herdr-jiyuu/plugin"), {
      build: [],
      actions: [{ id: "focus-agent", command: [executable] }],
      panes: [{ id: "agent-picker", command: [executable] }],
    })
    expect(repairHint(generated, "linux", { XDG_DATA_HOME: dataAlias })).toBe(
      "just mise-install && just herdr-jiyuu-register",
    )
  })

  test("requires each command to name the binary directly in a version directory", () => {
    const installRoot = "/data/mise/installs/herdr-jiyuu"
    for (const path of [
      `${installRoot}/0.2.0/bin/herdr-jiyuu`,
      `${installRoot}/0.2.0/wrapper`,
      `${installRoot}/../herdr-jiyuu`,
      `${installRoot}-sibling/0.2.0/herdr-jiyuu`,
    ]) {
      const generated = plugin("/data/herdr-jiyuu/plugin", {
        build: [],
        actions: [
          {
            id: "focus-agent",
            command: [`${installRoot}/0.2.0/herdr-jiyuu`],
          },
        ],
        panes: [{ id: "agent-picker", command: [path] }],
      })
      expect(repairHint(generated, "linux", { XDG_DATA_HOME: "/data" })).toBe(
        "restore the herdr-jiyuu binary used by this registration",
      )
    }
  })

  test("local plugins repair with their manifest build commands", () => {
    expect(repairHint(plugin("/dot files/herdr-jiyuu"))).toBe(
      "cd '/dot files/herdr-jiyuu' && " +
        "cargo build --release --target-dir target",
    )
  })

  test("repair skips build steps for other platforms", () => {
    const cross = plugin("/p", {
      build: [
        { command: ["make", "mac"], platforms: ["macos"] },
        { command: ["make", "linux"], platforms: ["linux"] },
      ],
    })
    expect(repairHint(cross, "linux")).toBe("cd /p && make linux")
    expect(repairHint(cross, "macos")).toBe("cd /p && make mac")
  })

  test("maps Node platforms to Herdr platform names", () => {
    expect(herdrPlatform("linux")).toBe("linux")
    expect(herdrPlatform("darwin")).toBe("macos")
    expect(herdrPlatform("win32")).toBe("windows")
  })

  test("installed plugins repair by reinstalling", () => {
    expect(repairHint(plugin("/p", { source: { kind: "github" } }))).toContain(
      "herdr plugin uninstall unique-divine.herdr-jiyuu",
    )
  })

  test("groups one problem line per plugin", async () => {
    const root = await pluginRoot()
    const problems = formatProblems(
      await findMissingExecutables([plugin(root)], {}),
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(
      "cannot launch action even-vertical, action focus-pane, " +
        "pane pane-picker",
    )
    expect(problems[0]).toContain(
      `missing executable ${join(root, "target/release/herdr-jiyuu")} `,
    )
    expect(problems[0]).toContain("(repair: cd ")
  })
})
