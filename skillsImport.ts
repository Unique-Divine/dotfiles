#!/usr/bin/env bun
/**
 * Copy the agent skills that installed apps ship (Omarchy, Superwhisper) into
 * Boku, so every machine has them and they can be edited.
 *
 * `priv-skills/<skill>` is the copy agents read, and Git carries it to every
 * machine. `~/.local/share/boku/skill-originals/<app>/<skill>` is the version
 * last imported on this machine. A new version is merged against it, so local
 * edits survive app updates.
 *
 *   bun run skillsImport.ts          # show what changed since the last import
 *   bun run skillsImport.ts --run    # import it
 */
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"

export const SHIPPED_SKILLS = [
  { app: "omarchy", dir: "/usr/share/omarchy/default/agents/skills" },
  { app: "superwhisper", dir: "/opt/superwhisper/assets/agent-skill" },
]

export const skillOriginalsDir = (): string =>
  join(
    process.env.XDG_DATA_HOME || join(homedir(), ".local/share"),
    "boku/skill-originals",
  )

type ChangeKind = "add" | "update" | "merge" | "conflict" | "remove" | "keep" | "differs"

export interface SkillChange {
  /** Path below `priv-skills`, such as `omarchy/SKILL.md`. */
  path: string
  kind: ChangeKind
}

const readOrNull = async (path: string): Promise<Buffer | null> => {
  try {
    return await readFile(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ENOENT" || code === "ENOTDIR") return null
    throw error
  }
}

const isSymlink = async (path: string): Promise<boolean> =>
  (await lstat(path).catch(() => null))?.isSymbolicLink() ?? false

const listFiles = async (dir: string): Promise<string[]> =>
  (await lstat(dir).catch(() => null))
    ? await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: dir, dot: true }))
    : []

const copyInto = async (from: string, to: string): Promise<void> => {
  await mkdir(dirname(to), { recursive: true })
  await copyFile(from, to)
}

/** Three-way merge. Conflicts come back with the usual Git markers. */
const mergeFiles = (
  local: string,
  base: string,
  shipped: string,
): { merged: Buffer; conflict: boolean } => {
  const proc = Bun.spawnSync([
    "git", "merge-file", "-p", "-L", "yours", "-L", "last import",
    "-L", "shipped", local, base, shipped,
  ])
  // Git exits with the number of conflicts, or above 127 on an error.
  if (proc.exitCode > 127) {
    throw new Error(`Could not merge ${local}: ${proc.stderr.toString().trim()}`)
  }
  return { merged: proc.stdout, conflict: proc.exitCode > 0 }
}

/** List the changes since the last import, and make them when `apply` is set. */
export const importShippedSkills = async (
  bokuDir: string,
  originalsDir: string,
  systemRoot: string,
  apply: boolean,
): Promise<SkillChange[]> => {
  const changes: SkillChange[] = []

  for (const { app, dir } of SHIPPED_SKILLS) {
    const shippedDir = join(systemRoot, dir)
    // Machines without the app keep the copies another machine imported.
    const shippedFiles = await listFiles(shippedDir)
    if (shippedFiles.length === 0) continue
    const baseDir = join(originalsDir, app)

    const paths = new Set([...shippedFiles, ...(await listFiles(baseDir))])
    for (const path of [...paths].sort()) {
      const shippedPath = join(shippedDir, path)
      const basePath = join(baseDir, path)
      const localPath = join(bokuDir, "priv-skills", path)
      const skillPath = join(bokuDir, "priv-skills", path.split("/")[0]!)
      const linked = await isSymlink(skillPath)

      const shipped = await readOrNull(shippedPath)
      const base = await readOrNull(basePath)
      const local = linked ? null : await readOrNull(localPath)
      if (shipped && base?.equals(shipped)) continue

      let kind: ChangeKind
      let merged: Buffer | null = null
      if (!shipped) {
        kind = local && base && local.equals(base) ? "remove" : "keep"
      } else if (!local) {
        // Without a local copy, a known file is one that was deleted here.
        kind = base ? "keep" : "add"
      } else if (local.equals(shipped)) {
        kind = "keep"
      } else if (base && local.equals(base)) {
        kind = "update"
      } else if (!base) {
        // First import on this machine, so there is no version to merge against.
        kind = "differs"
      } else {
        const result = mergeFiles(localPath, basePath, shippedPath)
        merged = result.merged
        kind = result.conflict ? "conflict" : "merge"
      }
      changes.push({ path, kind })
      if (!apply) continue

      // Omarchy links new skills into ~/.agents/skills, which is priv-skills.
      if (linked) await rm(skillPath)
      if (kind === "add" || kind === "update") {
        await copyInto(shippedPath, localPath)
      } else if (merged) {
        await writeFile(localPath, merged)
      } else if (kind === "remove") {
        await rm(localPath)
      }
      if (shipped) await copyInto(shippedPath, basePath)
      else await rm(basePath)
    }
  }

  return changes
}

const LABELS: Record<ChangeKind, string> = {
  add: "new",
  update: "updated",
  merge: "updated, with your edits kept",
  conflict: "CONFLICT: edit the marked lines",
  remove: "no longer shipped, removed",
  keep: "your version kept",
  differs: "your version kept; no original here yet, so compare it yourself",
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.some((arg) => arg !== "--run") || !process.env.REPO) {
    console.error("Usage: REPO=<dir containing boku> skillsImport.ts [--run]")
    process.exit(2)
  }
  const apply = args.includes("--run")
  const changes = await importShippedSkills(
    resolve(process.env.REPO, "boku"),
    skillOriginalsDir(),
    process.env.DOTFILES_SYSTEM_ROOT || "/",
    apply,
  )
  for (const { path, kind } of changes) console.log(`${path}: ${LABELS[kind]}`)
  console.log(`Originals: ${skillOriginalsDir()}`)
  if (changes.length === 0) console.log("Shipped skills are up to date.")
  else if (!apply) console.log("Dry run. Add --run to import.")
  if (apply && changes.some(({ kind }) => kind === "conflict")) process.exitCode = 1
}
