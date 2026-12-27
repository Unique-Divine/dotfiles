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

// Each client supplies its own colors and renders the segments in this order.
export function segments({ cwd, model, effort, used }: Status): Segment[] {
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
    parts.push({ style, text: `󰧑 ${percent}%` })
  }
  const branch = cwd && gitBranch(cwd)
  if (branch) parts.push({ style: "branch", text: ` ${branch}` })
  return parts
}
