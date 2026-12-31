import { isSunday, todayLagos } from "./dates"

/** Safe to import from client components (no server code). */

export const SUNDAY_TOKEN = "sunday"
export const PHONE_ERROR = "Enter a Nigerian phone number, like 0803\u00a0123\u00a04567."

const DAY = 86400000
const LAGOS = 60 * 60 * 1000

export type EventTimes = { kind: string; active: boolean; date: Date | null; opensAt: Date | null; closesAt: Date | null }
export type EventWindow = { open: true; date: Date } | { open: false; reason: "closed" | "not_yet" | "not_sunday" }

/**
 * Whether people can check in right now, and which day it counts for.
 * A special event follows its opening and closing times, but always counts for its own day (Cross Over runs past midnight).
 * The Sunday link opens every Sunday, Lagos time.
 */
export function eventWindow(e: EventTimes, now = new Date()): EventWindow {
  if (!e.active) return { open: false, reason: "closed" }
  if (e.kind === "sunday") {
    const today = todayLagos(now)
    return isSunday(today) ? { open: true, date: today } : { open: false, reason: "not_sunday" }
  }
  if (!e.date || !e.opensAt || !e.closesAt || now >= e.closesAt) return { open: false, reason: "closed" }
  if (now < e.opensAt) return { open: false, reason: "not_yet" }
  return { open: true, date: e.date }
}

/** The first Sunday after a date. */
export const sundayAfter = (d: Date) => new Date(d.getTime() + (7 - d.getUTCDay()) * DAY)

/** "Thursday 31 December" */
export const dayName = (d: Date, year = false) =>
  `${d.toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "long" })} ${dayMonth(d)}${year ? ` ${d.getUTCFullYear()}` : ""}`
/** "3 January", kept on one line. */
export const dayMonth = (d: Date) => `${d.getUTCDate()}\u00a0${d.toLocaleDateString("en-GB", { timeZone: "UTC", month: "long" })}`

/** "8:42 pm" in Lagos. */
export function lagosTime(d: Date) {
  const l = new Date(d.getTime() + LAGOS)
  const h = l.getUTCHours()
  return `${h % 12 || 12}:${String(l.getUTCMinutes()).padStart(2, "0")}\u00a0${h < 12 ? "am" : "pm"}`
}

/** Value for a datetime-local input, in Lagos time. */
export const toLagosInput = (d: Date) => new Date(d.getTime() + LAGOS).toISOString().slice(0, 16)
/** Read a datetime-local value as Lagos time. */
export function fromLagosInput(v: string) {
  const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? new Date(`${v}:00+01:00`) : null
  return d && !Number.isNaN(d.getTime()) ? d : null
}

export type MemberRecord = {
  name: string
  /** "8:42 pm" */
  time: string
  /** "March 2024"; null when unknown or when they were here before records began. */
  since: string | null
  /** The last 52 recorded Sundays, oldest first: came or not. */
  ring: boolean[]
  came: number
  streak: number
  longest: number
  visits: number
  events: number
}

/** Work out someone's record from the recorded Sundays (oldest first) and the ones they came to. */
export function buildRecord(sundays: string[], attended: Set<string>): Pick<MemberRecord, "since" | "ring" | "came" | "streak" | "longest" | "visits"> {
  const all = sundays.map((d) => attended.has(d))
  let longest = 0, run = 0
  for (const here of all) {
    run = here ? run + 1 : 0
    longest = Math.max(longest, run)
  }
  const ring = all.slice(-52)
  const first = sundays.find((d) => attended.has(d))
  // People seen in the first month of records were probably here before it, so no date is claimed for them.
  const known = first && Date.parse(first) - Date.parse(sundays[0]) > 31 * DAY
  return {
    since: known ? new Date(`${first}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }) : null,
    ring, came: ring.filter(Boolean).length, streak: run, longest, visits: all.filter(Boolean).length,
  }
}

export type RecordView = {
  wreath: { kind: "ring"; ring: boolean[]; streak: number } | { kind: "flower"; leaves: number }
  big: number
  unit: [string, string]
  facts: { value: string; label: string }[]
}

const plural = (n: number, one: string) => (n === 1 ? one : `${one}s`)

/** What to show: a full ring for regulars, and only the Sundays they came (never the missed ones) for everyone else. */
export function recordView(r: MemberRecord): RecordView {
  const events = { value: String(r.events), label: plural(r.events, "special event") }
  if (r.came > 12) {
    const ring = { kind: "ring" as const, ring: r.ring, streak: r.streak }
    const total = `of the last ${r.ring.length}`
    return r.streak >= 2
      ? { wreath: ring, big: r.streak, unit: ["Sundays", "in a row"], facts: [{ value: String(r.came), label: `${total} Sundays` }, { value: String(r.longest), label: "longest streak" }, events] }
      : { wreath: ring, big: r.came, unit: [total, "Sundays"], facts: [{ value: String(r.longest), label: "longest streak" }, events] }
  }
  const since = r.since ? [{ value: r.since.replace(/^(\w{3})\w*/, "$1"), label: "first came" }] : []
  if (r.came > 0) {
    return {
      wreath: { kind: "flower", leaves: r.came }, big: r.came,
      unit: [plural(r.came, "Sunday"), r.came === r.visits ? "with us" : "this past year"], facts: [...since, events],
    }
  }
  const n = Math.max(1, r.events)
  return { wreath: { kind: "flower", leaves: Math.min(n, 12) }, big: n, unit: ["special", `${plural(n, "event")} with us`], facts: r.visits ? [...since, { value: String(r.visits), label: `${plural(r.visits, "Sunday")} with us` }] : [] }
}
