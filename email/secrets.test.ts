import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

import { runGmailctl, type RunOptions } from "./gmailctl-run.ts"
import {
  CLIENT_ENTRY,
  gmailctlTokenEntry,
  gmailSecrets,
  gmailSecretsDir,
  mailTokenEntry,
  type SecretStore,
} from "./secrets.ts"

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "gmail-secrets-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

test("the store follows BOKU_HOME", () => {
  expect(gmailSecretsDir({ BOKU_HOME: "/b" })).toBe("/b/gmail/secrets")
  expect(gmailSecretsDir({})).toBe(join(homedir(), ".boku/gmail/secrets"))
})

const helper = join(homedir(), ".local/bin/encrypt-secrets")
describe.skipIf(!existsSync(helper))("encrypted store", () => {
  test("round trips, encrypts on disk, and reports missing as null", async () => {
    const store = gmailSecrets(join(root, "s"), helper)
    const name = mailTokenEntry("Reader@example.org")
    expect(await store.get(name)).toBeNull()
    const value = '{"refreshToken":"fixture-secret"}\n'
    await store.put(name, value)
    expect(await store.get(name)).toBe(value)
    for (const file of await readdir(join(root, "s"))) {
      const bytes = await readFile(join(root, "s", file))
      expect(bytes.includes("fixture-secret")).toBe(false)
    }
  })
  test("a damaged entry is an error, not a missing one", async () => {
    const store = gmailSecrets(join(root, "s"), helper)
    await store.put("a", "fixture-secret")
    await writeFile(join(root, "s", "store.key"), "bad")
    await expect(store.get("a")).rejects.toThrow("cannot read Gmail secret a")
  })
})

describe("gmailctl launcher", () => {
  const tokenEntry = gmailctlTokenEntry("work")
  const runs = () => readdir(join(root, "run/ud-gmailctl"))

  /** A fake gmailctl whose body sees its config folder as `$dir`. */
  async function setup(body: string, secrets: Record<string, string>) {
    const saved = new Map(Object.entries(secrets))
    const store: SecretStore = {
      get: async (name) => saved.get(name) ?? null,
      put: async (name, value) => void saved.set(name, value),
    }
    const binary = join(root, "gmailctl")
    await writeFile(binary, `#!/usr/bin/env bash\ndir=$2; out=${root}\n${body}\n`)
    await chmod(binary, 0o755)
    const source = join(root, "config.ts")
    await writeFile(source, 'export default { version: "v1alpha3", rules: [] }\n')
    await mkdir(join(root, "run"))
    const options: RunOptions = {
      source,
      tokenEntry,
      args: ["diff"],
      store,
      runtimeDir: join(root, "run"),
      binary,
    }
    return { saved, options }
  }

  test("gives gmailctl its files, then deletes them", async () => {
    const { options } = await setup(
      'ls "$dir" > "$out/files"; stat -c %a "$dir" "$dir/token.json" > "$out/modes"; echo "$3" > "$out/args"',
      { [CLIENT_ENTRY]: "client", [tokenEntry]: "token" },
    )
    expect(await runGmailctl(options)).toBe(0)
    expect(await readFile(join(root, "files"), "utf8")).toBe(
      "config.jsonnet\ncredentials.json\ntoken.json\n",
    )
    expect(await readFile(join(root, "modes"), "utf8")).toBe("700\n600\n")
    expect(await readFile(join(root, "args"), "utf8")).toBe("diff\n")
    expect(await runs()).toEqual([])
  })

  test("saves a new sign-in, and cleans up after a failure", async () => {
    const { saved, options } = await setup(
      'printf new > "$dir/token.json"; exit 3',
      { [CLIENT_ENTRY]: "client" },
    )
    expect(await runGmailctl({ ...options, args: ["init"] })).toBe(3)
    expect(saved.get(tokenEntry)).toBe("new")
    expect(await runs()).toEqual([])
  })

  test("removes a crashed run's folder but keeps a live one", async () => {
    const { options } = await setup("true", { [CLIENT_ENTRY]: "client" })
    const gone = Bun.spawnSync(["true"]).pid
    for (const pid of [gone, process.pid]) {
      await mkdir(join(root, `run/ud-gmailctl/${pid}-old`), { recursive: true })
    }
    await runGmailctl(options)
    expect(await runs()).toEqual([`${process.pid}-old`])
  })

  test("refuses edit, --config, and missing credentials", async () => {
    const { options } = await setup("true", {})
    const run = (args: string[]) => runGmailctl({ ...options, args })
    await expect(run(["edit"])).rejects.toThrow("edit is lost")
    await expect(run(["diff", "--config=/x"])).rejects.toThrow("--config")
    await expect(run(["diff"])).rejects.toThrow("no Google credentials saved")
    expect(await run(["test"])).toBe(0)
  })

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    test(`cleans up after ${signal}`, async () => {
      const { options } = await setup(
        'touch "$out/started"; exec sleep 20',
        {},
      )
      const script = `import { runGmailctl } from ${JSON.stringify(join(import.meta.dir, "gmailctl-run.ts"))}
        const store = { get: async () => "secret", put: async () => {} }
        await runGmailctl({ ...${JSON.stringify(options)}, store })`
      const file = join(root, "driver.ts")
      await writeFile(file, script)
      // setsid makes a process group, so Ctrl+C reaches both, as in a terminal.
      const driver = Bun.spawn(["setsid", process.execPath, file], {
        stdio: ["ignore", "ignore", "inherit"],
      })
      while (!existsSync(join(root, "started"))) await Bun.sleep(10)
      expect(await runs()).toHaveLength(1)
      process.kill(signal === "SIGINT" ? -driver.pid : driver.pid, signal)
      await driver.exited
      expect(await runs()).toEqual([])
    })
  }
})
