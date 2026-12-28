import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { bash } from "@uniquedivine/bash"
import { Command } from "commander"

import { profileTarget } from "../aicli/keybindings.ts"
import { changedKeyPaths, formatKeyChanges, unifiedDiff } from "../configDiff.ts"

type JsonPrimitive = string | number | boolean | null
type JsonValue = JsonPrimitive | JsonValue[] | JsonObject
export type JsonObject = { [key: string]: JsonValue | undefined }

/**
 * Commit and pull-request attribution added by Claude Code.
 *
 * See https://code.claude.com/docs/en/settings-reference.md. An empty string
 * hides that attribution. `sessionUrl` controls the claude.ai session link
 * appended from cloud and Remote Control sessions.
 */
export interface ClaudeAttributionConfig {
  /** Git trailer for commits, such as `Co-Authored-By`. */
  commit: string
  /** Text appended to pull request descriptions. */
  pr: string
  /** Appends the claude.ai session link when enabled. */
  sessionUrl: boolean
}

/** Status line command. See https://code.claude.com/docs/en/statusline.md. */
export interface ClaudeStatusLineConfig {
  type: "command"
  /** Shell command that reads the session JSON on stdin. */
  command: string
}

/**
 * Status line script in this checkout. Like the MCP launcher, the runtime
 * entry holds an absolute path, so rerun `just sync` after moving the checkout.
 */
export const statusLinePath = resolve(import.meta.dir, "statusline.ts")

/**
 * Portable Claude Code settings owned by this dotfiles repository.
 *
 * Every other key in `$HOME/.claude/settings.json`, including values written
 * by `/config`, `/model`, and permission prompts, is preserved.
 */
export interface ClaudeManagedSettings {
  /** Commit and pull-request attribution preferences. */
  attribution: ClaudeAttributionConfig
  /** Status line styled after the lualine setup in `nvim/init.lua`. */
  statusLine: ClaudeStatusLineConfig
  /**
   * Terminal UI renderer. `"default"` draws on the normal terminal screen, so
   * tmux and Herdr copy mode can scroll earlier output. `"fullscreen"` uses the
   * alternate screen, which keeps output out of the multiplexer's scrollback.
   */
  tui: "default" | "fullscreen"
}

export const dotfileSettings = {
  attribution: {
    commit: "",
    pr: "",
    sessionUrl: false,
  },
  statusLine: {
    type: "command",
    command: [process.execPath, "--config=/dev/null", statusLinePath]
      .map(path => Bun.$.escape(path)).join(" "),
  },
  // Like Codex's `alternate_screen = "never"`: keep chat output in the
  // multiplexer's scrollback.
  tui: "default",
} satisfies ClaudeManagedSettings

/**
 * Top-level keys this repository owns. An owned key missing from
 * `dotfileSettings` is removed from the runtime file. `includeCoAuthoredBy`
 * is the deprecated predecessor of `attribution`.
 */
const ownedTopLevelFields = [
  "attribution",
  "includeCoAuthoredBy",
  "statusLine",
  "tui",
] as const

/**
 * Rules sync adds to `permissions.allow`. Unlike owned keys, the runtime rules
 * stay, because `/permissions` and permission prompts also write that list.
 */
export const managedAllowRules: readonly string[] = [
  "Bash(rg:*)",
  // Superhuman Mail inbox cleanup: unsubscribe and move threads to Trash.
  "mcp__superhuman-mail__unsubscribe",
  "mcp__superhuman-mail__trash_thread",
  // Google Cloud and Firebase work (DNS, IAM, hosting) without auto mode
  // holding each command for approval. Bucket deletes stay in
  // managedAskRules.
  "Bash(gcloud:*)",
  "Bash(firebase:*)",
  // PR merges the user approved in chat. Auto mode's "Merge Without Review"
  // check ignores approval given in chat and held every merge for a prompt.
  "Bash(gh pr merge:*)",
]

/**
 * Rules sync adds to `permissions.ask`. An ask rule outranks a matching allow
 * rule, so these carve exceptions out of the broad allows above.
 */
export const managedAskRules: readonly string[] = ["Bash(gcloud storage rm:*)"]

/** Appends each rule missing from a runtime rule list, keeping its order. */
const mergeRuleList = (
  current: JsonValue | undefined,
  rules: readonly string[],
): JsonValue[] => {
  const list = Array.isArray(current) ? current : []

  return [...list, ...rules.filter((rule) => !list.includes(rule))]
}

/**
 * Returns runtime `permissions` with every managed allow rule present, and
 * every ask rule when `askRules` is non-empty. Other fields, such as `deny`
 * and `defaultMode`, and existing rule order are kept.
 */
