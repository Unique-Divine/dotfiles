import { describe, expect, test } from "bun:test"

import {
  applyJiyuuPins,
  isLegacyJiyuuLaunch,
  jiyuuCheckoutDir,
  jiyuuMcpPins,
  localLaunch,
  parseLocalNames,
  pinnedLaunch,
  type JiyuuMcpPin,
} from "./pins.ts"

const bunPin: JiyuuMcpPin = {
  runner: "bunx",
  package: "@scope/server",
  version: "1.2.3",
  local: { command: "bun", entry: "mcp/server/src/index.ts" },
  legacy: { commands: ["server-mcp"], component: "mcp/server" },
}
const uvPin: JiyuuMcpPin = {
  runner: "uvx",
  package: "py-server",
  version: "2.0.1",
  local: { command: "uv", directory: "mcp/py", entry: "main.py" },
  legacy: { commands: [], component: "mcp/py" },
}
const pins = { node: bunPin, py: uvPin }

describe("pinned and local launches", () => {
  test("pin exact versions", () => {
    expect(pinnedLaunch(bunPin)).toEqual({
      command: "bunx",
      args: ["@scope/server@1.2.3"],
    })
    expect(pinnedLaunch(uvPin)).toEqual({
      command: "uvx",
      args: ["py-server@2.0.1"],
    })
  })

  test("a pin with bin runs that package executable", () => {
    expect(pinnedLaunch({ ...uvPin, bin: "py-bridge" })).toEqual({
      command: "uvx",
      args: ["--from", "py-server@2.0.1", "py-bridge"],
    })
    expect(pinnedLaunch(jiyuuMcpPins["telegram-mcp"]).args).toEqual([
      "--from",
      "uniquedivine-telegram-mcp@latest",
      "telegram-mcp-bridge",
    ])
  })

  test("local launches run sources from the Jiyuu checkout", () => {
    expect(localLaunch(bunPin, "/j")).toEqual({
      command: "bun",
      args: ["/j/mcp/server/src/index.ts"],
    })
    expect(localLaunch(uvPin, "/j")).toEqual({
      command: "uv",
      args: ["--directory", "/j/mcp/py", "run", "main.py"],
    })
  })

  test("every real pin follows the latest release", () => {
    for (const pin of Object.values(jiyuuMcpPins)) {
      expect(pin.version).toBe("latest")
    }
  })

  test("the Jiyuu checkout sits at $REPO/boku/jiyuu", () => {
    expect(jiyuuCheckoutDir({ REPO: "/home/me" })).toBe("/home/me/boku/jiyuu")
    expect(jiyuuCheckoutDir({})).toBeUndefined()
  })
})

describe("parseLocalNames", () => {
  test("accepts names, all, and empty values", () => {
    expect([...parseLocalNames("node, py", pins)]).toEqual(["node", "py"])
    expect([...parseLocalNames("all", pins)].sort()).toEqual(["node", "py"])
    expect(parseLocalNames(undefined, pins).size).toBe(0)
    expect(parseLocalNames("", pins).size).toBe(0)
  })

  test("rejects unknown names", () => {
    expect(() => parseLocalNames("nod", pins)).toThrow("unknown server nod")
  })
})

describe("applyJiyuuPins", () => {
  const secret = crypto.randomUUID()
  const servers = () => ({
    node: {
      command: "node-mcp",
      env: { TOKEN: secret },
      startup_timeout_sec: 9,
    },
    py: {
      command: "uv",
      args: ["--directory", "/old", "run", "main.py"],
      enabled: false,
    },
    other: { command: "other" },
  })

  test("changes only command and args, and keeps the input intact", () => {
    const input = servers()
    const result = applyJiyuuPins(input, { pins })
    expect(result.servers.node).toEqual({
      command: "bunx",
      args: ["@scope/server@1.2.3"],
      env: { TOKEN: secret },
      startup_timeout_sec: 9,
    })
    expect(result.servers.py).toEqual({
      command: "uvx",
      args: ["py-server@2.0.1"],
      enabled: false,
    })
    expect(result.servers.other).toEqual({ command: "other" })
    expect(input).toEqual(servers())
    expect(result.changes).toEqual([
      "~ pin node to @scope/server@1.2.3",
      "~ pin py to py-server@2.0.1",
    ])
    expect(result.changes.join()).not.toContain(secret)
  })

  test("is idempotent", () => {
    const once = applyJiyuuPins(servers(), { pins })
    const twice = applyJiyuuPins(once.servers, { pins })
    expect(twice.servers).toEqual(once.servers)
    expect(twice.changes).toEqual([])
  })

  test("local names switch to the checkout and require REPO", () => {
    const local = new Set(["node"])
    const result = applyJiyuuPins(servers(), { pins, local, jiyuuDir: "/j" })
    expect(result.servers.node).toMatchObject({
      command: "bun",
      args: ["/j/mcp/server/src/index.ts"],
    })
    expect(result.changes[0]).toBe("~ pin node to local Jiyuu checkout")
    expect(() => applyJiyuuPins(servers(), { pins, local })).toThrow(
      "REPO is unset",
    )
  })

  test("leaves shared url servers alone and warns about missing ones", () => {
    const shared = { node: { url: "http://127.0.0.1:8123/mcp" } }
    const result = applyJiyuuPins(shared, { pins })
    expect(result.servers.node).toEqual(shared.node)
    expect(result.servers.py).toBeUndefined()
    expect(result.changes).toEqual([])
    expect(result.warnings).toEqual([
      "py: not in the Codex config; add it with its env to run py-server@2.0.1",
    ])
  })

  test("warns instead of guessing for malformed entries", () => {
    const result = applyJiyuuPins({ node: { args: [] }, py: "bad" }, { pins })
    expect(result.warnings).toHaveLength(2)
    expect(result.changes).toEqual([])
  })

  test("preserves custom Slack commands and their launch environment", () => {
    const slack = { command: "custom-slack", env: { SLACK_TOKEN: secret } }
    const result = applyJiyuuPins({ slack })
    expect(result.servers.slack).toEqual(slack)
    expect(result.warnings).toContain(
      "slack: unrecognized Slack launch; preserved",
    )
  })
})

