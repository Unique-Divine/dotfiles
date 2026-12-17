import { describe, expect, test } from "bun:test"

import { activeCommands, parseCommands } from "./commands"

const entry = (name: string) => ({
  name,
  path: `/tools/${name}`,
  symlink: false,
})

describe("active command discovery", () => {
  test("keeps secondary executables and groups paths by command name", () => {
    expect(
      parseCommands(
        JSON.stringify([
          entry("buf"),
          entry("protoc-gen-buf-lint"),
          { ...entry("buf"), path: "/other-tools/buf" },
        ]),
      ),
    ).toEqual(
      new Map([
        ["buf", ["/tools/buf", "/other-tools/buf"]],
        ["protoc-gen-buf-lint", ["/tools/protoc-gen-buf-lint"]],
      ]),
    )
  })

  test("accepts an empty configuration", () => {
    expect(parseCommands("[]").size).toBe(0)
  })

  test("rejects malformed output and unsafe executable names", () => {
    for (const json of [
      "broken",
      "{}",
      "[null]",
      '[{"name":"gh"}]',
      JSON.stringify([entry("../gh")]),
      JSON.stringify([entry("..")]),
      JSON.stringify([entry("a\\b")]),
      JSON.stringify([entry("a\0b")]),
    ]) {
      expect(() => parseCommands(json)).toThrow()
    }
  })

  test("reports a failing discovery command", () => {
    expect(() => activeCommands("/usr/bin/false")).toThrow(
      "mise bin-paths failed",
    )
  })
})
