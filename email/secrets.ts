/**
 * Gmail secrets, encrypted in `$BOKU_HOME/gmail/secrets` by the
 * `encrypt-secrets` executable. Values never touch the disk in plain text
 * and never appear in errors.
 *
 * Usage:
 *   bun run email/secrets.ts import-client credentials.json
 */
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

/** The Google OAuth client: the `credentials.json` Google Cloud downloads. */
export const CLIENT_ENTRY = "oauth-client"

/** An `encrypt-secrets` entry name cannot hold `@`. */
const accountEntry = (prefix: string, email: string): string =>
  `${prefix}.${email.toLowerCase().replace("@", "_at_")}`

/** Sign-in for the mail archive and labeling (`gmail.modify`). */
export const mailTokenEntry = (email: string): string =>
  accountEntry("mail-token", email)

/** Sign-in for gmailctl (filters and labels only). */
export const gmailctlTokenEntry = (email: string): string =>
  accountEntry("gmailctl-token", email)

export interface SecretStore {
  /** The value, or null when the entry does not exist. */
  get(name: string): Promise<string | null>
  put(name: string, value: string): Promise<void>
}

export function gmailSecretsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.BOKU_HOME || join(homedir(), ".boku"), "gmail/secrets")
}

const MISSING = "encrypt-secrets: encrypted entry does not exist"

export function gmailSecrets(
  dir: string = gmailSecretsDir(),
  helper: string = join(homedir(), ".local/bin/encrypt-secrets"),
): SecretStore {
  // Bash gives the helper real pipes. Bun's own can be sockets, which the
  // helper refuses.
  const run = async (script: string, args: string[], input?: string) => {
    const child = Bun.spawn(
      ["bash", "-c", `set -o pipefail; ${script}`, "gmail-secret"].concat(
        helper,
        "--store",
        dir,
        args,
      ),
      {
        stdin: input === undefined ? "ignore" : new Blob([input]),
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [code, out, err] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    return { code, out, err: err.trim() }
  }
  return {
    async get(name) {
      const { code, out, err } = await run('"$@" | cat', ["get", name])
      if (code === 0) return out
      if (err === MISSING) return null
      throw new Error(`cannot read Gmail secret ${name}: ${err}`)
    },
    async put(name, value) {
      const { code, err } = await run('cat | "$@"', ["put", name], value)
      if (code !== 0) throw new Error(`cannot save Gmail secret ${name}: ${err}`)
    },
  }
}

if (import.meta.main) {
  const [command, path] = process.argv.slice(2)
  if (command !== "import-client" || !path) {
    console.error("usage: bun run email/secrets.ts import-client FILE")
    process.exit(2)
  }
  try {
    const text = await readFile(path, "utf8")
    let client: { client_id?: unknown; client_secret?: unknown } | undefined
    try {
      client = JSON.parse(text).installed
    } catch {
      // A JSON parse error can quote the file, so it is not shown.
    }
    if (!client?.client_id || !client.client_secret) {
      throw new Error(`${path} is not a Google Desktop app credentials file`)
    }
    const store = gmailSecrets()
    await store.put(CLIENT_ENTRY, text)
    if ((await store.get(CLIENT_ENTRY)) !== text) {
      throw new Error("the saved credentials do not match the file")
    }
    console.log(`Saved encrypted in ${gmailSecretsDir()}. Delete ${path}.`)
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  }
}