export const mergePermissions = (
  runtimePermissions: JsonValue | undefined,
  rules: readonly string[] = managedAllowRules,
  askRules: readonly string[] = [],
): JsonObject => {
  const permissions = isJsonObject(runtimePermissions) ? runtimePermissions : {}
  const out: JsonObject = {
    ...permissions,
    allow: mergeRuleList(permissions.allow, rules),
  }
  if (askRules.length > 0) out.ask = mergeRuleList(permissions.ask, askRules)

  return out
}

export interface ClaudePaths {
  directory: string
  settings: string
  state: string
}

/** Claude stores default state beside .claude, but override state inside it. */
export const claudePaths = (
  env: NodeJS.ProcessEnv = process.env,
): ClaudePaths => {
  if (!env.HOME) throw new Error("HOME is not set")
  const override = env.CLAUDE_CONFIG_DIR
  const directory = resolve(override || resolve(env.HOME, ".claude"))
  return {
    directory,
    settings: resolve(directory, "settings.json"),
    state: resolve(override ? directory : env.HOME, ".claude.json"),
  }
}

export const runtimeSettingsPath = (
  env: NodeJS.ProcessEnv = process.env,
): string => claudePaths(env).settings

export const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export const parseJsonObject = (json: string, path: string): JsonObject => {
  let parsed: unknown

  try {
    parsed = JSON.parse(json)
  } catch (error) {
    throw new Error(`Unable to parse JSON at ${path}`, { cause: error })
  }

  if (!isJsonObject(parsed)) {
    throw new Error(`${path} must contain a JSON object`)
  }

  return parsed
}

export const readJsonObject = async (
  path: string,
): Promise<{ config: JsonObject; text: string }> => {
  const file = Bun.file(path)

  if (!(await file.exists())) {
    return { config: {}, text: "" }
  }

  const text = await file.text()

  if (text.trim() === "") {
    return { config: {}, text }
  }

  return { config: parseJsonObject(text, path), text }
}

export const mergeRuntimeSettings = (
  runtimeSettings: JsonObject,
  settings: JsonObject = dotfileSettings,
): JsonObject => {
  const owned = new Set<string>(ownedTopLevelFields)
  const out: JsonObject = {}

  for (const [key, value] of Object.entries(runtimeSettings)) {
    if (owned.has(key)) {
      if (Object.hasOwn(settings, key)) {
        out[key] = settings[key]
      }

      continue
    }

    out[key] = value
  }

  for (const [key, value] of Object.entries(settings)) {
    if (!Object.hasOwn(out, key)) {
      out[key] = value
    }
  }

  out.permissions = mergePermissions(
    runtimeSettings.permissions,
    managedAllowRules,
    managedAskRules,
  )

  return out
}

/**
 * Returns only the owned keys and `permissions` of a settings object. Diffs
 * use this view so unmanaged values, such as an `env` block holding tokens,
 * never print.
 */
export const ownedView = (settings: JsonObject): JsonObject => {
  const out: JsonObject = {}

  for (const key of [...ownedTopLevelFields, "permissions"]) {
    if (Object.hasOwn(settings, key)) {
      out[key] = settings[key]
    }
  }

  return out
}

export const stringify = (config: JsonObject): string =>
  `${JSON.stringify(config, null, 2)}\n`

export interface ApplyOptions {
  runtimePath?: string
  dryRun?: boolean
  quiet?: boolean
}

export const applySettings = async ({
  runtimePath = runtimeSettingsPath(),
  dryRun = false,
  quiet = false,
}: ApplyOptions = {}): Promise<boolean> => {
  const { config: runtimeSettings, text: beforeText } =
    await readJsonObject(runtimePath)
  const nextSettings = mergeRuntimeSettings(runtimeSettings)
  const afterText = stringify(nextSettings)

  if (beforeText === afterText) {
    if (!quiet) {
      console.log(`Claude Code settings are already current: ${runtimePath}`)
    }

    return false
  }

  if (!quiet) {
    console.log(`Claude Code settings differ: ${runtimePath}`)
    process.stdout.write(
      unifiedDiff(
        stringify(ownedView(runtimeSettings)),
        stringify(ownedView(nextSettings)),
        "runtime settings.json (managed keys)",
        "generated settings.json (managed keys)",
      ),
    )
  }

  if (!dryRun) await writeConfig(runtimePath, afterText)
  return true
}

