import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readlink, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  applyConfig,
  applySettings,
  claudePaths,
  dotfileSettings,
  dotfileState,
  keybindings,
  managedAllowRules,
  managedAskRules,
  mergePermissions,
  mergeRuntimeSettings,
  ownedView,
  runtimeSettingsPath,
  runtimeStatePath,
  statusLinePath,
} from "./config.ts"

/** Settings sync writes to a runtime file that has no permissions yet. */
const freshSettings = {
  ...dotfileSettings,
  permissions: {
    allow: [...managedAllowRules],
    ask: [...managedAskRules],
  },
}

const scriptPath = join(import.meta.dir, "config.ts")

const runSettings = async (
  homeDir: string,
  args: string[] = [],
  overrides: NodeJS.ProcessEnv = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> => {
  const proc = Bun.spawn(["bun", scriptPath, ...args], {
    cwd: join(import.meta.dir, ".."),
    env: { ...process.env, HOME: homeDir, CLAUDE_CONFIG_DIR: "", ...overrides },
    stderr: "pipe",
    stdout: "pipe",
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])

  return { exitCode, stdout, stderr }
}

const withHome = async (
  settings: object | undefined,
  run: (homeDir: string, settingsPath: string) => Promise<void>,
): Promise<void> => {
  const homeDir = await mkdtemp(join(tmpdir(), "claude-settings-"))
  const settingsPath = join(homeDir, ".claude/settings.json")

  try {
    // These cases isolate settings behavior through the shared config CLI.
    await writeFile(join(homeDir, ".claude.json"), JSON.stringify(dotfileState))
    if (settings !== undefined) {
      await mkdir(join(homeDir, ".claude"), { recursive: true })
      await writeFile(settingsPath, `${JSON.stringify(settings, null, 2)}\n`)
    }

    await run(homeDir, settingsPath)
  } finally {
    await rm(homeDir, { force: true, recursive: true })
  }
}

describe("claude settings", () => {
  test("settings and state share the active Claude configuration root", () => {
    for (const override of [undefined, "", "/test/alternate profile"]) {
      const env = { HOME: "/test", CLAUDE_CONFIG_DIR: override }
      const directory = override || "/test/.claude"
      const state = override
        ? "/test/alternate profile/.claude.json"
        : "/test/.claude.json"
      expect(claudePaths(env)).toEqual({
        directory,
        settings: join(directory, "settings.json"),
        state,
      })
      expect(runtimeSettingsPath(env)).toBe(join(directory, "settings.json"))
      expect(runtimeStatePath(env)).toBe(state)
    }
  })

  test("shared CLI checks and repairs only the selected alternate profile", async () => {
    await withHome(freshSettings, async (home, settingsPath) => {
      const directory = join(home, "alternate profile")
      await mkdir(directory)
      const alternateStatePath = join(directory, ".claude.json")
      const alternateSettingsPath = join(directory, "settings.json")
      const privateState = { oauthAccount: { id: crypto.randomUUID() } }
      await writeFile(
        alternateStatePath,
        JSON.stringify({
          ...privateState,
          editorMode: "emacs",
          hasCompletedOnboarding: false,
        }),
      )
      await writeFile(
        alternateSettingsPath,
        `${JSON.stringify(freshSettings, null, 2)}\n`,
      )
      const beforeSettings = await Bun.file(settingsPath).text()
      const beforeState = await Bun.file(join(home, ".claude.json")).text()
      const overrides = { CLAUDE_CONFIG_DIR: directory }
      const checked = await runSettings(home, ["--check", "--quiet"], overrides)
      expect(checked.exitCode).toBe(1)
      expect(await Bun.file(alternateStatePath).json()).toEqual({
        ...privateState,
        editorMode: "emacs",
        hasCompletedOnboarding: false,
      })
      const printed = await runSettings(home, ["--print"], overrides)
      expect(JSON.parse(printed.stdout)).toEqual({
        keybindings: { bindings: keybindings },
        settings: freshSettings,
        state: dotfileState,
      })
      // Existing sessions can run under another profile. Keep the state
      // current before exercising the CLI's settings write in this fixture.
      await writeFile(
        alternateStatePath,
        JSON.stringify({
          ...privateState,
          ...dotfileState,
        }),
      )
      await writeFile(alternateSettingsPath, "{}")
      const repaired = await runSettings(home, ["--run", "--quiet"], overrides)
      expect(repaired.exitCode).toBe(0)
      expect(await Bun.file(alternateSettingsPath).json()).toEqual(
        freshSettings,
      )
      expect(await Bun.file(alternateStatePath).json()).toEqual({
        ...privateState,
        ...dotfileState,
      })
      expect((await runSettings(home, ["--check"], overrides)).exitCode).toBe(0)
      expect(await Bun.file(settingsPath).text()).toBe(beforeSettings)
      expect(await Bun.file(join(home, ".claude.json")).text()).toBe(
        beforeState,
      )
    })
  })

  test("hides commit, PR, and session-link attribution", () => {
    expect(dotfileSettings.attribution).toEqual({
      commit: "",
      pr: "",
      sessionUrl: false,
    })
  })

  test("overwrites owned keys and keeps runtime keys", () => {
    const merged = mergeRuntimeSettings({
      model: "opus",
      editorMode: "vim",
      permissions: { allow: ["Bash(ls)"] },
      attribution: { commit: "Co-Authored-By: someone", pr: "footer" },
      includeCoAuthoredBy: true,
    })

    expect(merged).toEqual({
      model: "opus",
      editorMode: "vim",
      permissions: {
        allow: ["Bash(ls)", ...managedAllowRules],
        ask: [...managedAskRules],
      },
      attribution: dotfileSettings.attribution,
      statusLine: dotfileSettings.statusLine,
      tui: "default",
    })
  })

  test("renders on the main screen so multiplexers keep scrollback", () => {
    expect(mergeRuntimeSettings({ tui: "fullscreen" }).tui).toBe("default")
  })

  test("points the status line at this checkout's script", () => {
    expect(dotfileSettings.statusLine).toEqual({
      type: "command",
      command: `${Bun.$.escape(process.execPath)} "--config=/dev/null" ${Bun.$.escape(statusLinePath)}`,
    })
    expect(statusLinePath).toBe(join(import.meta.dir, "statusline.ts"))
    const migrated = mergeRuntimeSettings({
      statusLine: { type: "command", command: "python3 /old/statusline.py" },
    })
    expect(migrated.statusLine).toEqual(dotfileSettings.statusLine)
    expect(mergeRuntimeSettings(migrated)).toEqual(migrated)
  })

  test("adds owned keys to an empty runtime file", () => {
    expect(mergeRuntimeSettings({})).toEqual(freshSettings)
  })

  test("allows ripgrep without a permission prompt", () => {
    expect(managedAllowRules).toContain("Bash(rg:*)")
  })

  test("allows only the Superhuman cleanup tools", () => {
    expect(
      managedAllowRules.filter((rule) =>
        rule.startsWith("mcp__superhuman-mail__"),
      ),
    ).toEqual([
      "mcp__superhuman-mail__unsubscribe",
      "mcp__superhuman-mail__trash_thread",
    ])
  })

  test("adds managed allow rules and keeps runtime permissions", () => {
    expect(
      mergePermissions(
        {
          allow: ["Bash(ls)"],
          deny: ["Bash(rm:*)"],
          defaultMode: "acceptEdits",
        },
        ["Bash(rg:*)"],
      ),
    ).toEqual({
      allow: ["Bash(ls)", "Bash(rg:*)"],
      deny: ["Bash(rm:*)"],
      defaultMode: "acceptEdits",
    })
  })

  test("allows gcloud and firebase but still asks before bucket deletes", () => {
    expect(managedAllowRules).toContain("Bash(gcloud:*)")
    expect(managedAllowRules).toContain("Bash(firebase:*)")
    expect(managedAllowRules).toContain("Bash(gh pr merge:*)")
    expect(managedAskRules).toEqual(["Bash(gcloud storage rm:*)"])
  })

  test("adds managed ask rules and keeps runtime ask rules", () => {
    expect(
      mergePermissions(
        { allow: ["Bash(ls)"], ask: ["Bash(git push:*)"] },
        ["Bash(rg:*)"],
        ["Bash(gcloud storage rm:*)"],
      ),
    ).toEqual({
      allow: ["Bash(ls)", "Bash(rg:*)"],
      ask: ["Bash(git push:*)", "Bash(gcloud storage rm:*)"],
    })
  })

  test("leaves ask absent when there are no managed ask rules", () => {
    expect(mergePermissions({}, ["Bash(rg:*)"])).toEqual({
      allow: ["Bash(rg:*)"],
    })
  })

  test("does not duplicate a managed rule already allowed", () => {
    const once = mergePermissions({}, ["Bash(rg:*)"])

    expect(once).toEqual({ allow: ["Bash(rg:*)"] })
    expect(mergePermissions(once, ["Bash(rg:*)"])).toEqual(once)
  })

  test("replaces malformed permissions with managed rules", () => {
    expect(mergePermissions("oops", ["Bash(rg:*)"])).toEqual({
      allow: ["Bash(rg:*)"],
    })
    expect(mergePermissions({ allow: "oops" }, ["Bash(rg:*)"])).toEqual({
      allow: ["Bash(rg:*)"],
    })
  })

  test("owned view excludes unmanaged keys", () => {
    expect(ownedView({ env: { TOKEN: "x" }, attribution: { pr: "" } })).toEqual(
      { attribution: { pr: "" } },
    )
  })

  test("writes once, then reports current", async () => {
    await withHome({ editorMode: "vim" }, async (_homeDir, settingsPath) => {
      expect(
        await applySettings({ runtimePath: settingsPath, quiet: true }),
      ).toBe(true)
      expect(await Bun.file(settingsPath).json()).toEqual({
        editorMode: "vim",
        ...freshSettings,
      })
      expect((await stat(settingsPath)).mode & 0o777).toBe(0o600)
      expect(
        await applySettings({ runtimePath: settingsPath, quiet: true }),
      ).toBe(false)
    })
  })

  test("dry run leaves the file unchanged", async () => {
    await withHome({ editorMode: "vim" }, async (_homeDir, settingsPath) => {
      const before = await Bun.file(settingsPath).text()

      expect(
        await applySettings({
          runtimePath: settingsPath,
          dryRun: true,
          quiet: true,
        }),
      ).toBe(true)
      expect(await Bun.file(settingsPath).text()).toBe(before)
    })
  })

  test("creates the settings file when it is missing", async () => {
    await withHome(undefined, async (homeDir, settingsPath) => {
      const result = await runSettings(homeDir, ["--run", "--quiet"])

      expect(result.exitCode).toBe(0)
      expect(await Bun.file(settingsPath).json()).toEqual(freshSettings)
    })
  })

  test("--check exits 1 on drift and 0 when current", async () => {
    await withHome({}, async (homeDir) => {
      expect((await runSettings(homeDir, ["--check"])).exitCode).toBe(1)
      await runSettings(homeDir, ["--run", "--quiet"])
      expect((await runSettings(homeDir, ["--check"])).exitCode).toBe(0)
    })
  })

  test("output never shows unmanaged values", async () => {
    const secret = `secret-${crypto.randomUUID()}`

    await withHome(
      { env: { API_TOKEN: secret }, includeCoAuthoredBy: true },
      async (homeDir) => {
        for (const args of [["--dry-run"], ["--check"], ["--print"]]) {
          const result = await runSettings(homeDir, args)

          expect(result.stdout).not.toContain(secret)
          expect(result.stderr).not.toContain(secret)
        }

        const dryRun = await runSettings(homeDir, ["--dry-run"])
        expect(dryRun.stdout).toContain('-  "includeCoAuthoredBy": true')
        expect(dryRun.stdout).toContain('+    "sessionUrl": false')
      },
    )
  })

  test("shared CLI checks all files and prints only managed configuration", async () => {
    await withHome(freshSettings, async (home, settingsPath) => {
      await runSettings(home, ["--run"])
      expect((await runSettings(home, ["--check"])).exitCode).toBe(0)
      const statePath = join(home, ".claude.json")
      const secret = crypto.randomUUID()
      const state = JSON.stringify({
        ...dotfileState,
        editorMode: "emacs",
        oauthAccount: { secret },
      })
      await writeFile(statePath, state)
      const settings = await Bun.file(settingsPath).text()
      expect((await runSettings(home, ["--check"])).exitCode).toBe(1)
      const printed = await runSettings(home, ["--print"])
      expect(JSON.parse(printed.stdout)).toEqual({
        keybindings: { bindings: keybindings },
        settings: freshSettings,
        state: dotfileState,
      })
      expect(printed.stdout + printed.stderr).not.toContain(secret)
      expect(await Bun.file(statePath).text()).toBe(state)
      expect(await Bun.file(settingsPath).text()).toBe(settings)
    })
  })

  test("malformed settings prevent either file from being repaired", async () => {
    await withHome(undefined, async (home, settingsPath) => {
      await mkdir(join(home, ".claude"), { recursive: true })
      await writeFile(settingsPath, "{broken")
      const statePath = join(home, ".claude.json")
      await writeFile(statePath, "{}")
      await expect(
        applyConfig({ settingsPath, statePath, quiet: true }),
      ).rejects.toThrow("Unable to parse JSON")
      expect(await Bun.file(settingsPath).text()).toBe("{broken")
      expect(await Bun.file(statePath).text()).toBe("{}")
    })
  })

  test("malformed state prevents settings from being repaired", async () => {
    await withHome({}, async (home, settingsPath) => {
      const statePath = join(home, ".claude.json")
      await writeFile(statePath, "{broken")
      const before = await Bun.file(settingsPath).text()
      await expect(
        applyConfig({ settingsPath, statePath, quiet: true }),
      ).rejects.toThrow("Unable to parse JSON")
      expect(await Bun.file(settingsPath).text()).toBe(before)
      expect(await Bun.file(statePath).text()).toBe("{broken")
    })
  })
})

test("Claude preflights keybindings and preserves personal context blocks", async () => {
  await withHome({}, async (home, settingsPath) => {
    const path = join(home, ".claude/keybindings.json")
    const before = await Bun.file(settingsPath).text()
    await writeFile(path, '{"bindings":[null]}')
    expect((await runSettings(home, ["--run"])).exitCode).not.toBe(0)
    expect(await Bun.file(settingsPath).text()).toBe(before)
    const local = { context: "Chat", bindings: { "ctrl+j": "chat:newline" } }
    const last = { context: "Chat", bindings: { escape: "chat:cancel" } }
    const original = JSON.stringify({ bindings: [local, last] })
    await writeFile(path, original)
    await runSettings(home, ["--dry-run"])
    expect(await Bun.file(path).text()).toBe(original)
    expect((await runSettings(home, ["--run"])).exitCode).toBe(0)
    const { bindings } = await Bun.file(path).json()
    expect(bindings[0]).toEqual(local)
    expect(bindings[1]).toEqual({ context: "Chat", bindings: { escape: null } })
    expect((await runSettings(home, ["--check"])).exitCode).toBe(0)
    await writeFile(path, original)
    expect((await runSettings(home, ["--check"])).exitCode).toBe(1)
  })
})

test("repair linked shortcuts and report owned aliases without values", async () => {
  await withHome({}, async (home, settingsPath) => {
    const link = join(home, ".claude/keybindings.json")
    const target = join(home, "keys.json")
    const before = await Bun.file(settingsPath).text()
    await symlink(target, link)
    expect((await runSettings(home, ["--run"])).exitCode).not.toBe(0)
    await writeFile(target, '{"bindings":[{"context":"Chat","bindings":{"ctrl+j":42}}]}')
    expect((await runSettings(home, ["--run"])).exitCode).not.toBe(0)
    expect(await Bun.file(settingsPath).text()).toBe(before)
    const keys = { bindings: [
      { context: "Chat", bindings: { escape: null, esc: "chat:cancel" } },
      { context: "Global", bindings: { "control+t": "private-action" } },
    ] }
    await writeFile(target, JSON.stringify(keys))
    const dry = await runSettings(home, ["--dry-run"])
    expect(dry.stdout).toContain("Chat.esc")
    expect(dry.stdout).toContain('Global."control+t"')
    expect(dry.stdout).not.toContain("private-action")
    expect((await runSettings(home, ["--run"])).exitCode).toBe(0)
    expect(await readlink(link)).toBe(target)
    const { bindings } = await Bun.file(target).json()
    expect(bindings[0].bindings).toEqual({ escape: null })
    expect(bindings[1].bindings).not.toHaveProperty("control+t")
    expect((await runSettings(home, ["--check"])).exitCode).toBe(0)
  })
})

test.each([".claude/settings.json", ".claude.json"])(
  "reject Claude shortcut links to %s before writing",
  async sibling => {
    await withHome({}, async (home, settingsPath) => {
      const target = join(home, sibling)
      const before = await Bun.file(target).text()
      const settings = await Bun.file(settingsPath).text()
      await symlink(target, join(home, ".claude/keybindings.json"))
      const result = await runSettings(home, ["--run"])
      expect(result.exitCode).not.toBe(0)
      expect(await Bun.file(target).text()).toBe(before)
      expect(await Bun.file(settingsPath).text()).toBe(settings)
    })
  },
)
