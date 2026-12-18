import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"

const scriptPath = join(import.meta.dir, "skillsSync.ts")

interface SkillMetadata {
  ghRepo?: string
  private?: boolean
  repoDir?: string
}

const makeSkill = async (
  root: string,
  name: string,
  metadata?: SkillMetadata,
): Promise<void> => {
  const skillDir = join(root, name)
  await mkdir(skillDir, { recursive: true })
  const metadataLines = metadata
    ? [
        "metadata:",
        ...(metadata.private === undefined
          ? []
          : [`  private: ${metadata.private}`]),
        ...(metadata.ghRepo ? [`  gh-repo: ${metadata.ghRepo}`] : []),
        ...(metadata.repoDir ? [`  repo-dir: ${metadata.repoDir}`] : []),
      ]
    : []
  await writeFile(
    join(skillDir, "SKILL.md"),
    [
      "---",
      `name: ${name}`,
      `description: Test skill ${name}.`,
      ...metadataLines,
      "---",
      "",
      `# ${name}`,
      "",
    ].join("\n"),
  )
}

const runCommand = async (command: string[], cwd: string): Promise<void> => {
  const proc = Bun.spawn(command, {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  })
  const exitCode = await proc.exited
  if (exitCode !== 0) {
    throw new Error(await new Response(proc.stderr).text())
  }
}

const initializeRepository = async (
  repositoryDir: string,
  remote = "git@github.com:NibiruChain/sai-keeper.git",
): Promise<void> => {
  await mkdir(repositoryDir, { recursive: true })
  await runCommand(["git", "init", "--quiet"], repositoryDir)
  await runCommand(["git", "remote", "add", "origin", remote], repositoryDir)
}

const run = async (
  homeDir: string,
  repoDir: string,
  args: string[],
): Promise<{ exitCode: number; stdout: string; stderr: string }> => {
  const proc = Bun.spawn(["bun", scriptPath, ...args], {
    cwd: import.meta.dir,
    env: { ...process.env, DOTFILES_SYSTEM_ROOT: homeDir, HOME: homeDir, REPO: repoDir },
    stdout: "pipe",
    stderr: "pipe",
  })
  return {
    exitCode: await proc.exited,
    stdout: await new Response(proc.stdout).text(),
    stderr: await new Response(proc.stderr).text(),
  }
}

