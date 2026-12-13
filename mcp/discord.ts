import { constants } from "node:fs"
import { access, mkdir } from "node:fs/promises"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { parse, stringify, type TomlTable } from "smol-toml"

import { readJsonObject } from "../claude/config.ts"
import { sameEntry, writePrivateFile } from "./plan.ts"
import {
  classifyServer,
  codexConfigPath,
  isLauncherEntry,
  isRecord,
  readCodexMcpServers,
  transportFields,
  type McpServer,
} from "./servers.ts"
import type { Inventory } from "./sync.ts"

export const discordServer = "discord-mcp"
export const discordUrl = "http://127.0.0.1:8123/mcp"
const healthUrl = new URL("/healthz", discordUrl)
const unit = "mcp-discord.service"
const secretName = "discord-token"
const tokenField = "DISCORD_TOKEN"
export type DiscordMode = "shared" | "stdio"

interface DiscordPaths {
  bokuHome: string
  marker: string
  launcher: string
  helper: string
  store: string
  bun: string
}

export const discordPaths = async (
  env: NodeJS.ProcessEnv = process.env,
): Promise<DiscordPaths> => {
  if (!env.HOME) throw new Error("HOME is not set")
  const marker = join(env.HOME, ".config/mcp-discord/boku-home")
  const file = Bun.file(marker)
  const existing = (await file.exists())
    ? (await file.text()).replace(/\n$/, "")
    : undefined
  if (existing && env.BOKU_HOME && existing !== env.BOKU_HOME) {
    throw new Error(
      "The configured Discord MCP store uses a different BOKU_HOME",
    )
  }
  const bokuHome = existing ?? (env.BOKU_HOME || join(env.HOME, ".boku"))
  if (!isAbsolute(bokuHome) || /[\r\n]/.test(bokuHome)) {
    throw new Error("BOKU_HOME must be an absolute path on one line")
  }
  return {
    bokuHome,
    marker,
    launcher: join(env.HOME, ".local/bin/mcp-discord-launch"),
    helper: join(env.HOME, ".local/bin/encrypt-secrets"),
    store: join(bokuHome, "discord-mcp/secrets"),
    bun: join(env.HOME, ".bun/bin/bun"),
  }
}

/** Only the known Discord credential qualifies for this migration. */
export const discordToken = (entry: unknown): string | undefined => {
  if (!isRecord(entry)) return undefined
  const env = entry.env
  if (
    env !== undefined &&
    (!isRecord(env) || Object.keys(env).some((key) => key !== tokenField))
  ) {
    throw new Error(
      "Discord MCP has extra environment settings; review them before switching",
    )
  }
  const inherited = isRecord(env) ? env[tokenField] : undefined
  let configured: unknown
  if (Array.isArray(entry.args)) {
    for (const [index, arg] of entry.args.entries()) {
      if (typeof arg !== "string" || !/^--config(?:=|$)/.test(arg)) continue
      if (configured !== undefined)
        throw new Error("Discord MCP has duplicate --config arguments")
      const value: unknown =
        arg === "--config" ? entry.args[index + 1] : arg.slice(9)
      if (typeof value !== "string" || !value || value.startsWith("--")) {
        throw new Error("Discord MCP --config requires a bot token")
      }
      configured = value
      if (value.startsWith("{")) {
        try {
          const parsed: unknown = JSON.parse(value)
          if (!isRecord(parsed) || !Object.hasOwn(parsed, tokenField))
            throw new Error()
          configured = parsed[tokenField]
        } catch {
          throw new Error("Discord MCP --config does not contain a bot token")
        }
      }
    }
  }
  const validate = (token: unknown): string | undefined => {
    if (token === undefined) return
    if (
      typeof token !== "string" ||
      !token.trim() ||
      /\s|\0/.test(token.trim())
    ) {
      throw new Error(
        "Discord MCP requires a nonempty bot token without whitespace",
      )
    }
    return token.trim()
  }
  const fromEnvironment = validate(inherited)
  const fromArgument = validate(configured)
  if (fromEnvironment && fromArgument && fromEnvironment !== fromArgument) {
    throw new Error("Discord MCP has conflicting legacy bot tokens")
  }
  return fromArgument ?? fromEnvironment
}

const hasDiscordConfigArg = (entry: unknown): boolean =>
  isRecord(entry) &&
  Array.isArray(entry.args) &&
  entry.args.some(
    (arg) => typeof arg === "string" && /^--config(?:=|$)/.test(arg),
  )

/**
 * Drop the legacy Discord token from a server map before it goes into a
 * backup: `env.DISCORD_TOKEN` and any `--config` argument with its value.
 */
