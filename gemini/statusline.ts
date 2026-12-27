import { ansiLine } from "../aicli/statusline.ts"

interface Session {
  cwd?: string
  workspace?: { current_dir?: string }
  model?: { display_name?: string, id?: string, effort?: string } | null
  context_window?: { used_percentage?: number | null }
  vim?: { mode?: string }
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
  return ansiLine({
    cwd: session.workspace?.current_dir || session.cwd,
    model: name,
    effort,
    used: session.context_window?.used_percentage,
  }, session.vim?.mode, "33")
}

if (import.meta.main) process.stdout.write(render(await Bun.stdin.json()))
