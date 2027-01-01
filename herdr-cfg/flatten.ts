import { connect } from "node:net"
import { bash } from "@uniquedivine/bash"

export interface Pane {
  pane_id: string
  tab_id: string
  workspace_id: string
  terminal_id: string
  agent?: string
  focused: boolean
}

export interface Tab {
  tab_id: string
  label: string
}

export interface Args {
  mode: "preview" | "run" | "help"
  tabs?: Set<number>
}

export interface FlattenPlan {
  moves: Pane[]
  nonAgentPanes: Pane[]
}

export const usage = `Usage: just herdr-flatten [--tabs LIST] [--run]

Preview moves in the calling pane's workspace. With --run, keep one agent
per existing tab and move each extra agent into a new tab right after its
original, without taking focus. New tabs keep the original's label, and tab
numbers follow their positions. --tabs 0-5,8 limits this to the tabs whose
labels start with those numbers. Non-agent panes are reported and left alone.
Requires HERDR_ENV=1.`

export function parseTabNumbers(text: string): Set<number> {
  const numbers = new Set<number>()
  for (const part of text.split(",")) {
    const match = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(part)
    const first = Number(match?.[1])
    const last = Number(match?.[2] ?? first)
    if (!match || last < first) throw new Error(usage)
    for (let number = first; number <= last; number++) numbers.add(number)
  }
  return numbers
}

export function parseArgs(args: string[]): Args {
  if (args.length === 1 && ["--help", "-h"].includes(args[0]!)) {
    return { mode: "help" }
  }
  const parsed: Args = { mode: "preview" }
  const rest = [...args]
  while (rest.length > 0) {
    const arg = rest.shift()
    if (arg === "--run" && parsed.mode === "preview") parsed.mode = "run"
    else if (arg === "--tabs" && rest.length > 0 && !parsed.tabs) {
      parsed.tabs = parseTabNumbers(rest.shift()!)
    } else throw new Error(usage)
  }
  return parsed
}

/** Split a label such as `12-econ` into its number and `-econ`. */
export function splitLabel(label: string): { number: number; suffix: string } | null {
  const match = /^(0|[1-9]\d?)(-.*)?$/.exec(label)
  return match && { number: Number(match[1]), suffix: match[2] ?? "" }
}

/** Herdr shows a single-digit prefix as the tab's position, so 0 always works. */
export function followPosition(label: string): string {
  const parts = splitLabel(label)
  return parts ? `0${parts.suffix}` : label
}

export function selectTabs(tabs: Tab[], numbers?: Set<number>): Set<string> {
  if (!numbers) return new Set(tabs.map((tab) => tab.tab_id))
  const selected = new Set<string>()
  const missing = new Set(numbers)
  for (const tab of tabs) {
    const number = splitLabel(tab.label)?.number
    if (number === undefined || !numbers.has(number)) continue
    selected.add(tab.tab_id)
    missing.delete(number)
  }
  if (missing.size > 0) {
    throw new Error(`No tab is numbered ${[...missing].join(", ")}`)
  }
  return selected
}

/** Tabs whose fixed two-digit number no longer matches their position. */
export function misnumbered(tabs: Tab[]): Tab[] {
  const numbers = tabs.map((tab) => splitLabel(tab.label)?.number)
  // Herdr counts tabs from 0 or 1, depending on its config. Numbers below 10
  // always follow the position, so any of them shows which one applies.
  const live = numbers.findIndex((number) => number !== undefined && number < 10)
  const base = live === -1 ? 0 : numbers[live]! - live
  return tabs.filter(
    (_, i) => numbers[i] !== undefined && numbers[i] !== i + base,
  )
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid Herdr response: expected an object")
  }
  return value as Record<string, unknown>
}