export const redactDiscordServers = (
  servers: Record<string, unknown>,
): Record<string, unknown> => {
  const entry = servers[discordServer]
  if (!usesLegacyDiscordCredential(entry) || !isRecord(entry)) return servers
  const next: Record<string, unknown> = { ...entry }
  if (isRecord(entry.env)) {
    const { [tokenField]: _token, ...env } = entry.env
    if (Object.keys(env).length) next.env = env
    else delete next.env
  }
  if (Array.isArray(entry.args)) {
    const args: unknown[] = []
    for (let i = 0; i < entry.args.length; i++) {
      const arg = entry.args[i]
      if (arg === "--config") i++
      else if (!(typeof arg === "string" && arg.startsWith("--config=")))
        args.push(arg)
    }
    next.args = args
  }
  return { ...servers, [discordServer]: next }
}

/**
 * A legacy launch of the published server itself: `bunx` with the package,
 * or the `mcp-discord` command, plus only the token arguments. A custom
 * wrapper or extra arguments mean someone shaped the launch on purpose.
 */
export const isStockDiscordLaunch = (entry: unknown): boolean => {
  if (!isRecord(entry) || typeof entry.command !== "string") return false
  const args = Array.isArray(entry.args) ? [...entry.args] : []
  const rest: unknown[] = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--config") i++
    else if (!(typeof args[i] === "string" && args[i].startsWith("--config=")))
      rest.push(args[i])
  }
  const command = entry.command.split("/").at(-1)
  if (command === "mcp-discord") return rest.length === 0
  return (
    command === "bunx" &&
    rest.length === 1 &&
    typeof rest[0] === "string" &&
    /^@uniquedivine\/mcp-discord(@[\w.-]+)?$/.test(rest[0])
  )
}

/** A Discord entry that reads DISCORD_TOKEN from the launch environment. */
export const inheritsDiscordToken = (entry: unknown): boolean =>
  isRecord(entry) &&
  Array.isArray(entry.env_vars) &&
  entry.env_vars.includes(tokenField)

/** A Codex entry already running the managed stdio launcher. */
export const isDiscordStdioLauncher = (
  entry: unknown,
  launcher: string,
): boolean =>
  isRecord(entry) &&
  entry.command === launcher &&
  Array.isArray(entry.args) &&
  entry.args.length === 1 &&
  entry.args[0] === "stdio"

export const usesLegacyDiscordCredential = (entry: unknown): boolean =>
  isRecord(entry) &&
  typeof entry.command === "string" &&
  ((isRecord(entry.env) && Object.hasOwn(entry.env, tokenField)) ||
    (Array.isArray(entry.env_vars) && entry.env_vars.includes(tokenField)) ||
    hasDiscordConfigArg(entry))

/**
 * Preserve Codex preferences such as timeouts, enabled tools, and approval
 * settings. The service and managed launcher own the transport.
 */
export const discordDefinition = (
  current: unknown,
  mode: DiscordMode,
  launcher: string,
): McpServer => {
  const entry = isRecord(current) ? current : {}
  if (entry.enabled === false)
    throw new Error("Discord MCP is disabled in Codex")
  if (entry.url !== undefined && entry.url !== discordUrl) {
    throw new Error("Discord MCP points to a different HTTP server")
  }
  const preferences = Object.fromEntries(
    Object.entries(entry).filter(
      ([key]) => !(transportFields as readonly string[]).includes(key),
    ),
  )
  return mode === "shared"
    ? { ...preferences, url: discordUrl }
    : { ...preferences, command: launcher, args: ["stdio"] }
}

/** Legacy direct entries may hold a copy of the Codex token. */
export const discordClientTokens = (
  raw: Inventory,
  codexPath: string,
): string[] => {
  const tokens: string[] = []
  for (const target of ["claude", "cursor"] as const) {
    const entry = raw[target][discordServer]
    if (entry === undefined) continue
    if (
      isLauncherEntry(entry) &&
      isRecord(entry) &&
      Array.isArray(entry.args)
    ) {
      const [, flag, source, name] = entry.args
      if (
        entry.args.length !== 4 ||
        flag !== "--source" ||
        typeof source !== "string" ||
        !isAbsolute(source) ||
        resolve(source) !== resolve(codexPath) ||
        name !== discordServer
      ) {
        throw new Error(
          `The ${target} Discord MCP launcher uses a different source or server`,
        )
      }
      continue
    }
    if (
      !isRecord(entry) ||
      (classifyServer(entry) !== "stdio" && entry.url !== discordUrl)
    ) {
      throw new Error(
        `Review the independent ${target} Discord MCP entry before switching`,
      )
    }
    discordDefinition(entry, "shared", "")
    const token = discordToken(entry)
    if (token !== undefined) tokens.push(token)
  }
  return tokens
}

