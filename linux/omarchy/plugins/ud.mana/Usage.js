// @ts-check

/**
 * @typedef {{label: string, percent: number, resetsAt?: string}} UsageLimit
 * @typedef {{available: number, nextExpiresAt?: string}} ResetCredits
 * @typedef {Object} UsageRecord
 * @property {UsageLimit[]} [limits]
 * @property {number} [limitsFetchedAt]
 * @property {boolean} [limitsStale]
 * @property {ResetCredits} [resetCredits]
 *
 * @typedef {Object} Meter
 * @property {string} label
 * @property {number} reset Local display uses epoch milliseconds, NaN if unknown.
 * @property {boolean} expired
 * @property {number} remainingFraction
 * @property {number} used
 * @property {number} left
 * @property {string} remaining
 * @property {number} pace Target fraction remaining, or -1 to hide the marker.
 *
 * @typedef {Object} Snapshot
 * @property {Meter[]} rows
 * @property {Meter | null} weekly
 * @property {Meter | null} monthly
 * @property {boolean} stale
 * @property {number} credits
 * @property {number} expiry
 */

const minute = 60000
const week = 7 * 24 * 60 * minute

/** @param {number} ms @returns {string} */
function countdown(ms) {
  const minutes = Math.ceil(ms / minute)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor(minutes / 60) % 24
  return (days ? days + "d " : "") +
    (days || hours ? hours + "h " : "") + minutes % 60 + "m"
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** @param {string} text @returns {UsageRecord} */
function read(text) {
  /** @type {unknown} */
  let raw
  try {
    raw = JSON.parse(text)
  } catch (_) {
    return {}
  }
  if (!isObject(raw)) return {}

  /** @type {UsageRecord} */
  const record = {}
  if (Array.isArray(raw.limits)) {
    record.limits = []
    for (const limit of raw.limits) {
      if (!isObject(limit) || typeof limit.label !== "string" ||
          !limit.label.trim() || typeof limit.percent !== "number" ||
          !Number.isFinite(limit.percent) || limit.percent < 0) continue
      record.limits.push({
        label: limit.label,
        percent: limit.percent,
        resetsAt: typeof limit.resetsAt === "string" ? limit.resetsAt : undefined,
      })
    }
  }
  if (typeof raw.limitsFetchedAt === "number" && Number.isFinite(raw.limitsFetchedAt))
    record.limitsFetchedAt = raw.limitsFetchedAt
  if (typeof raw.limitsStale === "boolean") record.limitsStale = raw.limitsStale
  const credit = raw.resetCredits
  if (isObject(credit) && typeof credit.available === "number" &&
      Number.isInteger(credit.available) && credit.available > 0) {
    record.resetCredits = {
      available: credit.available,
      nextExpiresAt: typeof credit.nextExpiresAt === "string"
        ? credit.nextExpiresAt : undefined,
    }
  }
  return record
}

/**
 * @param {UsageRecord} record
 * @param {number} now
 * @returns {Snapshot}
 */
function snapshot(record, now) {
  /** @type {Meter[]} */
  const rows = []
  let monthly = null
  let weekly = null
  for (const limit of record.limits || []) {
    const reset = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN
    const expired = reset <= now
    const label = limit.label.replace(/^Weekly \(7-day\)$/i, "Weekly")
    const fraction = Math.min(1, limit.percent)
    const used = Math.round(fraction * 100)
    const row = {
      label, reset, expired, used, left: 100 - used,
      remainingFraction: expired ? 0 : 1 - fraction,
      remaining: reset > now ? countdown(reset - now) : "",
      pace: /\bweekly\b/i.test(label) && reset > now && reset - now <= week
        ? (reset - now) / week : -1
    }
    if (/^weekly$/i.test(label)) weekly = row
    if (/^monthly$/i.test(label)) monthly = row
    rows.push(row)
  }
  const credit = record.resetCredits
  const expiry = credit && credit.nextExpiresAt ? Date.parse(credit.nextExpiresAt) : NaN
  const stale = record.limitsStale || !record.limitsFetchedAt ||
    now - record.limitsFetchedAt > 30 * minute
  return {
    rows, weekly, monthly, stale: !!stale,
    credits: credit && !(expiry <= now) ? credit.available : 0,
    expiry
  }
}
