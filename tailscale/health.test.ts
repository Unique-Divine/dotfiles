import { expect, test } from "bun:test"

import { checkTailscale } from "./health"

const now = Date.parse("2026-12-08T12:00:00Z")

test("reports an expired key even when the device still has an address", () => {
  const result = checkTailscale({
    BackendState: "NeedsLogin",
    Self: { KeyExpiry: "2026-12-06T19:58:25Z", TailscaleIPs: ["100.64.0.1"] },
  }, now)
  expect(result.ok).toBe(false)
  expect(result.message).toContain("device key expired at 2026-12-06T19:58:25Z")
})

test("reports a connected client and its future key expiry", () => {
  const result = checkTailscale({
    BackendState: "Running",
    Self: { KeyExpiry: "2027-06-06T12:25:20Z" },
  }, now)
  expect(result).toEqual({
    ok: true,
    message: "connected. Device key expires at 2027-06-06T12:25:20Z.",
  })
})

test("handles stopped clients and an unset key expiry", () => {
  expect(checkTailscale({ BackendState: "Stopped" }, now).ok).toBe(false)
  expect(checkTailscale({
    BackendState: "Running", Self: { KeyExpiry: "0001-01-01T00:00:00Z" },
  }, now)).toEqual({ ok: true, message: "connected." })
})

test("reports missing connection state", () => {
  expect(checkTailscale({}, now).ok).toBe(false)
})
