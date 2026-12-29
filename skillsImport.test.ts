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
let originals: string
let shipped: string
let local: string

const write = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}
const read = (path: string): Promise<string> => readFile(path, "utf8")
const runImport = (apply = true) => 
  importShippedSkills(boku, originals, root, apply)

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "skills-import-test-"))
  boku = join(root, "boku")
  originals = join(root, "originals")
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

test("keeps your version when this machine has no original yet", async () => {
  await write(join(local, "SKILL.md"), "mine\n")
  expect(await runImport()).toEqual([
    { path: "omarchy/SKILL.md", kind: "differs" },
  ])
  expect(await read(join(local, "SKILL.md"))).toBe("mine\n")
  expect(await read(join(originals, "omarchy/omarchy/SKILL.md"))).toBe(V1)
  expect(await runImport()).toEqual([])
})

test("accepts an update that Git brought from another machine", async () => {
  await runImport()
  const v2 = V1.replace("five", "new")
  const merged = v2.replace("one", "my edit").replace("new", "new, my edit")
  await write(join(local, "SKILL.md"), merged)

  // The app is still on the old version here, so nothing is rolled back.
  expect(await runImport()).toEqual([])
  expect(await read(join(local, "SKILL.md"))).toBe(merged)

  await write(join(local, "SKILL.md"), v2.replace("one", "my edit"))
  await write(join(shipped, "SKILL.md"), v2)
  expect(await runImport()).toEqual([
    { path: "omarchy/SKILL.md", kind: "merge" },
  ])
  expect(await read(join(local, "SKILL.md")))
    .toBe(v2.replace("one", "my edit"))
})
