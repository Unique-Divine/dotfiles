import { homedir } from "node:os"

export const gap = 2

const efforts = new Map([
  ["minimal", "min"], ["low", "l"], ["medium", "m"], ["high", "h"],
  ["xhigh", "xh"], ["ultra", "ult"], ["persistent", "per"],
])

interface Status {
  cwd?: string
  model?: string
  effort?: string
  used?: number | null
  windowSize?: number | null
  estimated?: boolean
  git?: boolean
}

interface Segment {
  style: "path" | "model" | "branch" | "cyan" | "yellow" | "red"
  text: string
}

function shortPath(cwd: string) {
  const home = homedir()
  return cwd === home || cwd.startsWith(home + "/")
    ? "~" + cwd.slice(home.length)
    : cwd
}

// Limit Git time so a slow repository cannot stall the Codex footer.
function gitBranch(cwd: string) {
  for (const args of [["branch", "--show-current"], ["rev-parse", "--short", "HEAD"]]) {
    try {
      const result = Bun.spawnSync(["git", "--no-optional-locks", "-C", cwd, ...args], {
        stderr: "ignore", timeout: 250,
      })
      if (!result.success) return
      const branch = result.stdout.toString().trim()
      if (branch) return branch
    } catch {
      return
    }
  }
}

function windowLabel(size: number) {
  if (size >= 1_000_000) return Math.round(size / 10_000) / 100 + "M"
  if (size >= 1000) return Math.round(size / 100) / 10 + "k"
  return String(size)
}

// Each client supplies its own colors and renders the segments in this order.
export function segments({ cwd, model, effort, used, windowSize, estimated, git = true }: Status): Segment[] {
  const parts: Segment[] = []
  if (cwd) parts.push({ style: "path", text: shortPath(cwd) })
  if (model) {
    const label = effort ? ` (${efforts.get(effort) ?? effort})` : ""
    parts.push({ style: "model", text: `󰚩 ${model}${label}` })
  }
  if (typeof used === "number" && Number.isFinite(used)) {
    // Preserve Python's ties-to-even rounding for fractional reports.
    const percent = used % 2 === 0.5 ? Math.floor(used) : Math.round(used)
    const style = percent >= 72 ? "red" : percent >= 50 ? "yellow" : "cyan"
    const size = windowSize && windowSize > 0 && Number.isFinite(windowSize)
      ? ` (${estimated ? "~" : ""}${windowLabel(windowSize)})` : ""
    parts.push({ style, text: `󰧑 ${percent}%${size}` })
  }
  const branch = git && cwd && gitBranch(cwd)
  if (branch) parts.push({ style: "branch", text: ` ${branch}` })
  return parts
}

const colors = { path: 34, branch: 35, cyan: 36, yellow: 33, red: 31 }

function paint(sgr: string | number, text: string) {
  return `\x1b[${sgr}m${text}\x1b[0m`
}

// Claude and Antigravity accept ANSI text on stdout and report Vim state.
export function ansiLine(status: Status, mode: string | undefined, modelColor: string) {
  const line = segments(status).map(({ style, text }) =>
    paint(style === "model" ? modelColor : colors[style], text)
  ).join(" ".repeat(gap))

  if (!mode) return line
  const label = mode === "NORMAL" ? "普通" : mode === "INSERT" ? "入れる" : mode
  const color = mode === "NORMAL" ? 32 : mode === "INSERT" ? 34 : 35
  return paint(`1;7;${color}`, ` ${label} `) + " " + line
}
