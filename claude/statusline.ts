import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { gap, segments } from "../aicli/statusline.ts"

interface Session {
  cwd?: string
  workspace?: { current_dir?: string }
  model?: { display_name?: string, id?: string }
  effort?: { level?: string }
  context_window?: { used_percentage?: number | null }
  vim?: { mode?: string }
}

const colors = { path: 34, branch: 35, cyan: 36, yellow: 33, red: 31 }

function paint(sgr: string | number, text: string) {
  return `\x1b[${sgr}m${text}\x1b[0m`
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
  const line = segments({
    cwd: session.workspace?.current_dir || session.cwd,
    model: session.model?.display_name || session.model?.id,
    effort: session.effort?.level,
    used: session.context_window?.used_percentage,
  }).map(({ style, text }) =>
    paint(style === "model" ? themeOrange() : colors[style], text)
  ).join(" ".repeat(gap))

  const mode = session.vim?.mode
  if (!mode) return line
  const label = mode === "NORMAL" ? "普通" : mode === "INSERT" ? "入れる" : mode
  const color = mode === "NORMAL" ? 32 : mode === "INSERT" ? 34 : 35
  return paint(`1;7;${color}`, ` ${label} `) + " " + line
}

if (import.meta.main) process.stdout.write(render(await Bun.stdin.json()))
