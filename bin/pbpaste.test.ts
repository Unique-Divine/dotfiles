import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const pbpaste = join(import.meta.dir, "pbpaste")

// Run the real script with a stand-in wl-paste and Omarchy history.
describe.skipIf(process.platform !== "linux")("pbpaste on Omarchy", () => {
  let home = ""
  let state = ""

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "pbpaste test "))
    state = join(home, ".local/state/omarchy")
    mkdirSync(join(state, "clipboard-images"), { recursive: true })
    mkdirSync(join(home, "bin"))
    writeFileSync(join(home, "bin/wl-paste"), `#!/bin/bash
[[ $1 == --list-types ]] && exec cat "$HOME/types"
printf '%s' "data for $2"
[[ -z $FAIL_READ ]]
`, { mode: 0o755 })
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const env = () => ({ HOME: home, PATH: `${home}/bin:/usr/bin:/bin` })
  const offer = (...types: string[]) =>
    writeFileSync(join(home, "types"), types.map((t) => `${t}\n`).join(""))
  const run = (args: string[] = [], extra: Record<string, string> = {}) => {
    const result = Bun.spawnSync([pbpaste, ...args], {
      env: { ...env(), ...extra },
    })
    return {
      code: result.exitCode,
      out: result.stdout.toString(),
      err: result.stderr.toString(),
    }
  }
  const savedPath = (type: string, extension: string) => {
    const hash = createHash("sha256").update(`data for ${type}`).digest("hex")
    return join(state, "clipboard-images", `${hash}.${extension}`)
  }

  test("prints text, even when an image is also offered", () => {
    offer("image/png", "text/plain;charset=utf-8")
    expect(run()).toEqual({ code: 0, out: "data for text", err: "" })
  })

  test("prints the saved PNG's path when HTML and JPEG are also offered", () => {
    offer("text/html", "image/jpeg", "image/png")
    const path = savedPath("image/png", "png")
    writeFileSync(path, "")
    expect(run()).toEqual({ code: 0, out: `${path}\n`, err: "" })
  })

  test("waits for Omarchy to save a new JPEG", async () => {
    offer("image/jpeg")
    const path = savedPath("image/jpeg", "jpg")
    const proc = Bun.spawn([pbpaste], { env: env(), stdout: "pipe" })
    await Bun.sleep(300)
    writeFileSync(path, "")
    expect(await new Response(proc.stdout).text()).toBe(`${path}\n`)
    expect(await proc.exited).toBe(0)
  })

  test("reports an image that was never saved or can't be read", () => {
    offer("image/png")
    const unsaved = run()
    expect(unsaved.code).toBe(1)
    expect(unsaved.out).toBe("")
    expect(unsaved.err).toContain("has not saved the copied image")

    const unreadable = run([], { FAIL_READ: "1" })
    expect(unreadable.code).toBe(1)
    expect(unreadable.err).toContain("Could not read the copied image")
  })

  describe("list", () => {
    let paths: string[] = []

    beforeEach(() => {
      paths = Array.from({ length: 12 }, (_, i) =>
        join(state, "clipboard-images", `${i}.png`))
      for (const path of paths) writeFileSync(path, "")
      const images = paths.map((path, i) =>
        ({ type: "image", path, capturedAt: `Monday 10:${10 + i}` }))
      const gone = { type: "image", path: "/gone.png", capturedAt: "Monday 11:00" }
      writeFileSync(
        join(state, "clipboard-history.json"),
        JSON.stringify([{ type: "text", text: "a\tb" }, gone, ...images]),
      )
    })

    test("prints existing images newest first, 10 by default", () => {
      expect(run(["list"]).out).toBe(`${paths.slice(0, 10).join("\n")}\n`)
      expect(run(["list", "2"])).toEqual({
        code: 0, out: `${paths[0]}\n${paths[1]}\n`, err: "",
      })
      expect(run(["list", "50"]).out).toBe(`${paths.join("\n")}\n`)
    })

    test("shows copy times in a terminal", () => {
      const result = Bun.spawnSync(
        ["script", "-qec", `'${pbpaste}' list 1`, "/dev/null"], { env: env() },
      )
      expect(result.stdout.toString()).toContain(`Monday 10:10  ${paths[0]}`)
    })

    test("rejects bad counts and unknown arguments", () => {
      for (const args of [
        ["list", "0"], ["list", "x"], ["list", ""], ["list", "1", "2"], ["other"],
      ]) {
        const result = run(args)
        expect(result.code, args.join(" ")).toBe(2)
        expect(result.err).toContain("Usage: pbpaste")
      }
    })
  })
})
