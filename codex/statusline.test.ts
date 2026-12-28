import { expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { dotfileConfig } from "./config.ts"
import { render } from "./statusline.ts"

test("omits unavailable percentages once token reports start", () => {
  const thread = { usage: { context: { used_tokens: 1 } } }
  expect(render({ thread }).children.map(part => part.children[0])).toEqual(["󰚩 Codex"])
})

test("configured MCP server handles discovery, errors and repeated reads", () => {
  const cwd = mkdtempSync(join(tmpdir(), "codex line "))
  try {
    writeFileSync(join(cwd, "bunfig.toml"), 'preload = ["./missing-preload.ts"]')
    expect(Bun.spawnSync(["git", "init", "-b", "ud/sync", cwd]).success).toBe(true)
    const uri = "ui://codex-footer/footer"
    const thread = {
      workspace: { cwd },
      model: { display_name: "GPT-6.3 Astra", reasoning_level: "medium" },
      usage: { context: { used_percentage: 72, context_window_size: 258400 } },
    }
    const requests = [
      { id: 1, method: "initialize" },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/list" },
      { id: 3, method: "resources/read", params: { uri } },
      { id: 4, method: "resources/read", params: { uri: "missing" } },
      { id: 5, method: "resources/read", params: {
        uri, _meta: { "com.openai/codex-statusline-state": { thread } },
      } },
    ]
    const input = requests.map(r => JSON.stringify({ jsonrpc: "2.0", ...r }) + "\n").join("")
    const server = dotfileConfig.mcp_servers["codex-footer"]
    const result = Bun.spawnSync([server.command, ...server.args], {
      cwd, env: { ...process.env, HOME: cwd }, stdin: Buffer.from(input), timeout: 5000,
    })
    expect(result.exitCode).toBe(0)
    const replies = result.stdout.toString().trim().split("\n").map(line => JSON.parse(line))
    expect(replies.map(r => r.id)).toEqual([1, 2, 3, 4, 5])
    const [init, tools, first, invalid, last] = replies
    expect(init.result.serverInfo.name).toBe("codex-footer")
    expect(tools.result.tools[0]).toMatchObject({
      name: "statusline",
      _meta: { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: uri }] } },
    })
    expect(first.result.contents[0].mimeType).toBe("application/json")
    expect(JSON.parse(first.result.contents[0].text).children[1]).toMatchObject({
      children: ["󰧑 0%"], props: { color: "cyan" },
    })
    expect(invalid.error.code).toBe(-32602)
    const row = JSON.parse(last.result.contents[0].text)
    expect(row.props).toEqual({ gap: 2, wrap: "wrap" })
    expect(row.children).toEqual([
      { type: "text", props: { color: "green" }, children: ["~"] },
      { type: "text", props: { color: "cyan" }, children: ["󰚩 GPT-6.3 Astra (m)"] },
      { type: "text", props: { color: "red" }, children: ["󰧑 72% (258.4k)"] },
      { type: "text", props: { color: "magenta" }, children: [" ud/sync"] },
    ])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
