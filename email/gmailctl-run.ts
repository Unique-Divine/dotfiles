/**
 * Run gmailctl with its filters built from TypeScript and its secrets kept
 * encrypted. gmailctl only reads plain files, so they exist in an in-memory
 * folder while it runs and are deleted when it exits.
 *
 * Usage: just gmailctl work|personal COMMAND [ARGS]
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

import { buildConfig } from "./gmailctl.ts"
import {
  CLIENT_ENTRY,
  gmailctlTokenEntry,
  gmailSecrets,
  type SecretStore,
} from "./secrets.ts"

export interface RunOptions {
  /** Private TypeScript filter config. */
  source: string
  /** Secret store entry for this mailbox's gmailctl sign-in. */
  tokenEntry: string
  args: string[]
  store: SecretStore
  /** In-memory parent folder for the temporary files. */
  runtimeDir: string
  binary?: string
}

/** Delete folders whose process is gone, left by a crash. */
async function removeLeftovers(root: string): Promise<void> {
  for (const name of await readdir(root)) {
    try {
      process.kill(Number.parseInt(name, 10), 0)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ESRCH") {
        await rm(join(root, name), { recursive: true, force: true })
      }
    }
  }
}

/** Run gmailctl and return its exit code. */
export async function runGmailctl(options: RunOptions): Promise<number> {
  const { args, store, tokenEntry } = options
  const command = args.find((arg) => !arg.startsWith("-"))
  if (command === "edit") {
    throw new Error(`edit ${options.source} instead; gmailctl edit is lost`)
  }
  if (args.some((arg) => arg === "--config" || arg.startsWith("--config="))) {
    throw new Error("--config is set by this launcher")
  }
  const client = await store.get(CLIENT_ENTRY)
  if (client === null && command !== "test") {
    throw new Error(
      "no Google credentials saved; run `just gmail-import-client FILE`",
    )
  }
  const token = await store.get(tokenEntry)

  const root = join(options.runtimeDir, "ud-gmailctl")
  await mkdir(root, { recursive: true, mode: 0o700 })
  await removeLeftovers(root)
  const dir = await mkdtemp(join(root, `${process.pid}-`))
  const tokenFile = join(dir, "token.json")
  let child: Bun.Subprocess | undefined
  // Ctrl+C reaches gmailctl through the terminal. Staying alive here is what
  // lets the folder be deleted.
  const onInterrupt = () => {}
  const onStop = () => child?.kill()
  process.on("SIGINT", onInterrupt)
  process.on("SIGTERM", onStop)
  process.on("SIGHUP", onStop)
  try {
    await buildConfig(options.source, join(dir, "config.jsonnet"))
    const mode = 0o600
    if (client !== null) {
      await writeFile(join(dir, "credentials.json"), client, { mode })
    }
    if (token !== null) await writeFile(tokenFile, token, { mode })
    child = Bun.spawn([options.binary ?? "gmailctl", "--config", dir, ...args], {
      stdio: ["inherit", "inherit", "inherit"],
    })
    const code = await child.exited
    const saved = await readFile(tokenFile, "utf8").catch(() => null)
    if (saved && saved !== token) await store.put(tokenEntry, saved)
    return code
  } finally {
    await rm(dir, { recursive: true, force: true })
    process.off("SIGINT", onInterrupt)
    process.off("SIGTERM", onStop)
    process.off("SIGHUP", onStop)
  }
}

if (import.meta.main) {
  const [mailbox, ...args] = process.argv.slice(2)
  const configs: Record<string, string> = {
    work: "gmailctl-nibi.ts",
    personal: "gmailctl-ud.ts",
  }
  const config = configs[mailbox ?? ""]
  if (!config || args.length === 0) {
    console.error("usage: just gmailctl work|personal COMMAND [ARGS]")
    process.exit(2)
  }
  try {
    const runtimeDir = process.env.XDG_RUNTIME_DIR
    if (!runtimeDir) throw new Error("XDG_RUNTIME_DIR is not set")
    const boku = process.env.BOKU || join(homedir(), "boku")
    process.exitCode = await runGmailctl({
      source: join(boku, "priv-skills/ud/email", config),
      tokenEntry: gmailctlTokenEntry(mailbox!),
      args,
      store: gmailSecrets(),
      runtimeDir,
    })
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  }
}
