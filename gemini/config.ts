import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { Command } from "commander"

import { profileTarget } from "../aicli/keybindings.ts"
import { changedKeyPaths, formatKeyChanges } from "../configDiff.ts"

export const settings = {
  // [ADR07](../adr/07-unified-ai-cli-keybindings.md#antigravity-cli)
  editorMode: "vim",
  vimInsertFirst: true,
  // Change these four together. README.md, "Permissions and Planning", says why.
  agentMode: "auto",
  toolPermission: "always-proceed",
  artifactReviewPolicy: "always-proceed",
  enableTerminalSandbox: false,

  altScreenMode: "never",
  colorScheme: "terminal",
  statusLine: {
    type: "command",
    command: [process.execPath, "--config=/dev/null", join(import.meta.dir, "statusline.ts")]
      .map(path => Bun.$.escape(path)).join(" "),
  },
}

interface Options {
  run?: boolean
  dryRun?: boolean
  check?: boolean
  quiet?: boolean
}

async function readSettings(path: string): Promise<Record<string, unknown>> {
  let text
  try {
    text = await readFile(path, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {}
    throw error
  }
  try {
    const value = JSON.parse(text)
    if (value && typeof value === "object" && !Array.isArray(value)) return value
  } catch {
    // JSON parser messages can contain private settings.
  }
  throw new Error(`Expected a JSON object in ${path}. File left unchanged.`)
}

// [ADR07](../adr/07-unified-ai-cli-keybindings.md#antigravity-cli)
const keybindings = {
  "cli.escape": ["ctrl+o"],
  "view.toggle_trajectory": ["ctrl+t"],
  "cli.cycle_mode": ["shift+tab"],
}

export async function applyConfig(options: Options) {
  const dir = join(homedir(), ".gemini/antigravity-cli")
  const settingsPath = await profileTarget(join(dir, "settings.json"))
  const keysPath = await profileTarget(join(dir, "keybindings.json"), [settingsPath])
  const files = [
    { path: settingsPath, owned: settings },
    { path: keysPath, owned: keybindings },
  ]
  // Validate both files before writing either one.
  const current = await Promise.all(files.map(async ({ path, owned }) => {
    const before = await readSettings(path)
    if (path === keysPath && Object.values(before).some(value =>
      !Array.isArray(value) || value.some(key => typeof key !== "string")
    )) throw new Error(`Expected shortcut arrays in ${path}. File left unchanged.`)
    return { path, before, next: { ...before, ...owned } }
  }))
  let changed = false
  for (const { path, before, next } of current) {
    const changes = changedKeyPaths(before, next)
    if (!changes.length) continue
    changed = true
    if (!options.quiet) console.log(path, formatKeyChanges(changes))
    if (options.run && !options.dryRun && !options.check) {
      await writeConfig(path, next)
    }
  }
  return changed
}

async function writeConfig(path: string, next: Record<string, unknown>) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.${crypto.randomUUID()}.tmp`
  try {
    await writeFile(temp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600, flag: "wx" })
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

if (import.meta.main) {
  const program = new Command()
    .name("gemini-config")
    .description("Sync Antigravity CLI settings for agy.")
    .option("--run", "write managed settings")
    .option("--dry-run", "show changed keys without writing")
    .option("--check", "exit 1 if settings differ")
    .option("--quiet", "suppress changed keys")
    .action(async (options: Options) => {
      if (!options.run && !options.check && !options.dryRun) return program.outputHelp()
      const changed = await applyConfig(options)
      if (changed && options.check) process.exitCode = 1
    })
  await program.parseAsync()
}
