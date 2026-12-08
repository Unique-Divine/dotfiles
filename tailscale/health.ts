/** Report the local Tailscale connection and device key expiry. */
export function checkTailscale(
  status: unknown,
  now: number,
): { ok: boolean; message: string } {
  if (!status || typeof status !== "object" || !("BackendState" in status) ||
    typeof status.BackendState !== "string") {
    return { ok: false, message: "could not read Tailscale connection state" }
  }

  const self = "Self" in status ? status.Self : null
  const expiry = self && typeof self === "object" && "KeyExpiry" in self &&
      typeof self.KeyExpiry === "string" ? self.KeyExpiry : ""
  const expiresAt = Date.parse(expiry)
  const hasExpiry = Number.isFinite(expiresAt) && expiresAt > 0

  if (hasExpiry && expiresAt <= now) {
    return {
      ok: false,
      message: `device key expired at ${expiry} (${status.BackendState}). ` +
        "Sign in again with tailscale up or the Tailscale app.",
    }
  }
  if (status.BackendState !== "Running") {
    return {
      ok: false,
      message: `connection state is ${status.BackendState}. Run tailscale status.`,
    }
  }
  return {
    ok: true,
    message: hasExpiry ? `connected. Device key expires at ${expiry}.` : "connected.",
  }
}

if (import.meta.main) {
  try {
    // A disconnected client can return usable JSON with a nonzero exit code.
    const result = Bun.spawnSync(["tailscale", "status", "--json"])
    const status: unknown = JSON.parse(result.stdout.toString())
    const { ok, message } = checkTailscale(status, Date.now())
    if (ok) console.log(`Tailscale: ${message}`)
    else console.error(`Tailscale: ${message}`)
    process.exitCode = ok ? 0 : 1
  } catch {
    console.error("Tailscale: could not read local status. Run tailscale status.")
    process.exitCode = 1
  }
}
