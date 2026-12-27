import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

function footer(cwd: string, context: Record<string, number>, effort = "medium") {
  const thread = {
    workspace: { cwd },
    model: { display_name: "GPT-6.3 Astra", reasoning_level: effort },
    usage: { context },
  }
  const request = {
    jsonrpc: "2.0",
    id: 1,
    method: "resources/read",
    params: {
      uri: "ui://codex-footer/footer",
      _meta: { "com.openai/codex-statusline-state": { thread } },
    },
  }
  const proc = Bun.spawnSync(["python3", join(import.meta.dir, "statusline.py")], {
    stdin: Buffer.from(JSON.stringify(request) + "\n"),
  })
  const reply = JSON.parse(proc.stdout.toString())
  const row = JSON.parse(reply.result.contents[0].text)
  expect(row.props.gap).toBe(2)
  return row.children
}

test("footer abbreviates effort and preserves unfamiliar levels", () => {
  for (const [level, label] of Object.entries({
    none: "none", minimal: "min", low: "l", medium: "m", high: "h",
    xhigh: "xh", max: "max", ultra: "ult", persistent: "per", future: "future",
  })) {
    expect(footer("", {}, level)[0].children).toEqual([`󰚩 GPT-6.3 Astra (${label})`])
  }
  expect(footer("", {}, "")[0].children).toEqual(["󰚩 GPT-6.3 Astra"])
})

test("footer follows the displayed workspace and context", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "codex-footer-"))
  const git = (...args: string[]) => {
    const proc = Bun.spawnSync(["git", "-C", cwd, ...args])
    expect(proc.exitCode).toBe(0)
    return proc.stdout.toString().trim()
  }
  try {
    const initial = footer(cwd, {})
    expect(initial).toHaveLength(3)
    expect(initial[1].children).toEqual(["󰚩 GPT-6.3 Astra (m)"])
    expect(initial[2].children).toEqual(["󰧑 0%"])
    expect(initial[2].props.color).toBe("cyan")
    git("init", "-b", "test")
    const branch = footer(cwd, { used_percentage: 50 })
    expect(branch[2].children).toEqual([" test"])
    expect(branch[3].props.color).toBe("yellow")
    git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit",
      "--no-gpg-sign", "--allow-empty", "-m", "test")
    git("checkout", "--detach")
    const detached = footer(cwd, { used_percentage: 72 })
    expect(detached[2].children).toEqual([" " + git("rev-parse", "--short", "HEAD")])
    expect(detached[3].children).toEqual(["󰧑 72%"])
    expect(detached[3].props.color).toBe("red")
    expect(footer(cwd, { used_tokens: 1 })).toHaveLength(3)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