/** Replace Discord's explicit table and descendants without reserializing TOML. */
export const rewriteDiscordToml = (
  before: string,
  expected: TomlTable,
  entry: McpServer,
  sourceToken: string | undefined,
): string => {
  const tables = [
    ...before.matchAll(/^[\t ]*\[.*\][\t ]*(?:#.*)?\r?$/gm),
  ].flatMap(({ 0: line, index }) => {
    try {
      const { mcp_servers } = parse(line.trimEnd())
      return [
        {
          index,
          discord:
            isRecord(mcp_servers) && Object.hasOwn(mcp_servers, discordServer),
        },
      ]
    } catch {
      return []
    }
  })
  const newline = before.includes("\r\n") ? "\r\n" : "\n"
  const table = stringify({
    mcp_servers: { [discordServer]: entry },
  } as TomlTable).replace(/\n/g, newline)
  let next = ""
  let start = 0
  let written = false
  for (const [position, header] of tables.entries()) {
    if (!header.discord) continue
    const end = tables[position + 1]?.index ?? before.length
    const previousTable = before.slice(header.index, end).split(/(?<=\n)/)
    const trailing: string[] = []
    while (
      previousTable.length &&
      /^[\t ]*(?:#[^\r\n]*)?(?:\r?\n)?$/.test(previousTable.at(-1)!)
    ) {
      trailing.unshift(previousTable.pop()!)
    }
    next +=
      before.slice(start, header.index) +
      (written ? "" : table) +
      trailing.join("")
    start = end
    written = true
  }
  next += before.slice(start)
  if (!written) next += (next && !next.endsWith("\n") ? newline : "") + table
  let matching = false
  try {
    matching = sameEntry(parse(next), expected)
  } catch {
    /* Parser diagnostics can include credentials. */
  }
  if (!matching) {
    throw new Error(
      "Move the Discord MCP entry to its own TOML table before switching; no configuration written",
    )
  }
  if (sourceToken && next.includes(sourceToken)) {
    throw new Error(
      "The Codex config has another copy of DISCORD_TOKEN; remove it before switching",
    )
  }
  return next
}

/** Atomically update only the user-scope Discord entry without Claude CLI backups. */
export const writeDiscordClaude = async (
  path: string,
  before: string,
  entry: McpServer,
): Promise<void> => {
  const verify = async () => {
    const current = await readJsonObject(path)
    if (current.text !== before)
      throw new Error("Claude state changed during Discord migration; rerun it")
    return current
  }
  const { config } = await verify()
  const mcpServers = config.mcpServers ?? {}
  if (!isRecord(mcpServers))
    throw new Error("Claude mcpServers must be an object")
  const next = {
    ...config,
    mcpServers: { ...mcpServers, [discordServer]: entry },
  }
  await writePrivateFile(
    path,
    `${JSON.stringify(next, null, 2)}\n`,
    async () => {
      await verify()
    },
  )
}

const helperCommand = async (paths: DiscordPaths): Promise<string[]> => {
  try {
    await access(paths.helper, constants.X_OK)
    return [paths.helper]
  } catch {
    return [
      paths.bun,
      "--no-env-file",
      "x",
      "--silent",
      "--package",
      "@uniquedivine/encrypt-secrets@0.1.0",
      "encrypt-secrets",
    ]
  }
}

const readToken = async (paths: DiscordPaths): Promise<string | undefined> => {
  // Bash command substitution gives the Rust helper a FIFO. Bun's native
  // subprocess pipes can be sockets, which the helper deliberately refuses.
  const child = Bun.spawn(
    [
      "bash",
      "-c",
      'value=$("$@") || exit; printf "%s" "$value"',
      "discord-secret",
      ...(await helperCommand(paths)),
      "--store",
      paths.store,
      "get",
      secretName,
    ],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  )
  const [status, value, error] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  if (status === 0 && value.length && !/\s|\0/.test(value)) return value
  if (
    status !== 0 &&
    error.trimEnd().split("\n").at(-1) ===
      "encrypt-secrets: encrypted entry does not exist"
  )
    return undefined
  throw new Error("Unable to read the encrypted Discord MCP token")
}

/** The Discord MCP release that the launcher and migration run. */
export const discordPin = async (): Promise<string> => {
  const pin = (
    await Bun.file(join(import.meta.dir, "discord-pin.txt")).text()
  ).trim()
  if (!/^(latest|\d+\.\d+\.\d+(?:-[\w.]+)?)$/.test(pin))
    throw new Error("mcp/discord-pin.txt must hold latest or a version")
  return pin
}

const migratedLine = "Migrated the existing Discord login into the encrypted profile."

/**
 * Start the pinned Discord MCP once with the legacy token. Release 2.0 and
 * later verify the token with Discord and store it in the encrypted profile
 * before they connect, so the sync never writes the secret itself. stdin
 * closes at once, which shuts the server down after the import.
 */
export const migrateLegacyToken = async (
  paths: DiscordPaths,
  token: string,
  version: string,
  timeoutMs = 120_000,
): Promise<void> => {
  const child = Bun.spawn(
    [
      paths.bun,
      "--no-env-file",
      "x",
      "--bun",
      `@uniquedivine/mcp-discord@${version}`,
      "--transport",
      "stdio",
    ],
    {
      cwd: "/",
      env: {
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        BOKU_HOME: paths.bokuHome,
        DISCORD_TOKEN: token,
      },
      stdin: "pipe",
      stdout: "ignore",
      stderr: "pipe",
    },
  )
  child.stdin.end()
  const timer = setTimeout(() => child.kill(), timeoutMs)
  const [status, error] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ]).finally(() => clearTimeout(timer))
  if (error.includes(migratedLine)) return
  // Server output should never hold the token; redact it in case it does.
  const reason = error
    .replaceAll(token, "<redacted>")
    .trimEnd()
    .split("\n")
    .filter((line) => line.startsWith("[error]"))
    .at(-1)
  throw new Error(
    `Discord MCP did not migrate the legacy bot token (exit ${status})${reason ? `: ${reason}` : ""}`,
  )
}

export const prepareDiscordCredential = async (
  paths: DiscordPaths,
  sourceToken: string | undefined,
  clientTokens: string[],
  codexInherits = false,
  migrate: (token: string) => Promise<void> = async (token) =>
    migrateLegacyToken(paths, token, await discordPin()),
): Promise<void> => {
  for (const executable of [paths.bun, paths.launcher]) {
    try {
      await access(executable, constants.X_OK)
    } catch {
      throw new Error(`Required executable is missing: ${executable}`)
    }
  }
  const marker = Bun.file(paths.marker)
  const location = `${paths.bokuHome}\n`
  if ((await marker.exists()) && (await marker.text()) !== location) {
    throw new Error(
      "The configured Discord MCP store uses a different BOKU_HOME",
    )
  }
  const legacy = [...new Set([sourceToken, ...clientTokens])].filter(
    (value) => value !== undefined,
  )
  if (legacy.length > 1) {
    throw new Error("Discord MCP clients have different legacy bot tokens")
  }
  let stored = await readToken(paths)
  if (stored === undefined && codexInherits && sourceToken === undefined) {
    // The inherited token may be a different bot from a client's copy.
    throw new Error(
      "Codex reads DISCORD_TOKEN from its environment; put the token in the Codex entry or run mcp-discord --setup before switching",
    )
  }
  if (stored === undefined && legacy[0] !== undefined) {
    await migrate(legacy[0])
    stored = await readToken(paths)
  }
  if (stored === undefined) {
    throw new Error(
      "No encrypted Discord MCP token; run mcp-discord --setup to enroll a bot",
    )
  }
  if (sourceToken !== undefined && stored !== sourceToken) {
    throw new Error("The encrypted Discord token differs from the Codex token")
  }
  if (clientTokens.some((value) => value !== stored)) {
    throw new Error("A direct Discord MCP client has a different bot token")
  }
  await writePrivateFile(paths.marker, location)
}

/** Hold a host-local lock until sync closes the child's stdin pipe. */
export const lockDiscord = async (
  paths: DiscordPaths,
): Promise<() => Promise<void>> => {
  const directory = dirname(paths.marker)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const child = Bun.spawn(
    [
      "flock",
      "--nonblock",
      join(directory, "migration.lock"),
      "sh",
      "-c",
      "printf x; cat >/dev/null",
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "ignore" },
  )
  const reader = child.stdout.getReader()
  const { done } = await reader.read()
  reader.releaseLock()
  if (done) {
    child.stdin.end()
    await child.exited
    throw new Error(
      "Unable to lock Discord MCP migration; check for another running migration",
    )
  }
  return async () => {
    child.stdin.end()
    await child.exited
  }
}

const systemctl = async (...args: string[]): Promise<boolean> => {
  try {
    const child = Bun.spawn(["systemctl", "--user", ...args], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    return (await child.exited) === 0
  } catch {
    // No systemctl binary.
    return false
  }
}

const invocationId = async (): Promise<string | undefined> => {
  const child = Bun.spawn(
    ["systemctl", "--user", "show", "-p", "InvocationID", "--value", unit],
    { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
  )
  const [status, output] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ])
  const value = output.trim()
  if (status === 0 && /^[0-9a-f]{32}$/.test(value) && /[1-9a-f]/.test(value))
    return value
  return undefined
}

const healthy = async (): Promise<boolean> => {
  if (!(await systemctl("is-active", "--quiet", unit))) return false
  const expectedInvocation = await invocationId()
  if (!expectedInvocation) return false
  let response: Response
  try {
    response = await fetch(healthUrl, {
      redirect: "error",
      signal: AbortSignal.timeout(1_000),
    })
    await response.body?.cancel()
  } catch {
    return false
  }
  if (response.status !== 200) return false
  if (
    response.headers.get("X-Discord-MCP-Invocation-ID") !== expectedInvocation
  ) {
    throw new Error(
      `Discord MCP returned readiness from a different invocation at ${healthUrl}`,
    )
  }
  return (
    (await invocationId()) === expectedInvocation &&
    (await systemctl("is-active", "--quiet", unit))
  )
}

export const startDiscord = async (): Promise<void> => {
  if (
    !(await systemctl("daemon-reload")) ||
    !(await systemctl("start", unit))
  ) {
    throw new Error(
      `Unable to start ${unit}; check systemctl --user status ${unit}`,
    )
  }
  const deadline = Date.now() + 30_000
  do {
    if (await healthy()) {
      if (!(await systemctl("enable", unit))) {
        throw new Error(`Unable to enable ${unit}`)
      }
      return
    }
    await Bun.sleep(500)
  } while (Date.now() < deadline)
  throw new Error(
    `Discord MCP is not ready at ${healthUrl}; check journalctl --user -u ${unit}`,
  )
}

/** Records a shared-service stop that failed, so a retry tries again. */
export const discordStopPendingPath = (
  env: NodeJS.ProcessEnv = process.env,
): string => join(env.HOME ?? "", ".config/mcp-discord/stop-pending")

/** The unit's LoadState, or undefined when the user manager is unreachable. */
export const discordLoadState = async (): Promise<string | undefined> => {
  let child
  try {
    child = Bun.spawn(
      ["systemctl", "--user", "show", "-p", "LoadState", "--value", unit],
      { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
    )
  } catch {
    // No systemctl binary.
    return undefined
  }
  const [status, output] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ])
  return status === 0 ? output.trim() : undefined
}

