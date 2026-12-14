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
import { bash } from "@uniquedivine/bash"

type ManagedLink = {
  destinationRelative: string
  sourceRelative: string
}

const dotfilesRoot = resolve(import.meta.dir, "..")
const manifestPath = join(dotfilesRoot, "zsh", "managed-links.txt")
const temporaryHomes: string[] = []

const shellQuote = (value: string) => `'${value.replaceAll("'", "'\"'\"'")}'`

const readManagedLinks = async (): Promise<ManagedLink[]> => {
  const manifest = await readFile(manifestPath, "utf8")
  return manifest
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .flatMap((line) => {
      const [sourceRelative, destinationRelative, scope] = line.split(" ")
      if (!/^[^\s]+ [^\s]+( native-linux)?$/.test(line)) {
        throw new Error(`Invalid managed-links entry: ${line}`)
      }
      return scope ? [] : [{ destinationRelative, sourceRelative }]
    })
}

const runSync = async (
  home: string,
  overrides: Record<string, string> = {},
): Promise<string> => {
  const scriptPath = join(dotfilesRoot, "symlinks.sh")
  const env = {
    DOTFILES: dotfilesRoot,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    ...overrides,
  }
  const assignments = Object.entries(env)
    .map(([key, value]) => `${key}=${shellQuote(value)}`)
    .join(" ")
  const output = await bash(`${assignments} bash ${shellQuote(scriptPath)}`)
  expect(output.exitCode).toBe(0)
  expect(output.stderr).toBeEmpty()
  return output.stdout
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

describe("symlinks.sh", () => {
  test("creates, preserves, and repairs every managed link", async () => {
    const home = await mkdtemp(join(tmpdir(), "dotfiles-links-"))
    temporaryHomes.push(home)
    const links = await readManagedLinks()

    await runSync(home)
    await expectManagedLinks(home, links)

    await runSync(home)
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

    await runSync(home)
    await expectManagedLinks(home, links)
  })

  describe("Ghostty on native Linux", () => {
    const ghosttySource = join(dotfilesRoot, "linux", "ghostty", "config.ghostty")

    const platform = async (home: string, kernel: "Linux" | "Darwin") => {
      const tools = join(home, "tools")
      const versionFile = join(home, "proc-version")
      await mkdir(tools)
      await writeFile(join(tools, "uname"), `#!/bin/sh\necho ${kernel}\n`, {
        mode: 0o755,
      })
      await writeFile(versionFile, `test ${kernel} kernel\n`)
      return {
        PATH: `${tools}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        PROC_VERSION: versionFile,
        WSL_DISTRO_NAME: "",
      }
    }

    test("uses XDG config and saves the previous file only once", async () => {
      const home = await newHome()
      const configHome = join(home, "custom config")
      const destination = join(configHome, "ghostty", "config.ghostty")
      const env = {
        ...(await platform(home, "Linux")),
        XDG_CONFIG_HOME: configHome,
      }
      await mkdir(join(configHome, "ghostty"), { recursive: true })
      await writeFile(destination, "my original config\n")

      await runSync(home, env)
      expect(await readlink(destination)).toBe(ghosttySource)
      expect(await readFile(`${destination}.~1~`, "utf8")).toBe(
        "my original config\n",
      )

      await runSync(home, env)
      await expect(lstat(`${destination}.~2~`)).rejects.toMatchObject({
        code: "ENOENT",
      })
      await expect(lstat(join(home, ".config", "ghostty"))).rejects.toMatchObject({
        code: "ENOENT",
      })
    })

    for (const [kernel, distro] of [["Linux", "Ubuntu"], ["Darwin", ""]] as const) {
      test(`leaves Ghostty alone on ${distro ? "WSL" : kernel}`, async () => {
        const home = await newHome()
        const destination = join(home, ".config", "ghostty", "config.ghostty")
        await mkdir(join(destination, ".."), { recursive: true })
        await writeFile(destination, "my original config\n")

        await runSync(home, {
          ...(await platform(home, kernel)),
          WSL_DISTRO_NAME: distro,
        })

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

      const stdout = await runSync(home)
      await expect(lstat(path)).rejects.toMatchObject({ code: "ENOENT" })
      expect(stdout).toContain(`removed retired link: ${path}`)

      expect(await runSync(home)).not.toContain("removed retired link")
    })

    test("keeps a link that points elsewhere", async () => {
      const home = await newHome()
      const path = await placeAt(home)
      const other = join(home, "my-runs")
      await writeFile(other, "#!/bin/sh\n")
      await symlink(other, path)

      expect(await runSync(home)).not.toContain("removed retired link")
      expect(await readlink(path)).toBe(other)
    })

    test("keeps a regular file", async () => {
      const home = await newHome()
      const path = await placeAt(home)
      await writeFile(path, "mine\n")

      expect(await runSync(home)).not.toContain("removed retired link")
      expect(await readFile(path, "utf8")).toBe("mine\n")
    })
  })
})
