import { basename, resolve } from "node:path"

import { isRecord, type McpServer, type McpServers } from "./servers.ts"

/**
 * Pinned launch commands for the MCP servers published from Jiyuu
 * (https://github.com/Unique-Divine/jiyuu/issues/124).
 *
 * This table is the single source of truth. `just mcp-sync`, and so
 * `just sync`, rewrites `command` and `args` of each named Codex
 * `[mcp_servers.<name>]` entry to run the pinned release. Telegram clients
 * run the package's `telegram-mcp-bridge`, which reaches the shared
 * `telegram-mcp.service` that holds the account (systemd/telegram-mcp.service).
 * Claude Code and Cursor CLI launchers read the Codex definition.
 *
 * Each server runs `@latest`, so a new release reaches every machine the
 * next time the server starts. Set an exact `version` only to hold a server
 * back from a bad release, then run `ud boku sync`.
 */
export const jiyuuMcpPins = {
  "discord-mcp": {
    runner: "bunx",
    package: "@uniquedivine/mcp-discord",
    version: "latest",
    local: { command: "bun", entry: "mcp/discord/src/index.ts" },
    legacy: { commands: ["mcp-discord"], component: "mcp/discord" },
  },
  slack: {
    runner: "bunx",
    package: "@uniquedivine/mcp-slack",
    version: "latest",
    local: { command: "bun", entry: "mcp/slack/src/cli.ts" },
    legacy: {
      commands: ["slack-mcp", "slack-mcp-server"],
      component: "mcp/slack",
    },
  },
  "telegram-mcp": {
    runner: "uvx",
    package: "uniquedivine-telegram-mcp",
    version: "latest",
    local: { command: "uv", directory: "mcp/telegram", entry: "main.py" },
    // A saved Telegram login allows one connection at a time, so every client
    // runs the bridge to the shared service instead of its own server.
    bin: "telegram-mcp-bridge",
    legacy: { commands: ["telegram-mcp-bridge"], component: "mcp/telegram" },
  },
} as const satisfies Record<string, JiyuuMcpPin>

export type PinnedServerName = keyof typeof jiyuuMcpPins

export interface JiyuuMcpPin {
  runner: "bunx" | "uvx"
  package: string
  version: string
  /** Package executable to run instead of the default, via `--from`. */
  bin?: string
  /** How to run the server from a Jiyuu checkout, relative to its root. */
  local:
    | { command: "bun"; entry: string }
    | { command: "uv"; directory: string; entry: string }
  /**
   * Launches used before the pins: global command names linked to Jiyuu,
   * and the component directory that checkout launches point into.
   */
  legacy: { commands: readonly string[]; component: string }
}

/**
 * Reports whether a Claude or Cursor entry is a pre-pin Jiyuu stdio launch,
 * such as `mcp-discord`, `slack-mcp`, `bun <jiyuu>/mcp/slack/src/cli.js`, or
 * `uv --directory <jiyuu>/mcp/telegram run main.py`. Remote and unrecognized
 * definitions return false, so sync never replaces them on its own.
 */
export const isLegacyJiyuuLaunch = (
  entry: unknown,
  pin: JiyuuMcpPin,
): boolean => {
  if (!isRecord(entry) || typeof entry.command !== "string") return false
  if (entry.url !== undefined) return false
  if (entry.type !== undefined && entry.type !== "stdio") return false
  if (pin.legacy.commands.includes(basename(entry.command))) return true
  const args = Array.isArray(entry.args) ? entry.args : []
  if (
    (pin.package === jiyuuMcpPins["telegram-mcp"].package ||
      pin.package === jiyuuMcpPins.slack.package) &&
    basename(entry.command) === pin.runner &&
    args.length === 1 &&
    typeof args[0] === "string" &&
    (args[0] === pin.package || args[0].startsWith(`${pin.package}@`))
  ) {
    return true
  }
  const component = pin.legacy.component
  return [entry.command, ...args].some(
    (value) =>
      typeof value === "string" &&
      (value.endsWith(`/${component}`) || value.includes(`/${component}/`)),
  )
}

/** Environment variable that opts servers into a local Jiyuu checkout. */
export const localEnvVar = "JIYUU_MCP_LOCAL"