/**
 * Stop the shared service. A machine that never installed it has none:
 * systemd reports the unit not found. Without a reachable user manager or
 * a `systemctl` binary, the stop is skipped unless Codex was on the shared
 * URL or an earlier stop failed; then it fails and stays owed.
 */
/**
 * Record that the shared service must be stopped. A stdio switch away from
 * the shared URL calls it before writing any config, so a failure at any
 * later step leaves the stop owed.
 */
export const markDiscordStopOwed = async (): Promise<void> => {
  const pending = discordStopPendingPath()
  await mkdir(dirname(pending), { recursive: true })
  await Bun.write(pending, "")
}

export const stopDiscord = async ({ wasShared = false } = {}): Promise<
  void
> => {
  const pending = Bun.file(discordStopPendingPath())
  const owed = wasShared || (await pending.exists())
  const fail = async (message: string): Promise<never> => {
    await markDiscordStopOwed()
    throw new Error(message)
  }
  const state = await discordLoadState()
  if (state === undefined) {
    if (!owed) return
    await fail(
      `The systemd user manager is unreachable, so ${unit} can't be stopped; retry the stdio switch`,
    )
  }
  if (state !== "not-found" && !(await systemctl("disable", "--now", unit))) {
    await fail(`Unable to disable ${unit}; retry the stdio switch`)
  }
  await pending.delete().catch(() => undefined)
}

if (import.meta.main) {
  try {
    const servers = await readCodexMcpServers(codexConfigPath())
    if (servers[discordServer]?.url === discordUrl) {
      if (!(await healthy())) {
        throw new Error(
          `Discord MCP is not ready at ${healthUrl}; check systemctl --user status ${unit}`,
        )
      }
      console.log(`Discord MCP is ready at ${discordUrl}`)
    }
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : "Discord MCP health check failed",
    )
    process.exitCode = 1
  }
}
