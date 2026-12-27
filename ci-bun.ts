import { appendFileSync } from "node:fs"
import picomatch from "picomatch"

// The first glob owns the tests. The others are inputs those tests use.
// Only exclude known groups, so new and ungrouped suites run by default.
const clients = "{aicli,codex,claude,gemini,cursor,mcp}/**"
const git = "bin/git*"
const groups = {
  clients: [clients, "bin/mcp-discord-launch", "herdr-cfg/**"],
  integrations: ["herdr-cfg/**", clients, "grok/**"],
  grok: ["grok/**", "bin/grok"],
  windows: ["windows/**", clients, "bin/{pb*,sharex}"],
  email: ["email/**"],
  mori: ["mori/**"],
  herdr: ["herdr/src/integration/**"],
  release: ["herdr-release/**"],
  git: [git, "runlog/**"],
  logging: ["runlog/**", git],
  shell: ["linux/{bash,zsh}/**", "linux/omarchy/**", git, "runlog/**", "bin/pb*"],
} as const

type Group = keyof typeof groups
const names = Object.keys(groups) as Group[]

export function planTests(paths: string[]) {
  const selected = new Set<Group>()
  const full = { reason: "Full suite: shared or unmapped input", ignore: [] }
  if (!paths.length) return { ...full, reason: "Full suite: no PR selection" }

  for (const path of paths) {
    if (picomatch.isMatch(path, "**/{tsconfig*.json,package.json,bun.lock,bunfig.toml}")) return full
    const matches = names.filter((name) =>
      groups[name].some((pattern) => picomatch.isMatch(path, pattern, { dot: true })),
    )
    if (!matches.length) return full
    for (const name of matches) selected.add(name)
  }

  return {
    reason: `Changed inputs and dependents: ${[...selected].join(", ")}. Ungrouped tests always run.`,
    ignore: names.filter((name) => !selected.has(name)).map((name) => groups[name][0]),
  }
}

export function changedFiles(raw: string | undefined): string[] {
  if (!raw) return []
  try {
    const paths: unknown = JSON.parse(raw)
    if (Array.isArray(paths) && paths.every((p) => typeof p === "string" && p.length)) {
      return paths
    }
  } catch {
    // Missing or malformed path data must never narrow the run.
  }
  return []
}

if (import.meta.main) {
  const plan = planTests(changedFiles(process.env.BUN_PR_FILES))
  console.log(plan.reason)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Bun tests\n\n${plan.reason}\n`)
  }

  // The zsh symlink aliases linux/zsh. Workers otherwise run both copies.
  const ignore = [
    "zsh/**",
    "**/herdr/scripts/release-workflows.test.ts",
    "**/bun/sources/**",
    ...plan.ignore,
  ]
  const proc = Bun.spawnSync(
    [
      process.execPath, "test", ...process.argv.slice(2),
      ...ignore.flatMap((pattern) => ["--path-ignore-patterns", pattern]),
    ],
    { stdout: "inherit", stderr: "inherit" },
  )
  process.exit(proc.exitCode ?? 1)
}
