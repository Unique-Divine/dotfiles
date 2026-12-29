import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { importShippedSkills } from "./skillsImport.ts"

const V1 = "# Skill\n\none\ntwo\nthree\nfour\nfive\n"

let root: string
let boku: string
let shipped: string
let local: string

const write = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}
const read = (path: string): Promise<string> => readFile(path, "utf8")
const runImport = (apply = true) => importShippedSkills(boku, root, apply)

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "skills-import-test-"))
  boku = join(root, "boku")
  shipped = join(root, "usr/share/omarchy/default/agents/skills/omarchy")
  local = join(boku, "priv-skills/omarchy")
  await write(join(shipped, "SKILL.md"), V1)
})

afterEach(() => rm(root, { recursive: true, force: true }))

test("replaces Omarchy's link with a copy, once", async () => {
  await mkdir(dirname(local), { recursive: true })
  await symlink(shipped, local)

  const expected = [{ path: "omarchy/SKILL.md", kind: "add" as const }]
  expect(await runImport(false)).toEqual(expected)
  expect((await lstat(local)).isSymbolicLink()).toBe(true)

  expect(await runImport()).toEqual(expected)
  expect((await lstat(local)).isDirectory()).toBe(true)
  expect(await read(join(local, "SKILL.md"))).toBe(V1)
  expect(await runImport()).toEqual([])
})

test("updates untouched files and merges edited ones", async () => {
  await write(join(shipped, "apps.md"), "old\n")
  await runImport()
  await write(join(local, "SKILL.md"), V1.replace("one", "my edit"))
  await write(join(shipped, "SKILL.md"), V1.replace("five", "new"))
  await write(join(shipped, "apps.md"), "new\n")

  expect(await runImport()).toEqual([
    { path: "omarchy/SKILL.md", kind: "merge" },
    { path: "omarchy/apps.md", kind: "update" },
  ])
  expect(await read(join(local, "SKILL.md")))
    .toBe(V1.replace("one", "my edit").replace("five", "new"))
  expect(await read(join(local, "apps.md"))).toBe("new\n")
})

test("marks conflicting edits without losing either side", async () => {
  await runImport()
  await write(join(local, "SKILL.md"), V1.replace("two", "mine"))
  await write(join(shipped, "SKILL.md"), V1.replace("two", "theirs"))

  expect(await runImport()).toEqual([
    { path: "omarchy/SKILL.md", kind: "conflict" },
  ])
  const text = await read(join(local, "SKILL.md"))
  expect(text).toContain("<<<<<<< yours\nmine\n")
  expect(text).toContain("theirs\n>>>>>>> shipped")
  expect(await runImport()).toEqual([])
})

test("keeps deleted files deleted, and edited files that stop shipping", async () => {
  for (const name of ["deleted.md", "edited.md", "plain.md"]) {
    await write(join(shipped, name), "v1\n")
  }
  await runImport()
  await rm(join(local, "deleted.md"))
  await write(join(shipped, "deleted.md"), "v2\n")
  await write(join(local, "edited.md"), "mine\n")
  await rm(join(shipped, "edited.md"))
  await rm(join(shipped, "plain.md"))

  expect(await runImport()).toEqual([
    { path: "omarchy/deleted.md", kind: "keep" },
    { path: "omarchy/edited.md", kind: "keep" },
    { path: "omarchy/plain.md", kind: "remove" },
  ])
  expect(await Bun.file(join(local, "deleted.md")).exists()).toBe(false)
  expect(await read(join(local, "edited.md"))).toBe("mine\n")
  expect(await Bun.file(join(local, "plain.md")).exists()).toBe(false)
})

test("does nothing on a machine without the apps", async () => {
  await runImport()
  await rm(join(root, "usr"), { recursive: true })
  expect(await runImport()).toEqual([])
  expect(await read(join(local, "SKILL.md"))).toBe(V1)
})

test("refuses to overwrite a skill that was never imported", async () => {
  await write(join(local, "SKILL.md"), "my own skill\n")
  await expect(runImport()).rejects.toThrow("not an import")
  expect(await read(join(local, "SKILL.md"))).toBe("my own skill\n")
})
