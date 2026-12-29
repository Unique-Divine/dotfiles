import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const imagePath = /\/images\/\d\d-\d\d\/\d{8}-\d{6}\.(png|jpg)\n$/

// Run the real scripts with stand-in wl-paste and wl-copy commands.
describe.skipIf(process.platform !== "linux")("pbpaste on Wayland", () => {
  let home = ""

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "pbpaste test "))
    mkdirSync(join(home, "bin"))
    writeFileSync(join(home, "bin/wl-paste"), `#!/bin/bash
[[ $1 == --list-types ]] && exec cat "$HOME/types"
[[ -z $FAIL_READ ]] || { printf partial; exit 1; }
printf '%s' "data for $2"
`, { mode: 0o755 })
    writeFileSync(
      join(home, "bin/wl-copy"), '#!/bin/bash\ncat > "$HOME/copied"\n',
      { mode: 0o755 },
    )
    writeFileSync(join(home, "copied"), "untouched")
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const run = (
    types: string[], script: string, args: string[] = [],
    env: Record<string, string> = {},
  ) => {
    writeFileSync(join(home, "types"), types.map((t) => `${t}\n`).join(""))
    const result = Bun.spawnSync([script, ...args], {
      env: {
        HOME: home, PATH: `${home}/bin:/usr/bin:/bin`,
        PBPASTE_IMG_DIR: join(home, "images"), ...env,
      },
    })
    return {
      code: result.exitCode,
      out: result.stdout.toString(),
      err: result.stderr.toString(),
    }
  }
  const pbpaste = join(import.meta.dir, "pbpaste")
  const pbpasteImg = join(import.meta.dir, "pbpaste-img")
  const copied = () => readFileSync(join(home, "copied"), "utf8")

  test("prints text, even when an image is also offered", () => {
    const result = run(["image/png", "text/plain;charset=utf-8"], pbpaste)
    expect(result).toEqual({ code: 0, out: "data for text", err: "" })
  })

  test("saves an image offered with HTML and keeps the clipboard", () => {
    const link = join(home, "bin/pbpaste")
    symlinkSync(pbpaste, link)
    const result = run(["text/html", "image/jpeg", "image/png"], link)
    expect(result.code, result.err).toBe(0)
    expect(result.out).toMatch(imagePath)
    expect(readFileSync(result.out.trimEnd(), "utf8")).toBe("data for image/png")
    expect(copied()).toBe("untouched")
  })

  test("pbpaste-img copies the path and keeps a JPEG's extension", () => {
    const result = run(["image/jpeg"], pbpasteImg)
    expect(result.code, result.err).toBe(0)
    expect(result.out).toMatch(/\.jpg\n$/)
    expect(result.out).toMatch(imagePath)
    expect(copied()).toBe(result.out.trimEnd())
  })

  test("pbpaste-img reports a clipboard without an image", () => {
    const result = run(["text/plain"], pbpasteImg)
    expect(result.code).toBe(1)
    expect(result.err).toBe("No image found on the clipboard.\n")
    expect(run([], pbpasteImg, ["--bad"]).code).toBe(2)
  })

  test("a failed read leaves no file and no copied path", () => {
    const result = run(["image/png"], pbpasteImg, [], { FAIL_READ: "1" })
    expect(result.code).not.toBe(0)
    expect(result.out).toBe("")
    const [month] = readdirSync(join(home, "images"))
    expect(readdirSync(join(home, "images", month!))).toEqual([])
    expect(copied()).toBe("untouched")
  })
})
