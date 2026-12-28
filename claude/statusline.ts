import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { ansiLine } from "../aicli/statusline.ts"

interface Session {
  cwd?: string
  workspace?: { project_dir?: string, current_dir?: string }
  model?: { display_name?: string, id?: string }
  effort?: { level?: string }
  context_window?: {
    used_percentage?: number | null
    total_input_tokens?: number
    context_window_size?: number
  }
  vim?: { mode?: string }
}

// Claude reports the model maximum but computes usage against /autocompact.
// Show an estimate only when exactly one menu size fits the rounded percentage.
function workingWindow(context: Session["context_window"]) {
  const { used_percentage: percent, total_input_tokens: tokens, context_window_size: max } = context ?? {}
  if (!tokens || !max || !percent || percent >= 100) return
  const sizes = [max]
  for (let size = 100_000; size < max && size <= 1_000_000; size += 100_000) sizes.push(size)
  const matches = sizes.filter(size => Math.round(tokens * 100 / size) === percent)
  if (matches.length === 1) return matches[0]
}

// ANSI has no orange. Use the active theme when available.
function themeOrange() {
  const file = join(homedir(), ".local/state/omarchy/current/theme/colors.toml")
  try {
    const match = /^orange\s*=\s*"#([0-9a-f]{6})"/im.exec(readFileSync(file, "utf8"))
    if (match) return "38;2;" + Buffer.from(match[1], "hex").join(";")
  } catch {
    // Omarchy is optional.
  }
  return "38;5;166"
}

export function render(session: Session) {
  return ansiLine({
    cwd: session.workspace?.project_dir || session.workspace?.current_dir || session.cwd,
    model: session.model?.display_name || session.model?.id,
    effort: session.effort?.level,
    windowSize: workingWindow(session.context_window),
    used: session.context_window?.used_percentage,
  }, session.vim?.mode, themeOrange())
}

if (import.meta.main) process.stdout.write(render(await Bun.stdin.json()))