export function parsePane(value: unknown): Pane {
  const pane = asRecord(value)
  for (const key of ["pane_id", "tab_id", "workspace_id", "terminal_id"]) {
    if (typeof pane[key] !== "string" || !pane[key]) {
      throw new Error(`Invalid Herdr pane: missing ${key}`)
    }
  }
  if (typeof pane.focused !== "boolean") {
    throw new Error("Invalid Herdr pane: missing focused flag")
  }
  if (pane.agent != null && (typeof pane.agent !== "string" || !pane.agent)) {
    throw new Error("Invalid Herdr pane: expected an agent name")
  }
  return {
    pane_id: pane.pane_id as string,
    tab_id: pane.tab_id as string,
    workspace_id: pane.workspace_id as string,
    terminal_id: pane.terminal_id as string,
    agent: pane.agent == null ? undefined : (pane.agent as string),
    focused: pane.focused,
  }
}

export function parsePaneList(result: unknown): Pane[] {
  const { panes } = asRecord(result)
  if (!Array.isArray(panes)) {
    throw new Error("Invalid Herdr response: expected panes")
  }
  const parsed = panes.map(parsePane)
  if (new Set(parsed.map((pane) => pane.pane_id)).size !== parsed.length) {
    throw new Error("Invalid Herdr response: duplicate pane IDs")
  }
  return parsed
}

export function parseTabList(result: unknown): Tab[] {
  const { tabs } = asRecord(result)
  if (!Array.isArray(tabs)) {
    throw new Error("Invalid Herdr response: expected tabs")
  }
  return tabs.map((value) => {
    const { tab_id, label } = asRecord(value)
    if (typeof tab_id !== "string" || !tab_id || typeof label !== "string") {
      throw new Error("Invalid Herdr tab: expected an ID and label")
    }
    return { tab_id, label }
  })
}

export function planFlatten(
  panes: Pane[],
  workspaceId: string,
  tabIds?: Set<string>,
): FlattenPlan {
  const tabs = new Map<string, Pane[]>()
  const nonAgentPanes: Pane[] = []
  for (const pane of panes) {
    if (pane.workspace_id !== workspaceId) continue
    if (tabIds && !tabIds.has(pane.tab_id)) continue
    if (!pane.agent) {
      nonAgentPanes.push(pane)
      continue
    }
    const agents = tabs.get(pane.tab_id) ?? []
    agents.push(pane)
    tabs.set(pane.tab_id, agents)
  }
  const moves: Pane[] = []
  for (const agents of tabs.values()) {
    const keep = agents.find((pane) => pane.focused) ?? agents[0]!
    moves.push(...agents.filter((pane) => pane !== keep))
  }
  return { moves, nonAgentPanes }
}