describe("skills-sync", () => {
  let root: string
  let homeDir: string
  let repoDir: string
  let publicDir: string
  let privateDir: string
  let keeperDir: string
  let keeperSkillsDir: string
  let keeperDiscoveryDir: string
  let cursorDir: string
  let codexDir: string
  let claudeDir: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "skills-links-test-"))
    homeDir = join(root, "home")
    repoDir = join(root, "repo")
    const bokuDir = join(repoDir, "boku")
    publicDir = join(bokuDir, "jiyuu/ai-skills")
    privateDir = join(bokuDir, "priv-skills")
    keeperDir = join(repoDir, "sai-keeper")
    keeperSkillsDir = join(keeperDir, "ai-skills")
    keeperDiscoveryDir = join(keeperDir, ".agents/skills")
    cursorDir = join(homeDir, ".cursor/skills")
    codexDir = join(homeDir, ".agents/skills")
    claudeDir = join(homeDir, ".claude/skills")

    await makeSkill(publicDir, "public-skill")
    await makeSkill(privateDir, "private-skill", { private: true })
    await makeSkill(privateDir, "keeper-skill", {
      ghRepo: "NibiruChain/sai-keeper",
      private: true,
    })
    await mkdir(join(privateDir, "keeper-skill", "references"))
    await writeFile(
      join(privateDir, "keeper-skill", "references", "workflow.md"),
      "Canonical workflow\n",
    )
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test("keeps installed Omarchy skills across repeated syncs", async () => {
    await mkdir(join(homeDir, "etc"), { recursive: true })
    await writeFile(join(homeDir, "etc/os-release"), "ID=omarchy\n")
    const systemSkills = join(homeDir, "usr/share/omarchy/default/agents/skills")
    await makeSkill(systemSkills, "omarchy")

    expect((await run(homeDir, repoDir, ["--run"])).exitCode).toBe(0)
    await symlink(join(publicDir, "public-skill"), join(privateDir, "stale-skill"))
    expect((await run(homeDir, repoDir, ["--run"])).exitCode).toBe(0)
    expect(resolve(privateDir, await readlink(join(privateDir, "omarchy"))))
      .toBe(join(systemSkills, "omarchy"))
    await expect(lstat(join(privateDir, "stale-skill"))).rejects.toThrow()
  })

  test("creates the union, exports a team skill, and links discovery", async () => {
    await initializeRepository(keeperDir)

    expect(await run(homeDir, repoDir, ["--run"])).toMatchObject({
      exitCode: 0,
      stderr: "",
    })

    expect(
      (await lstat(join(privateDir, "public-skill"))).isSymbolicLink(),
    ).toBe(true)
    expect(
      resolve(privateDir, await readlink(join(privateDir, "public-skill"))),
    ).toBe(join(publicDir, "public-skill"))
    expect((await lstat(join(privateDir, "keeper-skill"))).isDirectory()).toBe(
      true,
    )
    expect(
      await readFile(join(keeperSkillsDir, "keeper-skill", "SKILL.md"), "utf8"),
    ).toBe(await readFile(join(privateDir, "keeper-skill", "SKILL.md"), "utf8"))
    expect(
      resolve(join(keeperDir, ".agents"), await readlink(keeperDiscoveryDir)),
    ).toBe(keeperSkillsDir)
    for (const runtimeDir of [cursorDir, codexDir]) {
      expect((await lstat(runtimeDir)).isSymbolicLink()).toBe(true)
      expect(resolve(await readlink(runtimeDir))).toBe(privateDir)
    }
  })

  test("skips an absent team checkout without failing health", async () => {
    const sync = await run(homeDir, repoDir, ["--run"])
    expect(sync.exitCode).toBe(0)
    expect(sync.stderr).toBe("")
    expect(sync.stdout).toContain(
      `Skipping team skill export keeper-skill; checkout is missing: ${keeperDir}`,
    )

    const health = await run(homeDir, repoDir, ["--health"])
    expect(health.exitCode).toBe(0)
    expect(health.stdout).toContain("checkout is missing")
    expect(health.stdout).toContain("Skills links are healthy.")
    await expect(lstat(keeperSkillsDir)).rejects.toMatchObject({
      code: "ENOENT",
    })
  })

  test("dry run reports an export without writing it", async () => {
    await initializeRepository(keeperDir)

    const result = await run(homeDir, repoDir, [])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(
      `Team skill export missing: ${join(keeperSkillsDir, "keeper-skill")}`,
    )
    await expect(
      lstat(join(keeperSkillsDir, "keeper-skill")),
    ).rejects.toMatchObject({ code: "ENOENT" })
  })

  test("warns on a diverged export and never overwrites it", async () => {
    await initializeRepository(keeperDir)
    await run(homeDir, repoDir, ["--run"])
    const destination = join(keeperSkillsDir, "keeper-skill")
    await writeFile(join(destination, "SKILL.md"), "team edit\n")
    await writeFile(join(destination, "team-only.txt"), "keep me\n")
    await rm(join(destination, "references"), { recursive: true })

    const health = await run(homeDir, repoDir, ["--health"])
    expect(health.exitCode).toBe(0)
    expect(health.stdout).toContain(
      "Skills links are healthy; 1 team export (1 diverged).",
    )
    const warning = JSON.parse(health.stderr.trim())
    expect(warning).toEqual({
      level: "warn",
      event: "team_skill_export_diverged",
      skill: "keeper-skill",
      ghRepo: "NibiruChain/sai-keeper",
      source: join(privateDir, "keeper-skill"),
      destination,
      changed: ["SKILL.md"],
      onlySource: ["references", "references/workflow.md"],
      onlyRepo: ["team-only.txt"],
    })

    const sync = await run(homeDir, repoDir, ["--run"])
    expect(sync.exitCode).toBe(0)
    expect(sync.stderr.trim().split("\n")).toHaveLength(1)
    expect(await readFile(join(destination, "SKILL.md"), "utf8")).toBe(
      "team edit\n",
    )
    expect(await readFile(join(destination, "team-only.txt"), "utf8")).toBe(
      "keep me\n",
    )
    await expect(lstat(join(destination, "references"))).rejects.toMatchObject({
      code: "ENOENT",
    })
  })

  test("health fails while a team export is missing", async () => {
    await initializeRepository(keeperDir)
    const health = await run(homeDir, repoDir, ["--health"])
    expect(health.exitCode).toBe(1)
    expect(health.stdout).toContain(
      `Team skill export missing: ${join(keeperSkillsDir, "keeper-skill")}`,
    )
  })

  test("supports a repository directory override beneath REPO", async () => {
    const customDir = join(repoDir, "teams/keeper-local")
    await makeSkill(privateDir, "keeper-skill", {
      ghRepo: "NibiruChain/sai-keeper",
      private: true,
      repoDir: "teams/keeper-local",
    })
    await initializeRepository(customDir)

    expect(await run(homeDir, repoDir, ["--run"])).toMatchObject({
      exitCode: 0,
      stderr: "",
    })
    expect(
      await readFile(
        join(customDir, "ai-skills/keeper-skill/SKILL.md"),
        "utf8",
      ),
    ).toContain("repo-dir: teams/keeper-local")
  })

  test("rejects a checkout whose origin does not match gh-repo", async () => {
    await initializeRepository(
      keeperDir,
      "https://github.com/NibiruChain/different.git",
    )

    const result = await run(homeDir, repoDir, ["--run"])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("does not match metadata.gh-repo")
  })

  test("rejects a repository directory that escapes REPO", async () => {
    await makeSkill(privateDir, "keeper-skill", {
      ghRepo: "NibiruChain/sai-keeper",
      private: true,
      repoDir: "../sai-keeper",
    })

    const result = await run(homeDir, repoDir, ["--run"])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("must resolve beneath REPO")
  })

  test("rejects repo-dir without gh-repo", async () => {
    await makeSkill(privateDir, "keeper-skill", {
      private: true,
      repoDir: "sai-keeper",
    })

    const result = await run(homeDir, repoDir, ["--run"])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("requires metadata.gh-repo")
  })

  test("refuses a real repository discovery directory", async () => {
    await initializeRepository(keeperDir)
    await mkdir(keeperDiscoveryDir, { recursive: true })

    const result = await run(homeDir, repoDir, ["--run"])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain(
      "Repository skill discovery path is not a symlink",
    )
  })

  test("repairs a Git-materialized public skill link", async () => {
    await run(homeDir, repoDir, ["--run"])
    const unionPath = join(privateDir, "public-skill")
    await rm(unionPath)
    await writeFile(
      unionPath,
      relative(privateDir, join(publicDir, "public-skill")),
    )

    const health = await run(homeDir, repoDir, ["--health"])
    expect(health.exitCode).toBe(1)
    expect(health.stdout).toContain(
      `Git-materialized linked skill: ${unionPath}`,
    )

    await run(homeDir, repoDir, ["--run"])
    expect((await lstat(unionPath)).isSymbolicLink()).toBe(true)
  })

  test("refuses public and private skill name collisions", async () => {
    await makeSkill(privateDir, "public-skill", { private: true })

    const result = await run(homeDir, repoDir, ["--run"])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("collision")
  })

  test("detects and removes stale linked skills", async () => {
    await run(homeDir, repoDir, ["--run"])
    const stalePath = join(privateDir, "stale-skill")
    await symlink(join(root, "removed-skill"), stalePath, "dir")

    const health = await run(homeDir, repoDir, ["--health"])
    expect(health.exitCode).toBe(1)
    expect(health.stdout).toContain(`Stale linked skill: ${stalePath}`)

    await run(homeDir, repoDir, ["--run"])
    await expect(lstat(stalePath)).rejects.toMatchObject({ code: "ENOENT" })
  })

  test("migrates only a matching legacy runtime directory", async () => {
    await run(homeDir, repoDir, ["--run"])
    await rm(codexDir)
    await mkdir(codexDir, { recursive: true })
    await makeSkill(codexDir, "public-skill")
    await makeSkill(codexDir, "private-skill")
    await makeSkill(codexDir, "keeper-skill")

    const pendingMigration = await run(homeDir, repoDir, ["--run"])
    expect(pendingMigration.stdout).toContain("requires migration")
    expect(pendingMigration.stdout).toContain(
      "linked into Cursor and Claude Code",
    )
    expect((await lstat(codexDir)).isDirectory()).toBe(true)

    expect(await run(homeDir, repoDir, ["--run", "--migrate"])).toMatchObject({
      exitCode: 0,
      stderr: "",
    })
    expect((await lstat(codexDir)).isSymbolicLink()).toBe(true)
  })

  test("links each skill into Claude Code and keeps synced skills", async () => {
    const syncedSkill = join(claudeDir, "synced", "bucket", "docx")
    await makeSkill(join(claudeDir, "synced", "bucket"), "docx")

    expect(await run(homeDir, repoDir, ["--health"])).toMatchObject({
      exitCode: 1,
    })
    const applied = await run(homeDir, repoDir, ["--run"])
    expect(applied).toMatchObject({
      exitCode: 0,
      stderr: "",
    })

    for (const name of ["public-skill", "private-skill", "keeper-skill"]) {
      expect(await readlink(join(claudeDir, name))).toBe(join(privateDir, name))
    }
    expect(applied.stdout).toContain(
      "skills linked into Cursor, Codex, and Claude Code",
    )
    expect(applied.stdout).not.toContain("Missing runtime skill")
    expect((await lstat(join(syncedSkill, "SKILL.md"))).isFile()).toBe(true)
    expect(await run(homeDir, repoDir, ["--health"])).toMatchObject({
      exitCode: 0,
    })
  })

  test("removes stale Claude Code links and keeps foreign links", async () => {
    await run(homeDir, repoDir, ["--run"])
    const stalePath = join(claudeDir, "old-skill")
    const foreignPath = join(claudeDir, "foreign-skill")
    await symlink(join(privateDir, "old-skill"), stalePath)
    await makeSkill(join(root, "elsewhere"), "foreign-skill")
    await symlink(join(root, "elsewhere", "foreign-skill"), foreignPath)

    const health = await run(homeDir, repoDir, ["--health"])
    expect(health.exitCode).toBe(1)
    expect(health.stdout).toContain(`Stale runtime skill link: ${stalePath}`)

    await run(homeDir, repoDir, ["--run"])
    await expect(lstat(stalePath)).rejects.toMatchObject({ code: "ENOENT" })
    expect((await lstat(foreignPath)).isSymbolicLink()).toBe(true)
  })

  test("accepts links that reach skills through a symlinked repository path", async () => {
    // Moving the repository left its old path as a symlink, so existing links
    // name the old path but still reach the same skills.
    await run(homeDir, repoDir, ["--run"])
    const oldRepo = join(root, "old-repo")
    await symlink(repoDir, oldRepo)
    const oldPrivate = join(oldRepo, "boku", "priv-skills")
    await rm(cursorDir)
    await symlink(oldPrivate, cursorDir)
    const claudeSkill = join(claudeDir, "private-skill")
    await rm(claudeSkill)
    await symlink(join(oldPrivate, "private-skill"), claudeSkill)
    const stalePath = join(claudeDir, "old-skill")
    await symlink(join(oldPrivate, "old-skill"), stalePath)

    expect(await run(homeDir, repoDir, ["--run"])).toMatchObject({
      exitCode: 0,
      stderr: "",
    })
    await expect(lstat(stalePath)).rejects.toMatchObject({ code: "ENOENT" })
    expect(await run(homeDir, repoDir, ["--health"])).toMatchObject({
      exitCode: 0,
    })
  })

  test("refuses a real Claude Code skill named like a union skill", async () => {
    await makeSkill(claudeDir, "private-skill")

    const result = await run(homeDir, repoDir, ["--run"])
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr).toContain("Runtime/union skill name collision")
  })
})

