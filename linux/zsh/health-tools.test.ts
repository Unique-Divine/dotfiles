import { expect, test } from "bun:test"
import { probeVersion } from "./health-tools"

test("reports the version from stdout or stderr", () => {
  expect(probeVersion(["bash", "-c", "echo version-1; echo extra"], "repair"))
    .toBe("bash: version-1")
  expect(probeVersion(["bash", "-c", "echo version-2 >&2"], "repair"))
    .toBe("bash: version-2")
})

test("an executable proxy that exits unsuccessfully reports the repair", () => {
  expect(() => probeVersion(
    ["bash", "-c", "echo component-missing >&2; exit 1"], "just rust-install",
  )).toThrow(/component-missing.*repair: just rust-install/)
})

test("a missing executable reports the repair", () => {
  expect(() => probeVersion(["/nonexistent/dotfiles-tool"], "just rust-install"))
    .toThrow(/repair: just rust-install/)
})
