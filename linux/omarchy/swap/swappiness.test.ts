import { expect, test } from "bun:test"
import { bootValue, profile, render, validateReplacement } from "./swappiness"

test("select the Linux machine independently of the checkout branch", () => {
  expect(profile("ud-microsoft-surfacelaptop")?.name).toBe("userbox")
  expect(profile("ud-alienware-x14r2")?.name).toBe("homebox")
  expect(profile("unknown")).toBeUndefined()
})

test("each generated file has the guide and one active setting", () => {
  const levels = [0, 1, 20, 40, 60, 100, 150, 200]
  for (const value of levels) {
    const file = render("homebox", value)
    for (const level of levels) {
      expect(file).toMatch(new RegExp(`^# +${level} `, "m"))
    }
    expect(file.split("\n").filter(s => s && !s.startsWith("#")))
      .toEqual([`vm.swappiness = ${value}`])
  }
  for (const value of [-1, 201, 1.5, NaN]) {
    expect(() => render("userbox", value)).toThrow()
  }
})

test("recognize a later sysctl override and ignore commented settings", () => {
  const userbox = render("userbox", 60)
  expect(bootValue("# vm.swappiness = 1")).toBeUndefined()
  expect(bootValue("vm.swappiness=1\n" + userbox)).toBe("60")
  expect(bootValue(userbox + "-vm/swappiness = 0\n# vm.swappiness = 60")).toBe("0")
})

test("only replace the matching managed file and keep modified legacy files", () => {
  const file = render("userbox", 60)
  validateReplacement(file)
  validateReplacement(file, render("userbox", 40))
  expect(() => validateReplacement(file, "vm.swappiness=1")).toThrow("unmanaged")
  expect(() => validateReplacement(file, render("homebox", 60))).toThrow("unmanaged")
  expect(() => validateReplacement(file, undefined, "vm.swappiness=60")).toThrow("modified")
})
