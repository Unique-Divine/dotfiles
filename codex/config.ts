import { mkdir, rename, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { Command } from "commander"
import { parse, stringify, type TomlTable } from "smol-toml"

import { changedKeyPaths, formatKeyChanges } from "../configDiff.ts"

/**
 * Portable Codex defaults maintained by this dotfiles repository.
 *
 * See https://developers.openai.com/codex/config-reference for the available
 * configuration fields. Only the Codex footer is managed here. Other MCP
 * servers, project trust and onboarding state stay local.
 */
export const dotfileConfig = {
  personality: "pragmatic",
  approvals_reviewer: "user",
  model: "gpt-6.2-sol",
  model_reasoning_effort: "medium",
  approval_policy: "never",
  sandbox_mode: "danger-full-access",
  features: {
    memories: true,
  },
  mcp_servers: {
    "codex-footer": {
      command: process.execPath,
      args: ["--config=/dev/null", resolve(import.meta.dir, "statusline.ts")],
    },
  },
  tui: {
    status_line_provider: { server: "codex-footer", tool: "statusline" },
    // [ADR07](../adr/07-unified-ai-cli-keybindings.md#codex)
    vim_mode_default: true,
    keymap: {
      chat: { interrupt_turn: [] },
      global: { copy: [] }, // /copy stays available.
      list: { cancel: ["esc", "ctrl-o"] },
    },
    // Use the normal terminal screen so Herdr copy mode can scroll chat output.
    alternate_screen: "never",
    // Keep rendered output enabled by default. Toggle raw scrollback during a
    // session with `/raw` or Alt-R when terminal-native selection is needed.
    raw_output_mode: false,
    status_line: [
      "current-dir",
      "model-with-reasoning",
      "git-branch",
      "context-used",
    ],
    status_line_use_colors: true,
  },
} satisfies TomlTable

const userOwnedConfigKeys = new Set(["model", "model_reasoning_effort"])

export const runtimeConfigPath = (
  env: NodeJS.ProcessEnv = process.env,
): string => {
  const home = env.HOME

  if (!home) {
    throw new Error("HOME is not set")
  }

  return resolve(home, ".codex/config.toml")
}

const isTomlTable = (value: unknown): value is TomlTable =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const parseTomlTable = (toml: string, path: string): TomlTable => {
  const parsed = parse(toml) as unknown

  if (!isTomlTable(parsed)) {
    throw new Error(`${path} must contain a TOML table`)
  }

  return parsed
}

const mergeTables = (runtime: TomlTable, owned: TomlTable): TomlTable => {
  const merged: TomlTable = { ...runtime }

  for (const [key, value] of Object.entries(owned)) {
    const existing = merged[key]

    // Replace both footer tables in full. Old URL or plugin fields conflict
    // with the local stdio server and its provider selection.
    const replace = key === "codex-footer" || key === "status_line_provider"
    if (!replace && isTomlTable(existing) && isTomlTable(value)) {
      merged[key] = mergeTables(existing, value)
      continue
    }

    merged[key] = value
  }

  return merged
}

// Codex checks global actions against list and approval shortcuts. Avoid a
// second meaning for Ctrl+O over a personal binding in these contexts.
// [ADR07](../adr/07-unified-ai-cli-keybindings.md#codex)
function checkListCancel(keymap: TomlTable) {
  for (const context of ["global", "list", "approval"]) {
    const actions = keymap[context]
    if (!isTomlTable(actions)) continue
    for (const [action, keys] of Object.entries(actions)) {
      if (context === "list" && action === "cancel") continue
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        if (typeof key === "string" && /^(ctrl|control)[+-]o(\s|$)/i.test(key.trim())) {
          throw new Error(`Ctrl+O conflicts with tui.keymap.${context}.${action}`)
        }
      }
    }
  }
}

