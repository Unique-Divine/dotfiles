import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { Command } from "commander"

import { changedKeyPaths, formatKeyChanges } from "../configDiff.ts"

export const settings = {
  editorMode: "vim",
  vimInsertFirst: true,
  agentMode: "accept-edits",
  toolPermission: "always-proceed",
  artifactReviewPolicy: "always-proceed",
  enableTerminalSandbox: false,
  altScreenMode: "never",
  colorScheme: "terminal",
  statusLine: {
    type: "command",
    command: [process.execPath, join(import.meta.dir, "statusline.ts")]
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

export async function applyConfig(options: Options) {
  const path = join(homedir(), ".gemini/antigravity-cli/settings.json")
  const current = await readSettings(path)
  const next = { ...current, ...settings }
  const changes = changedKeyPaths(current, next)
  if (!changes.length) return false
  if (!options.quiet) console.log(formatKeyChanges(changes))
  if (options.run && !options.dryRun && !options.check) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const temp = `${path}.${crypto.randomUUID()}.tmp`
    try {
      await writeFile(temp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600, flag: "wx" })
      await rename(temp, path)
    } finally {
      await rm(temp, { force: true })
    }
  }
  return true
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