test("applies bridge settings to an already pinned Telegram entry", () => {
  const name = "telegram-mcp"
  const launch = pinnedLaunch(jiyuuMcpPins[name])
  const input = {
    [name]: {
      ...launch,
      env: { TELEGRAM_BROKER: "1", TELEGRAM_EXPOSED_TOOLS: "read-only" },
      env_vars: ["TELEGRAM_PASSWORD", "PATH", "TELEGRAM_SESSION_NAME_WORK"],
    },
  }
  const result = applyJiyuuPins(input)
  expect(result.servers[name]).toEqual({
    ...launch,
    env: {
      TELEGRAM_EXPOSED_TOOLS: "read-only",
      UV_PYTHON: "3.13",
    },
    env_vars: ["PATH"],
  })
  expect(result.changes).toHaveLength(1)
  expect(applyJiyuuPins(result.servers).changes).toEqual([])
})

describe("isLegacyJiyuuLaunch", () => {
  const pins = jiyuuMcpPins
  test("recognizes pre-pin Jiyuu launches", () => {
    expect(
      isLegacyJiyuuLaunch({ command: "mcp-discord" }, pins["discord-mcp"]),
    ).toBe(true)
    expect(
      isLegacyJiyuuLaunch(
        { type: "stdio", command: "/home/u/.bun/bin/slack-mcp" },
        pins.slack,
      ),
    ).toBe(true)
    expect(
      isLegacyJiyuuLaunch(
        { command: "bun", args: ["/home/u/boku/jiyuu/mcp/slack/src/cli.js"] },
        pins.slack,
      ),
    ).toBe(true)
    expect(
      isLegacyJiyuuLaunch(
        { command: "telegram-mcp-bridge" },
        pins["telegram-mcp"],
      ),
    ).toBe(true)
    expect(
      isLegacyJiyuuLaunch(
        { command: "uvx", args: ["uniquedivine-telegram-mcp@2.0.5"] },
        pins["telegram-mcp"],
      ),
    ).toBe(true)
    expect(
      isLegacyJiyuuLaunch(
        {
          command: "uv",
          args: [
            "--directory",
            "/home/u/boku/jiyuu/mcp/telegram",
            "run",
            "main.py",
          ],
        },
        pins["telegram-mcp"],
      ),
    ).toBe(true)
  })

  test("rejects remote and unrecognized definitions", () => {
    expect(
      isLegacyJiyuuLaunch(
        { type: "http", url: "https://slack.example" },
        pins.slack,
      ),
    ).toBe(false)
    expect(
      isLegacyJiyuuLaunch({ type: "sse", command: "slack-mcp" }, pins.slack),
    ).toBe(false)
    expect(
      isLegacyJiyuuLaunch(
        { command: "npx", args: ["other-slack"] },
        pins.slack,
      ),
    ).toBe(false)
    expect(
      isLegacyJiyuuLaunch({ command: "slack-mcp" }, pins["discord-mcp"]),
    ).toBe(false)
  })
})

test("migrates the old Slack checkout launch to the selected mode", () => {
  const jiyuuDir = "/home/u/boku/jiyuu"
  const servers = {
    slack: { command: "bun", args: [`${jiyuuDir}/mcp/slack/src/cli.js`] },
  }
  expect(applyJiyuuPins(servers).servers.slack).toEqual({
    command: "bunx",
    args: ["@uniquedivine/mcp-slack@latest"],
  })
  expect(
    applyJiyuuPins(servers, { local: new Set(["slack"]), jiyuuDir }).servers.slack,
  ).toEqual({
    command: "bun",
    args: [`${jiyuuDir}/mcp/slack/src/cli.ts`],
  })
})
