import { createInterface } from "node:readline"

import { gap, segments } from "../aicli/statusline.ts"

const uri = "ui://codex-footer/footer"
const tool = {
  name: "statusline",
  title: "Dotfiles footer",
  description: "Show the directory, model, context usage and Git branch in the Codex footer.",
  inputSchema: { type: "object", properties: {} },
  _meta: { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: uri }] } },
}

interface State {
  thread?: {
    workspace?: { cwd?: string }
    model?: { display_name?: string, id?: string, reasoning_level?: string }
    usage?: { context?: { used_percentage?: number | null, used_tokens?: number, context_window_size?: number | null } }
  }
}

const colors = {
  path: "green", model: "cyan", branch: "magenta",
  cyan: "cyan", yellow: "yellow", red: "red",
}

export function render({ thread }: State) {
  const model = thread?.model
  const context = thread?.usage?.context
  const parts = segments({
    cwd: thread?.workspace?.cwd,
    model: model?.display_name || model?.id || "Codex",
    effort: model?.reasoning_level,
    windowSize: context?.context_window_size,
    // Before the first token report Codex displays 0%.
    used: context?.used_percentage ?? (context?.used_tokens ? undefined : 0),
  })
  const children = parts.map(({ style, text }) => ({
    type: "text", props: { color: colors[style] }, children: [text],
  }))
  return { type: "row", props: { gap, wrap: "wrap" }, children }
}

interface Params {
  name?: string
  uri?: string
  _meta?: { "com.openai/codex-statusline-state"?: State }
}

function respond(method: string, params: Params) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: "codex-footer", version: "1.0" },
      }
    case "ping": return {}
    case "tools/list": return { tools: [tool] }
    case "tools/call":
      if (params.name !== tool.name) throw new Error("Unknown tool name")
      return { content: [{ type: "text", text: `The statusline resource is ${uri}.` }] }
    case "resources/list":
      return { resources: [{ name: "footer", uri, mimeType: "application/json" }] }
    case "resources/templates/list": return { resourceTemplates: [] }
    case "resources/read": {
      if (params.uri !== uri) throw new Error("Unknown resource URI")
      const state = params._meta?.["com.openai/codex-statusline-state"] ?? {}
      const text = JSON.stringify(render(state))
      return { contents: [{ uri, mimeType: "application/json", text }] }
    }
  }
}

function reply(line: string) {
  const jsonrpc = "2.0"
  let request
  try {
    request = JSON.parse(line)
  } catch {
    return { jsonrpc, id: null, error: { code: -32700, message: "Parse error" } }
  }
  if (typeof request?.method !== "string") {
    return { jsonrpc, id: null, error: { code: -32600, message: "Invalid request" } }
  }
  if (!Object.hasOwn(request, "id")) return
  const { id, method, params } = request
  try {
    const result = respond(method, params ?? {})
    if (result) return { jsonrpc, id, result }
    return { jsonrpc, id, error: { code: -32601, message: "Method not found" } }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid parameters"
    return { jsonrpc, id, error: { code: -32602, message } }
  }
}

if (import.meta.main) {
  const lines = createInterface({ input: process.stdin })
  for await (const line of lines) {
    const response = reply(line)
    if (response) console.log(JSON.stringify(response))
  }
}