async function writeConfig(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${crypto.randomUUID()}.tmp`
  try {
    await writeFile(temp, text, { mode: 0o600, flag: "wx" })
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

// These internal Claude fields were verified with Claude Code 2.1.310.
// Authentication, MCPs, project trust, and machine identity stay host-local.
export const dotfileState = {
  // [ADR07](../adr/07-unified-ai-cli-keybindings.md#claude-code)
  editorMode: "vim",
  hasCompletedOnboarding: true,
} as const

export const runtimeStatePath = (
  env: NodeJS.ProcessEnv = process.env,
): string => claudePaths(env).state

export const mergeRuntimeState = (state: JsonObject): JsonObject => ({
  ...state,
  ...dotfileState,
})

export const ownedState = (state: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.keys(dotfileState)
      .filter((key) => Object.hasOwn(state, key))
      .map((key) => [key, state[key]]),
  )

export const stateHasDrift = (state: JsonObject): boolean =>
  Object.entries(dotfileState).some(([key, value]) => state[key] !== value)

export async function assertClaudeStopped(
  runningMessage = "Claude is running. Exit Claude sessions before repairing " +
    "state with just claude config --run; existing sessions were left alone.",
): Promise<void> {
  const uid = process.getuid?.()
  if (uid === undefined) throw new Error("Claude state sync requires Unix")
  const result = await bash(`pgrep -u ${uid} -x claude`)
  if (result.exitCode === 0) {
    throw new Error(runningMessage)
  }
  if (result.exitCode !== 1) {
    throw new Error(
      "Unable to check running Claude processes; no state written",
    )
  }
}

/**
 * The Claude state for a backup, without the Slack and legacy Discord
 * credentials that MCP entries can carry. Imported at call time because the
 * MCP modules import this one.
 */
async function redactedBackup(before: string): Promise<string> {
  const state: unknown = JSON.parse(before)
  if (
    typeof state !== "object" ||
    state === null ||
    Array.isArray(state) ||
    !("mcpServers" in state) ||
    typeof state.mcpServers !== "object" ||
    state.mcpServers === null
  )
    return before
  const { redactSlackServers } = await import("../mcp/pins.ts")
  const { redactDiscordServers } = await import("../mcp/discord.ts")
  const servers = state.mcpServers as Record<string, unknown>
  const safe = redactDiscordServers(redactSlackServers(servers))
  return safe === servers
    ? before
    : stringify({ ...state, mcpServers: safe } as JsonObject)
}

/** Write an already-planned merge after the caller checks for running Claude. */
export async function writeState(
  path: string,
  before: string,
  merged: JsonObject,
): Promise<void> {
  const latest = await readJsonObject(path)
  if (latest.text !== before) {
    throw new Error(
      "Claude state changed during sync; rerun after exiting Claude",
    )
  }
  await mkdir(dirname(path), { recursive: true })
  const suffix = crypto.randomUUID()
  const temporary = `${path}.${suffix}.tmp`
  try {
    if (before) {
      await writeFile(
        `${path}.before-dotfiles-${suffix}`,
        await redactedBackup(before),
        { mode: 0o600, flag: "wx" },
      )
    }
    await writeFile(temporary, stringify(merged), { mode: 0o600, flag: "wx" })
    // Check again before replacing a file Claude can rewrite independently.
    if ((await readJsonObject(path)).text !== before) {
      throw new Error(
        "Claude state changed during sync; refusing to replace it",
      )
    }
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

export interface StateOptions {
  runtimePath?: string
  dryRun?: boolean
  quiet?: boolean
}

export async function applyState({
  runtimePath = runtimeStatePath(),
  dryRun = false,
  quiet = false,
}: StateOptions = {}): Promise<boolean> {
  const { config, text } = await readJsonObject(runtimePath)
  if (!stateHasDrift(config)) {
    if (!quiet) console.log(`Claude state is already current: ${runtimePath}`)
    return false
  }
  const merged = mergeRuntimeState(config)
  if (!quiet) {
    console.log(`Claude state differs: ${runtimePath}`)
    process.stdout.write(
      unifiedDiff(
        stringify(ownedState(config)),
        stringify(ownedState(merged)),
        "runtime Claude state (managed keys)",
        "desired Claude state (managed keys)",
      ),
    )
  }
  if (!dryRun) {
    await assertClaudeStopped()
    await writeState(runtimePath, text, merged)
  }
  return true
}

// [ADR07](../adr/07-unified-ai-cli-keybindings.md#claude-code)
export const keybindings = [
  { context: "Global", bindings: {
    "ctrl+o": null,
    "ctrl+t": "app:toggleTranscript",
    "ctrl+x t": "app:toggleTodos",
  } },
  { context: "Chat", bindings: { escape: null } },
  { context: "Select", bindings: { "ctrl+o": "select:cancel" } },
  { context: "Autocomplete", bindings: { "ctrl+o": "autocomplete:dismiss" } },
  { context: "Help", bindings: { "ctrl+o": "help:dismiss" } },
  { context: "DiffDialog", bindings: { "ctrl+o": "diff:dismiss" } },
] satisfies JsonObject[]

function canonicalShortcut(key: string) {
  return key.trim().toLowerCase().replace(/\s+/g, " ")
    .replace(/\bcontrol\+/g, "ctrl+").replace(/^esc$/, "escape")
}

// [ADR07](../adr/07-unified-ai-cli-keybindings.md#claude-code)
export function mergeKeybindings(config: JsonObject) {
  const blocks = config.bindings === undefined ? [] : config.bindings
  if (!Array.isArray(blocks)) throw new Error("Expected Claude bindings array")
  const next = blocks.map(block => {
    if (!isJsonObject(block) || typeof block.context !== "string" ||
        !isJsonObject(block.bindings) ||
        Object.values(block.bindings).some(v => v !== null && typeof v !== "string")) {
      throw new Error("Expected context blocks in Claude keybindings.json")
    }
    return { ...block, context: block.context, bindings: block.bindings }
  })

  // Claude resolves duplicate contexts in file order. Update the last one.
  for (const { context, bindings } of keybindings) {
    const block = next.findLast(item => item.context === context)
    if (!block) {
      next.push({ context, bindings })
      continue
    }
    const personal = Object.entries(block.bindings).filter(([key]) =>
      !Object.hasOwn(bindings, canonicalShortcut(key))
    )
    block.bindings = { ...Object.fromEntries(personal), ...bindings }
  }
  return { ...config, bindings: next }
}

export interface ConfigOptions {
  settingsPath?: string
  statePath?: string
  dryRun?: boolean
  quiet?: boolean
}

/** Validate all three files before writing any changes. */
export async function applyConfig({
  settingsPath = runtimeSettingsPath(),
  statePath = runtimeStatePath(),
  dryRun = false,
  quiet = false,
}: ConfigOptions = {}): Promise<boolean> {
  const keysPath = await profileTarget(
    resolve(dirname(settingsPath), "keybindings.json"),
    [settingsPath, statePath],
  )
  const [{ config: keys }] = await Promise.all([
    readJsonObject(keysPath), readJsonObject(settingsPath), readJsonObject(statePath),
  ])
  const nextKeys = mergeKeybindings(keys)
  const changes = nextKeys.bindings.flatMap(({ context, bindings }, i) => {
    const old = Array.isArray(keys.bindings) ? keys.bindings[i] : undefined
    const before = isJsonObject(old) && isJsonObject(old.bindings) ? old.bindings : {}
    return changedKeyPaths(before, bindings, context)
  })
  // State repair can be blocked by running Claude. Check it before settings
  // writes so that a blocked setup leaves all files untouched.
  const stateChanged = await applyState({
    runtimePath: statePath,
    dryRun,
    quiet,
  })
  const settingsChanged = await applySettings({
    runtimePath: settingsPath,
    dryRun,
    quiet,
  })
  if (changes.length) {
    if (!quiet) console.log(keysPath, formatKeyChanges(changes))
    if (!dryRun) await writeConfig(keysPath, stringify(nextKeys))
  }
  return stateChanged || settingsChanged || changes.length > 0
}

interface CliOptions {
  check?: boolean
  dryRun?: boolean
  print?: boolean
  quiet?: boolean
  run?: boolean
}

export const createProgram = (): Command => {
  const program = new Command()
  program
    .name("claude-config")
    .description("Manage Claude settings, portable preferences, and onboarding")
    .option("--run", "repair managed configuration in all runtime files")
    .option("--dry-run", "show managed-key diffs without writing")
    .option("--check", "exit with code 1 if any file has managed drift")
    .option("--print", "print the desired managed keys for all files")
    .option("--quiet", "suppress normal output")
    .action(async (options: CliOptions) => {
      if (!options.run && !options.dryRun && !options.check && !options.print) {
        program.outputHelp()
        return
      }
      try {
        const settingsPath = runtimeSettingsPath()
        const statePath = runtimeStatePath()
        if (options.print) {
          const [settings, state] = await Promise.all([
            readJsonObject(settingsPath),
            readJsonObject(statePath),
          ])
          process.stdout.write(
            stringify({
              keybindings: { bindings: keybindings },
              settings: ownedView(mergeRuntimeSettings(settings.config)),
              state: ownedState(mergeRuntimeState(state.config)),
            }),
          )
          return
        }
        const changed = await applyConfig({
          settingsPath,
          statePath,
          dryRun: !options.run || options.dryRun || options.check,
          quiet: options.quiet,
        })
        if (options.check && changed) process.exitCode = 1
      } catch (error) {
        console.error(
          error instanceof Error ? error.message : "Config sync failed",
        )
        process.exitCode = 1
      }
    })
  return program
}

if (import.meta.main) await createProgram().parseAsync()