export const mergeRuntimeConfig = (
  runtimeConfig: TomlTable,
  config: TomlTable = dotfileConfig,
): TomlTable => {
  const cleanedRuntimeConfig = { ...runtimeConfig }
  // Project trust belongs under projects.<path>; remove the old top-level key.
  delete cleanedRuntimeConfig.trust_level

  const managedConfig = { ...config }
  for (const key of userOwnedConfigKeys) {
    if (key in cleanedRuntimeConfig) delete managedConfig[key]
  }

  const merged = mergeTables(cleanedRuntimeConfig, managedConfig)
  const tui = merged.tui
  if (isTomlTable(tui) && isTomlTable(tui.keymap) &&
      isTomlTable(tui.keymap.list) && Array.isArray(tui.keymap.list.cancel) &&
      tui.keymap.list.cancel.some(key => key === "ctrl-o")) {
    checkListCancel(tui.keymap)
  }
  return merged
}

const schemaDirective =
  "#:schema https://developers.openai.com/codex/config-schema.json"

/** Canonical on-disk format, including the schema directive used by health. */
export const serialize = (config: TomlTable): string =>
  `${schemaDirective}\n${stringify(config)}\n`

const readRuntimeConfig = async (
  path: string,
): Promise<{ config: TomlTable; text: string }> => {
  const file = Bun.file(path)

  if (!(await file.exists())) {
    return { config: {}, text: "" }
  }

  const text = await file.text()

  if (text.trim() === "") {
    return { config: {}, text }
  }

  return { config: parseTomlTable(text, path), text }
}

export interface ApplyOptions {
  runtimePath?: string
  dryRun?: boolean
  quiet?: boolean
}

export const applyConfig = async ({
  runtimePath = runtimeConfigPath(),
  dryRun = false,
  quiet = false,
}: ApplyOptions = {}): Promise<boolean> => {
  const { config: runtimeConfig, text: beforeText } =
    await readRuntimeConfig(runtimePath)
  const nextConfig = mergeRuntimeConfig(runtimeConfig, dotfileConfig)
  const currentText = serialize(runtimeConfig)
  const afterText = serialize(nextConfig)
  const hasSchemaDirective = beforeText.startsWith(`${schemaDirective}\n`)
  const nextText =
    currentText === afterText && !hasSchemaDirective
      ? `${schemaDirective}\n${beforeText}`
      : afterText

  if (currentText === afterText && hasSchemaDirective) {
    if (!quiet) {
      console.log(`Codex runtime config is already current: ${runtimePath}`)
    }

    return false
  }

  if (!quiet) {
    console.log(`Codex runtime config differs: ${runtimePath}`)
    // The runtime file holds MCP tokens, so report key paths, not values.
    process.stdout.write(
      formatKeyChanges(changedKeyPaths(runtimeConfig, nextConfig)),
    )
  }

  if (!dryRun) {
    await mkdir(dirname(runtimePath), { recursive: true })
    const tmpPath = `${runtimePath}.${process.pid}.tmp`
    await writeFile(tmpPath, nextText, { mode: 0o600 })
    await rename(tmpPath, runtimePath)
  }

  return true
}

interface ConfigOptions {
  check?: boolean
  dryRun?: boolean
  print?: boolean
  quiet?: boolean
  run?: boolean
}

const runConfig = async (options: ConfigOptions): Promise<void> => {
  const runtimePath = runtimeConfigPath()
  const { config: runtimeConfig } = await readRuntimeConfig(runtimePath)
  const nextConfig = mergeRuntimeConfig(runtimeConfig, dotfileConfig)

  if (options.print) {
    process.stdout.write(serialize(nextConfig))
    return
  }

  const changed = await applyConfig({
    runtimePath,
    dryRun: !options.run || options.dryRun || options.check,
    quiet: options.quiet,
  })

  if (options.check && changed) {
    process.exitCode = 1
  }
}

export const createProgram = (): Command => {
  const program = new Command()

  program
    .name("codex-config")
    .description(
      "Generate ~/.codex/config.toml while preserving local Codex state.",
    )
    .option("--run", "write the runtime config if it differs")
    .option("--dry-run", "print the diff without writing")
    .option("--check", "exit with code 1 if the runtime config would change")
    .option(
      "--print",
      "print the generated runtime config TOML, including secrets",
    )
    .option("--quiet", "suppress normal output with --run")
    .action(async (options: ConfigOptions) => {
      const hasAction =
        options.run || options.dryRun || options.check || options.print

      if (!hasAction) {
        program.outputHelp()
        return
      }

      await runConfig(options)
    })

  return program
}

if (import.meta.main) {
  await createProgram().parseAsync()
}
