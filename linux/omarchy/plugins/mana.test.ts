import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

// QML imports plain JS files as namespaces without ES module exports.
const source = readFileSync(import.meta.dir + "/ud.mana/Usage.js", "utf8")
const { snapshot, countdown, read, week } = runInNewContext(
  source + "\n;({ snapshot, countdown, read, week })",
)
const now = Date.parse("2026-12-22T12:00:00Z")
const record = (used: number, elapsed: number) => ({
  limitsFetchedAt: now,
  limits: [{
    label: "Weekly (7-day)",
    percent: used,
    resetsAt: new Date(now + (1 - elapsed) * week).toISOString(),
  }],
})

test("weekly usage, refill and expiry", () => {
  for (const elapsed of [0, 0.25, 0.5, 0.75]) {
    const usage = snapshot(record(0.46, elapsed), now)
    expect(usage.weekly.pace).toBe(elapsed)
    expect(usage.weekly.left).toBe(54)
  }
  expect(snapshot(record(1, 0.9), now).weekly.left).toBe(0)
  expect(snapshot(record(0.7, 1), now).weekly.expired).toBe(true)
  expect(snapshot(record(0, 0), now).weekly.left).toBe(100)
  expect(countdown(380820000)).toBe("4d 9h 47m")
})

test("model limits stay separate, stale and missing data stay visible", () => {
  const data = record(0.46, 0.5)
  data.limits.unshift({ ...data.limits[0], label: "Fable Weekly", percent: 0.88 })
  data.limits.push({ ...data.limits[0], label: "Session" })
  const result = snapshot(data, now)
  expect(result.weekly.left).toBe(54)
  expect(result.rows[0].left).toBe(12)
  expect(result.rows[2].pace).toBe(-1)
  expect(snapshot(data, now + 3600000).stale).toBe(true)
  expect(snapshot(read("{"), now).weekly).toBeNull()
  expect(snapshot({ limits: [] }, now).rows).toHaveLength(0)
})

test("monthly Grok, unknown resets and credit expiry", () => {
  const limits = [{ label: "Monthly", percent: 0.4 }]
  const resetCredits = {
    available: 1,
    nextExpiresAt: new Date(now + 1000).toISOString(),
  }
  const data = { limits, resetCredits }
  const result = snapshot(data, now)
  expect(result.monthly.left).toBe(60)
  expect(result.monthly.pace).toBe(-1)
  expect(result.monthly.remaining).toBe("")
  expect(result.credits).toBe(1)
  expect(snapshot(data, now + 1000).credits).toBe(0)
})