describe("terminal colors", () => {
  test("colorEnabled honors NO_COLOR, FORCE_COLOR, and TTY", async () => {
    const { colorEnabled } = await import("./skillsSync.ts")
    expect(colorEnabled({}, true)).toBe(true)
    expect(colorEnabled({}, false)).toBe(false)
    expect(colorEnabled({ NO_COLOR: "1", FORCE_COLOR: "1" }, true)).toBe(false)
    expect(colorEnabled({ FORCE_COLOR: "1" }, false)).toBe(true)
    expect(colorEnabled({ FORCE_COLOR: "0" }, false)).toBe(false)
    expect(colorEnabled({ TERM: "dumb" }, true)).toBe(false)
  })

  test("paint uses named ANSI colors from the terminal palette", async () => {
    const { paint } = await import("./skillsSync.ts")
    expect(paint("x", "warning", true)).toBe("\x1b[33mx\x1b[39m")
    expect(paint("x", "command", true)).toBe("\x1b[36mx\x1b[39m")
    expect(paint("x", "warning", false)).toBe("x")
  })

  test("a forced-color run paints the divergence line yellow", async () => {
    const root = await mkdtemp(join(tmpdir(), "skills-color-test-"))
    try {
      const homeDir = join(root, "home")
      const repoDir = join(root, "repo")
      const privateDir = join(repoDir, "boku/priv-skills")
      await makeSkill(join(repoDir, "boku/jiyuu/ai-skills"), "public-skill")
      await makeSkill(privateDir, "keeper-skill", {
        ghRepo: "NibiruChain/sai-keeper",
        private: true,
      })
      const keeperDir = join(repoDir, "sai-keeper")
      await initializeRepository(keeperDir)
      await makeSkill(join(keeperDir, "ai-skills"), "keeper-skill")

      // NO_COLOR in the caller's env (some agent sandboxes set it) would
      // override FORCE_COLOR, so the child gets an explicit color env.
      const { NO_COLOR: _noColor, ...env } = process.env
      const proc = Bun.spawn(["bun", scriptPath, "--run"], {
        cwd: import.meta.dir,
        env: { ...env, DOTFILES_SYSTEM_ROOT: homeDir, HOME: homeDir, REPO: repoDir, FORCE_COLOR: "1" },
        stdout: "pipe",
        stderr: "pipe",
      })
      expect(await proc.exited).toBe(0)
      const stderr = await new Response(proc.stderr).text()
      const stdout = await new Response(proc.stdout).text()
      expect(stderr).toStartWith("\x1b[33m{")
      expect(stdout).toContain(
        "💚 \x1b[32mSkills synced:\x1b[39m 2 skills linked",
      )
      expect(stdout).toContain("1 team export (1 diverged)")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