export function quoteArg(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

async function herdr(args: string[]): Promise<Record<string, unknown>> {
  const command = ["herdr", ...args].map(quoteArg).join(" ")
  // The bash package inherits stderr; redirect it to capture API failures.
  const output = await bash(`${command} 2>&1`)
  if (output.exitCode !== 0) {
    throw new Error(
      output.stderr.trim() ||
        output.stdout.trim() ||
        `herdr exited with status ${output.exitCode}`,
    )
  }
  return asRecord(asRecord(JSON.parse(output.stdout)).result)
}

async function listPanes(workspaceId: string): Promise<Pane[]> {
  return parsePaneList(
    await herdr(["pane", "list", "--workspace", workspaceId]),
  )
}

async function listTabs(workspaceId: string): Promise<Tab[]> {
  return parseTabList(await herdr(["tab", "list", "--workspace", workspaceId]))
}

/** Move a tab with socket method tab.move, which has no CLI command. */
async function moveTab(tab_id: string, insert_index: number): Promise<void> {
  const path = process.env.HERDR_SOCKET_PATH
  if (!path) throw new Error("HERDR_SOCKET_PATH is not set")
  const request = {
    id: "herdr-flatten",
    method: "tab.move",
    params: { tab_id, insert_index },
  }
  const line = await new Promise<string>((resolve, reject) => {
    let reply = ""
    const socket = connect(path, () => {
      socket.write(`${JSON.stringify(request)}\n`)
    })
    socket.setEncoding("utf8")
    socket.setTimeout(10_000, () => {
      socket.destroy(new Error("tab.move timed out"))
    })
    socket.on("data", (chunk) => {
      reply += chunk
      if (!reply.includes("\n")) return
      resolve(reply)
      socket.end()
    })
    socket.on("error", reject)
    socket.on("close", () => reject(new Error("tab.move got no reply")))
  })
  const { error } = asRecord(JSON.parse(line))
  if (error) throw new Error(`tab.move failed: ${JSON.stringify(error)}`)
}

export async function main(args: string[]): Promise<void> {
  const { mode, tabs: numbers } = parseArgs(args)
  if (mode === "help") {
    console.log(usage)
    return
  }
  if (process.env.HERDR_ENV !== "1") {
    throw new Error("Run herdr-flatten inside a Herdr-managed pane")
  }
  const caller = parsePane((await herdr(["pane", "current", "--current"])).pane)
  const workspaceId = caller.workspace_id
  const tabs = await listTabs(workspaceId)
  const tabIds = selectTabs(tabs, numbers)
  const labels = new Map(tabs.map((tab) => [tab.tab_id, tab.label]))
  const plan = planFlatten(await listPanes(workspaceId), workspaceId, tabIds)
  console.log(`Workspace ${workspaceId}: ${plan.moves.length} planned move(s).`)
  for (const pane of plan.moves) {
    console.log(`  ${pane.pane_id} (${pane.agent}): ${labels.get(pane.tab_id)} -> new tab after it`)
  }
  if (mode === "run") {
    // The last tab placed for each source, so siblings keep their order.
    const lastPlaced = new Map<string, string>()
    for (const pane of plan.moves) {
      const latest = await listPanes(workspaceId)
      const current = latest.find((item) => item.pane_id === pane.pane_id)
      if (
        !current ||
        current.terminal_id !== pane.terminal_id ||
        current.agent !== pane.agent ||
        current.tab_id !== pane.tab_id
      ) {
        throw new Error(`Pane ${pane.pane_id} changed; rerun to replan`)
      }
      const stillExtra = planFlatten(latest, workspaceId, tabIds).moves.some(
        (item) => item.pane_id === pane.pane_id,
      )
      if (!stillExtra) {
        console.log(`  Skipped ${pane.pane_id}: no longer an extra agent.`)
        continue
      }
      // A new-tab move carries the terminal without creating a shell pane.
      // A bare number is an automatic label, so let Herdr number that tab.
      const label = labels.get(pane.tab_id)!
      const labelArgs = /^\d*$/.test(label)
        ? []
        : ["--label", followPosition(label)]
      const result = asRecord(
        (
          await herdr([
            "pane",
            "move",
            pane.pane_id,
            "--new-tab",
            "--workspace",
            workspaceId,
            ...labelArgs,
            "--no-focus",
          ])
        ).move_result,
      )
      if (result.changed !== true) {
        throw new Error(`Move of ${pane.pane_id} was not applied`)
      }
      const moved = parsePane(result.pane)
      const after = lastPlaced.get(pane.tab_id) ?? pane.tab_id
      const order = (await listTabs(workspaceId)).map((tab) => tab.tab_id)
      // The index names a gap, so position + 1 is right after that tab.
      await moveTab(moved.tab_id, order.indexOf(after) + 1)
      lastPlaced.set(pane.tab_id, moved.tab_id)
      console.log(`  Moved ${moved.pane_id} to ${moved.tab_id}.`)
    }
    for (const tab of misnumbered(await listTabs(workspaceId))) {
      await herdr(["tab", "rename", tab.tab_id, followPosition(tab.label)])
    }
    const finalPlan = planFlatten(
      await listPanes(workspaceId),
      workspaceId,
      tabIds,
    )
    reportNonAgents(finalPlan.nonAgentPanes)
    if (finalPlan.moves.length > 0) {
      throw new Error(
        "Extra agents remain; the layout changed. Rerun to replan",
      )
    }
    console.log("Each selected tab now has at most one recognized agent.")
    for (const tab of await listTabs(workspaceId)) console.log(`  ${tab.label}`)
  } else {
    reportNonAgents(plan.nonAgentPanes)
    if (plan.moves.length > 0) {
      console.log("Run with --run to move these panes.")
    }
  }
}

function reportNonAgents(panes: Pane[]): void {
  for (const pane of panes) {
    console.log(`  Left non-agent pane ${pane.pane_id} in ${pane.tab_id}.`)
  }
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(
      `herdr-flatten: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
    process.exitCode = 1
  }
}
