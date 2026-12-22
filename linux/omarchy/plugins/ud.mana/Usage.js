const minute = 60000
const week = 7 * 24 * 60 * minute

function countdown(ms) {
  const minutes = Math.ceil(ms / minute)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor(minutes / 60) % 24
  return (days ? days + "d " : "") +
    (days || hours ? hours + "h " : "") + minutes % 60 + "m"
}

function read(text) {
  try {
    return JSON.parse(text) || {}
  } catch (_) {
    return {}
  }
}

function snapshot(record, now) {
  const limits = Array.isArray(record.limits) ? record.limits : []
  const rows = []
  let monthly = null
  let weekly = null
  for (const limit of limits) {
    if (!limit || typeof limit.label !== "string" ||
        typeof limit.percent !== "number" || !(limit.percent >= 0)) continue
    const reset = Date.parse(limit.resetsAt)
    const expired = reset <= now
    const label = limit.label.replace(/^Weekly \(7-day\)$/i, "Weekly")
    const fraction = Math.min(1, limit.percent)
    const used = Math.round(fraction * 100)
    const row = {
      label, reset, expired, fraction, used, left: 100 - used,
      remaining: reset > now ? countdown(reset - now) : "",
      pace: /\bweekly\b/i.test(label) && reset > now && reset - now <= week
        ? 1 - (reset - now) / week : -1
    }
    if (/^weekly$/i.test(label)) weekly = row
    if (/^monthly$/i.test(label)) monthly = row
    rows.push(row)
  }
  const credit = record.resetCredits
  const expiry = Date.parse(credit && credit.nextExpiresAt)
  const stale = record.limitsStale || !record.limitsFetchedAt ||
    now - record.limitsFetchedAt > 30 * minute
  return {
    rows, weekly, monthly, stale: !!stale,
    credits: credit && Number.isInteger(credit.available) &&
      credit.available > 0 && !(expiry <= now) ? credit.available : 0,
    expiry
  }
}
