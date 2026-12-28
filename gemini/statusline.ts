import { ansiLine, gap } from "../aicli/statusline.ts"

interface Session {
  cwd?: string
  workspace?: { project_dir?: string, current_dir?: string }
  model?: { display_name?: string, id?: string, effort?: string } | null
  context_window?: {
    used_percentage?: number | null
    total_input_tokens?: number
    context_window_size?: number | null
  }
  vim?: { mode?: string }
  cycle_mode?: string
}

const modes: Record<string, [number, string]> = {
  auto: [33, "yolo mode"],
  plan: [36, "plan mode"],
  "accept-edits": [35, "accept edits"],
  default: [32, "default mode"],
}

// [ADR07](../adr/07-unified-ai-cli-keybindings.md#antigravity-cli)
function modeBadge(mode: string, vim?: string) {
  const [color, label] = modes[mode] ?? [33, mode]
  const keys = vim === "INSERT" ? "esc shift+tab" : "shift+tab"
  return `\x1b[${color}m⏵⏵ ${label}\x1b[0m \x1b[2m(${keys})\x1b[0m`
}

// Antigravity 1.6.4 reports a model maximum but divides input by the
// auto-compact ceiling. Recover that ceiling from the unrounded percentage.
function workingWindow(context: Session["context_window"]) {
  const { total_input_tokens: tokens, used_percentage: percent, context_window_size: max } = context ?? {}
  if (!tokens || !percent || percent >= 100) return
  const size = Math.round(tokens * 100 / percent)
  if ((!max || size <= max) && Math.abs(tokens * 100 / size - percent) < 1e-8) return size
}

export function render(session: Session) {
  const model = session.model
  // The first frame can include the effort only in the display name.
  const display = model?.display_name
  const suffix = display?.match(/ \((none|low|medium|high|xhigh|max)\)$/i)
  const effort = model?.effort || suffix?.[1].toLowerCase()
  const name = effort && display?.toLowerCase().endsWith(` (${effort.toLowerCase()})`)
    ? display.slice(0, -effort.length - 3)
    : display || model?.id
  const line = ansiLine({
    cwd: session.workspace?.project_dir || session.workspace?.current_dir || session.cwd,
    model: name,
    effort,
    windowSize: workingWindow(session.context_window),
    used: session.context_window?.used_percentage,
    git: false,
  }, session.vim?.mode, "33")
  if (!line && !session.cycle_mode) return ""
  const badge = modeBadge(session.cycle_mode || "default", session.vim?.mode)
  return line ? `${line}${" ".repeat(gap)}${badge}` : badge
}

if (import.meta.main) process.stdout.write(render(await Bun.stdin.json()))
