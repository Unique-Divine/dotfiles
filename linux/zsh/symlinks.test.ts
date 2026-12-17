import { afterEach, describe, expect, test } from "bun:test"
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import type { ManagedLinkLine, ManagedLinkOs } from "./symlinks.ts"

type ManagedLink = {
  destinationRelative: string
  sourceRelative: string
}

const dotfilesRoot = resolve(import.meta.dir, "../..")
const manifestPath = join(dotfilesRoot, "linux", "zsh", "managed-links.jsonl")
const temporaryHomes: string[] = []

const readManagedLinks = async (): Promise<ManagedLink[]> => {
  const manifest = await readFile(manifestPath, "utf8")
  return manifest
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as ManagedLinkLine)
    .filter((link) => !link.os)
    .map(({ src, dst }) => ({ sourceRelative: src, destinationRelative: dst }))
}

const runSync = (
  home: string,
  overrides: Record<string, string> = {},
  platform?: ManagedLinkOs,
): string => {
  const args = [
    process.execPath, "--no-install", join(dotfilesRoot, "linux/zsh/symlinks.ts"), "apply",
  ]
  if (platform) args.push("--os", platform)
  const output = Bun.spawnSync(args, {
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      WSL_DISTRO_NAME: "",
      PROC_VERSION: join(home, "missing-proc-version"),
      ...overrides,
    },
  })
  expect(output.exitCode).toBe(0)
  expect(output.stderr.toString()).toBeEmpty()
  return output.stdout.toString()
}

const newHome = async (): Promise<string> => {
  const home = await mkdtemp(join(tmpdir(), "dotfiles-links-"))
  temporaryHomes.push(home)
  return home
}

const expectManagedLinks = async (home: string, links: ManagedLink[]) => {
  for (const link of links) {
    const destination = join(home, link.destinationRelative)
    const source = join(dotfilesRoot, link.sourceRelative)
    expect(await realpath(destination)).toBe(await realpath(source))
  }
}

afterEach(async () => {
  await Promise.all(
    temporaryHomes
      .splice(0)
      .map((home) => rm(home, { force: true, recursive: true })),
  )
})

describe("symlinks.ts with the repo manifests", () => {
  test("creates, preserves, and repairs every managed link", async () => {
    const home = await mkdtemp(join(tmpdir(), "dotfiles-links-"))
    temporaryHomes.push(home)
    const links = await readManagedLinks()

    runSync(home)
    await expectManagedLinks(home, links)

    runSync(home)
    await expectManagedLinks(home, links)

    await expect(
      lstat(join(dotfilesRoot, "cursor", "hooks", "hooks")),
    ).rejects.toMatchObject({ code: "ENOENT" })

    const repairedLink = links.at(0)
    if (!repairedLink) throw new Error("Managed-links manifest is empty")

    const destination = join(home, repairedLink.destinationRelative)
    const wrongTarget = join(home, "wrong-target")
    await rm(destination, { force: true })
    await symlink(wrongTarget, destination)

    runSync(home)
    await expectManagedLinks(home, links)
  })

  test("installs the Codex update units under the native Linux XDG config directory", async () => {
    const home = await newHome()
    const configHome = join(home, "custom config")
    runSync(home, { XDG_CONFIG_HOME: configHome }, "linux/base")

    for (const unit of ["codex-update.service", "codex-update.timer"]) {
      const destination = join(configHome, "systemd", "user", unit)
      expect(await readlink(destination)).toBe(join(dotfilesRoot, "systemd", unit))
      await expect(lstat(join(home, ".config", "systemd", "user", unit)))
        .rejects.toMatchObject({ code: "ENOENT" })
    }
  })

  describe("Ghostty on native Linux", () => {
    const ghosttySource = join(dotfilesRoot, "linux", "ghostty", "config.ghostty")

    test("uses XDG config and saves the previous file only once", async () => {
      const home = await newHome()
      const configHome = join(home, "custom config")
      const destination = join(configHome, "ghostty", "config.ghostty")
      const env = {
        XDG_CONFIG_HOME: configHome,
      }
      await mkdir(join(configHome, "ghostty"), { recursive: true })
      await writeFile(destination, "my original config\n")

      runSync(home, env, process.platform === "linux" ? undefined : "linux/base")
      expect(await readlink(destination)).toBe(ghosttySource)
      expect(await readFile(`${destination}.~1~`, "utf8")).toBe(
        "my original config\n",
      )

      runSync(home, env, process.platform === "linux" ? undefined : "linux/base")
      await expect(lstat(`${destination}.~2~`)).rejects.toMatchObject({
        code: "ENOENT",
      })
      await expect(lstat(join(home, ".config", "ghostty"))).rejects.toMatchObject({
        code: "ENOENT",
      })
    })

    for (const signal of ["environment", "kernel"] as const) {
      test.skipIf(process.platform !== "linux")(`detects WSL via ${signal}`, async () => {
        const home = await newHome()
        const destination = join(home, ".config", "ghostty", "config.ghostty")
        await mkdir(join(destination, ".."), { recursive: true })
        await writeFile(destination, "my original config\n")
        const versionFile = join(home, "proc-version")
        await writeFile(versionFile, "Linux version test-MICROSOFT-WSL2\n")

        runSync(home, signal === "kernel"
          ? { PROC_VERSION: versionFile }
          : { WSL_DISTRO_NAME: "Ubuntu" })

        expect((await lstat(destination)).isFile()).toBe(true)
        expect(await readFile(destination, "utf8")).toBe("my original config\n")
      })
    }
  })

  describe("retires the old ud-runs plugin link", () => {
    const relative = join(".local", "share", "ud", "plugins", "ud-runs")
    const placeAt = async (home: string): Promise<string> => {
      const path = join(home, relative)
      await mkdir(join(path, ".."), { recursive: true })
      return path
    }

    test("removes a link that resolves to runlog/cli.ts", async () => {
      const home = await newHome()
      const path = await placeAt(home)
      await symlink(join(dotfilesRoot, "runlog", "cli.ts"), path)

      const stdout = runSync(home)
      await expect(lstat(path)).rejects.toMatchObject({ code: "ENOENT" })
      expect(stdout).toContain(`removed retired link: ${path}`)

      expect(runSync(home)).not.toContain("removed retired link")
    })

    test("keeps a link that points elsewhere", async () => {
      const home = await newHome()
      const path = await placeAt(home)
      const other = join(home, "my-runs")
      await writeFile(other, "#!/bin/sh\n")
      await symlink(other, path)

      expect(runSync(home)).not.toContain("removed retired link")
      expect(await readlink(path)).toBe(other)
    })

    test("keeps a regular file", async () => {
      const home = await newHome()
      const path = await placeAt(home)
      await writeFile(path, "mine\n")

      expect(runSync(home)).not.toContain("removed retired link")
      expect(await readFile(path, "utf8")).toBe("mine\n")
    })
  })
})