export interface Launch {
  command: string
  args: string[]
}

/** The registry launch for one pin, such as `bunx pkg@latest`. */
export const pinnedLaunch = (pin: JiyuuMcpPin): Launch => ({
  command: pin.runner,
  args: pin.bin
    ? ["--from", `${pin.package}@${pin.version}`, pin.bin]
    : [`${pin.package}@${pin.version}`],
})

/** The development launch for one pin from a Jiyuu checkout. */
export const localLaunch = (pin: JiyuuMcpPin, jiyuuDir: string): Launch =>
  pin.local.command === "uv"
    ? {
        command: "uv",
        args: [
          "--directory",
          resolve(jiyuuDir, pin.local.directory),
          "run",
          pin.local.entry,
        ],
      }
    : { command: "bun", args: [resolve(jiyuuDir, pin.local.entry)] }

/**
 * Parses `JIYUU_MCP_LOCAL`: a comma-separated list of pinned server names,
 * or `all`. Unknown names are errors so a typo can't silently pin.
 */
export const parseLocalNames = (
  value: string | undefined,
  pins: Record<string, JiyuuMcpPin> = jiyuuMcpPins,
): Set<string> => {
  const names = (value ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "")

  if (names.includes("all")) return new Set(Object.keys(pins))

  for (const name of names) {
    if (!Object.hasOwn(pins, name)) {
      throw new Error(
        `${localEnvVar} names unknown server ${name}; ` +
          `expected all or ${Object.keys(pins).join(", ")}`,
      )
    }
  }

  return new Set(names)
}

/** Jiyuu checkout at `$REPO/boku/jiyuu`, as `linux/zsh/sync-jiyuu.sh` uses. */
export const jiyuuCheckoutDir = (
  env: Record<string, string | undefined>,
): string | undefined =>
  env.REPO ? resolve(env.REPO, "boku", "jiyuu") : undefined

export interface PinOptions {
  local?: Set<string>
  jiyuuDir?: string
  pins?: Record<string, JiyuuMcpPin>
}

export interface PinResult {
  servers: Record<string, unknown>
  /** Credential-free lines for entries this run changes. */
  changes: string[]
  /** Credential-free lines for pins that could not be applied. */
  warnings: string[]
}

const sameArgs = (a: unknown, b: string[]): boolean =>
  Array.isArray(a) &&
  a.length === b.length &&
  a.every((value, i) => value === b[i])

// The bridge needs no Telegram settings; the shared service holds them.
const telegramRegistryEnv = {
  // Telethon fails to start on Python 3.14; uvx fetches a managed 3.13.
  UV_PYTHON: "3.13",
}

// Credentials and the per-client stdio settings that the shared service
// replaced. Sync strips them from Telegram client entries.
const telegramLegacyEnv = (key: string): boolean =>
  /^TELEGRAM_(API_ID|API_HASH|PASSWORD|BOT_TOKEN|BROKER|MCP_SHARED|STORED_ACCOUNTS|REQUIRE_STORED_ACCOUNTS|SESSION_(NAME|STRING))($|_)/.test(
    key,
  )

const slackCredentialKey = (key: unknown): boolean =>
  key === "SLACK_TOKEN" || key === "SLACK_COOKIE"

/** Strip legacy Slack credentials without inspecting their values. */
const redactSlackCredential = (entry: unknown): unknown => {
  if (
    !isRecord(entry) ||
    typeof entry.command !== "string" ||
    entry.url !== undefined
  )
    return entry
  const env = isRecord(entry.env) ? entry.env : {}
  const envVars = Array.isArray(entry.env_vars) ? entry.env_vars : []
  if (
    !Object.keys(env).some(slackCredentialKey) &&
    !envVars.some(slackCredentialKey)
  )
    return entry
  const clean = { ...entry }
  const keptEnv = Object.fromEntries(
    Object.entries(env).filter(([key]) => !slackCredentialKey(key)),
  )
  const keptVars = envVars.filter((key) => !slackCredentialKey(key))
  if (Object.keys(keptEnv).length) clean.env = keptEnv
  else delete clean.env
  if (keptVars.length) clean.env_vars = keptVars
  else delete clean.env_vars
  return clean
}

export const redactSlackServers = (
  servers: Record<string, unknown>,
): Record<string, unknown> => {
  const slack = redactSlackCredential(servers.slack)
  return slack === servers.slack ? servers : { ...servers, slack }
}

/**
 * Returns Codex `mcp_servers` with each pinned stdio entry launching its
 * pin without modifying the input.
 *
 * - The Telegram registry pin replaces legacy credential and shared-service
 *   variables with encrypted stdio settings. Other pins change launch commands.
 * - A missing entry is not created, because its `env` must be added by hand.
 * - A `url` entry, such as the planned shared Discord server, is left alone.
 */
export const applyJiyuuPins = (
  servers: Record<string, unknown>,
  { local = new Set(), jiyuuDir, pins = jiyuuMcpPins }: PinOptions = {},
): PinResult => {
  const next: Record<string, unknown> = { ...servers }
  const changes: string[] = []
  const warnings: string[] = []

  for (const [name, pin] of Object.entries(pins)) {
    const original = servers[name]
    if (
      name === "slack" &&
      isRecord(original) &&
      typeof original.command === "string" &&
      !isLegacyJiyuuLaunch(original, pin)
    ) {
      warnings.push("slack: unrecognized Slack launch; preserved")
      continue
    }
    const server = name === "slack" ? redactSlackCredential(original) : original
    const useLocal = local.has(name)
    const label = useLocal
      ? "local Jiyuu checkout"
      : `${pin.package}@${pin.version}`

    // The encrypted Discord fallback pins the package in its launcher.
    if (
      name === "discord-mcp" &&
      isRecord(server) &&
      typeof server.command === "string" &&
      basename(server.command) === "mcp-discord-launch" &&
      sameArgs(server.args, ["stdio"])
    )
      continue

    if (server === undefined) {
      warnings.push(
        `${name}: not in the Codex config; add it with its env ` +
          `to run ${label}`,
      )
      continue
    }

    // A shared server reached by url launches elsewhere; nothing to pin here.
    if (
      isRecord(server) &&
      server.command === undefined &&
      typeof server.url === "string"
    ) {
      continue
    }

    if (!isRecord(server) || typeof server.command !== "string") {
      warnings.push(`${name}: not a stdio entry; ${label} not applied`)
      continue
    }

    if (useLocal && !jiyuuDir) {
      throw new Error(
        `${localEnvVar} selects ${name}, but REPO is unset, ` +
          "so the Jiyuu checkout cannot be found",
      )
    }

    const launch = useLocal ? localLaunch(pin, jiyuuDir!) : pinnedLaunch(pin)

    const stored = name === "telegram-mcp" && !useLocal
    const env = isRecord(server.env) ? server.env : {}
    const envVars = Array.isArray(server.env_vars) ? server.env_vars : []
    const needsStoredEnv =
      stored &&
      (Object.entries(telegramRegistryEnv).some(
        ([key, value]) => env[key] !== value,
      ) ||
        Object.keys(env).some(
          (key) =>
            telegramLegacyEnv(key) && !Object.hasOwn(telegramRegistryEnv, key),
        ) ||
        envVars.some(
          (key) => typeof key === "string" && telegramLegacyEnv(key),
        ))
    if (
      server.command === launch.command &&
      sameArgs(server.args, launch.args) &&
      !needsStoredEnv &&
      server === original
    ) {
      continue
    }

    const updated: McpServer = { ...server, command: launch.command }
    if (launch.args.length > 0) updated.args = launch.args
    else delete updated.args
    if (needsStoredEnv) {
      updated.env = {
        ...Object.fromEntries(
          Object.entries(env).filter(([key]) => !telegramLegacyEnv(key)),
        ),
        ...telegramRegistryEnv,
      }
      const kept = envVars.filter(
        (key) => typeof key !== "string" || !telegramLegacyEnv(key),
      )
      if (kept.length > 0) updated.env_vars = kept
      else delete updated.env_vars
    }
    next[name] = updated
    changes.push(`~ pin ${name} to ${label}`)
  }

  return { servers: next as McpServers, changes, warnings }
}
