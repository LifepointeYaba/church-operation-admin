import { describe, expect, it } from "vitest"
import { buildRecord, eventWindow, fromLagosInput, lagosTime, recordView, sundayAfter, toLagosInput, type MemberRecord } from "@/lib/checkin-shared"
import { formWindow } from "@/lib/first-timers"
import { eventInput } from "@/lib/checkin"
import { isNigerianMobile, normalizePhone } from "@/lib/phone"

const d = (iso: string) => new Date(`${iso}T00:00:00Z`)
const at = (lagos: string) => fromLagosInput(lagos)!
const crossOver = { kind: "special", active: true, date: d("2026-12-31"), opensAt: at("2026-12-31T18:00"), closesAt: at("2027-01-01T03:00") }

describe("eventWindow", () => {
  it("opens and closes at the set Lagos times", () => {
    expect(eventWindow(crossOver, at("2026-12-31T17:59"))).toEqual({ open: false, reason: "not_yet" })
    expect(eventWindow(crossOver, at("2026-12-31T18:00"))).toMatchObject({ open: true })
    expect(eventWindow(crossOver, at("2027-01-01T03:00"))).toEqual({ open: false, reason: "closed" })
  })
  it("still counts for the event day after midnight", () => {
    expect(eventWindow(crossOver, at("2027-01-01T01:30"))).toEqual({ open: true, date: d("2026-12-31") })
  })
  it("can be closed by hand", () => expect(eventWindow({ ...crossOver, active: false }, at("2026-12-31T20:00")).open).toBe(false))
  it("opens the Sunday link on Sundays only, Lagos time", () => {
    const sunday = { kind: "sunday", active: true, date: null, opensAt: null, closesAt: null }
    expect(eventWindow(sunday, at("2027-01-02T23:59"))).toEqual({ open: false, reason: "not_sunday" })
    expect(eventWindow(sunday, at("2027-01-03T00:00"))).toEqual({ open: true, date: d("2027-01-03") })
    expect(eventWindow(sunday, at("2027-01-03T23:59"))).toEqual({ open: true, date: d("2027-01-03") })
    expect(eventWindow(sunday, at("2027-01-04T00:00")).open).toBe(false)
  })
})

describe("first-timer form of a special event", () => {
  const event = { ...crossOver, id: 1, token: "t", name: "Cross Over to Takeover", createdById: null, createdAt: new Date() }
  const link = { active: true, serviceDate: d("2026-12-31"), event }
  it("follows the event's times", () => {
    expect(formWindow(link, at("2026-12-31T10:00"))).toEqual({ open: false, reason: "not_yet" })
    expect(formWindow(link, at("2027-01-01T01:00")).open).toBe(true)
    expect(formWindow(link, at("2027-01-01T04:00"))).toEqual({ open: false, reason: "closed" })
  })
  it("leaves Sunday links as they were", () => {
    const sunday = { active: true, serviceDate: d("2027-01-03"), event: null }
    expect(formWindow(sunday, at("2027-01-02T09:00")).open).toBe(true)
    expect(formWindow(sunday, at("2027-01-04T00:01")).open).toBe(false)
  })
})

describe("times", () => {
  it("shows Lagos time", () => {
    expect(lagosTime(at("2026-12-31T20:42"))).toBe("8:42\u00a0pm")
    expect(lagosTime(at("2027-01-01T00:05"))).toBe("12:05\u00a0am")
    expect(toLagosInput(at("2026-12-31T18:00"))).toBe("2026-12-31T18:00")
  })
  it("finds the next Sunday", () => {
    expect(sundayAfter(d("2026-12-31"))).toEqual(d("2027-01-03"))
    expect(sundayAfter(d("2027-01-03"))).toEqual(d("2027-01-10"))
  })
  it("rejects a closing time before the opening time", () => {
    const v = { name: "Cross Over", date: "2026-12-31", opens: "2026-12-31T18:00", closes: "2026-12-31T03:00" }
    expect(eventInput.safeParse(v).success).toBe(false)
    expect(eventInput.safeParse({ ...v, closes: "2027-01-01T03:00" }).success).toBe(true)
  })
})

describe("isNigerianMobile", () => {
  const ok = (v: string) => isNigerianMobile(normalizePhone(v).phoneKey)
  it("accepts Nigerian mobile numbers however they are typed", () => {
    for (const v of ["08031234567", "0803 123 4567", "+234 803 123 4567", "2348031234567", "8031234567", "07031234567", "08131234567", "09031234567", "09131234567"]) expect(ok(v), v).toBe(true)
  })
  it("refuses the rest", () => {
    for (const v of ["", "0803123456", "080312345678", "01234567890", "06031234567", "02012345678", "+447911123456", "abc"]) expect(ok(v), v).toBe(false)
  })
})

describe("records", () => {
  const sundays = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2025, 10, 9) + i * 7 * 86400000).toISOString().slice(0, 10))
  const rec = (attended: string[], events = 0): MemberRecord => ({ name: "Tolu Sample", time: "", events, ...buildRecord(sundays, new Set(attended)) })
  it("counts the streak, longest streak and last 52", () => {
    const r = rec(sundays.filter((_, i) => i !== 40))
    expect(r).toMatchObject({ streak: 19, longest: 40, came: 51, visits: 59, since: null })
    expect(recordView(r)).toMatchObject({ big: 19, unit: ["Sundays", "in a row"], wreath: { kind: "ring", streak: 19 } })
  })
  it("never shows a zero streak", () => expect(recordView(rec(sundays.slice(0, -1)))).toMatchObject({ big: 51, unit: ["of the last 52", "Sundays"] }))
  it("shows only the Sundays they came for people who come less often", () => {
    const v = recordView(rec([sundays[30], sundays[50]], 1))
    expect(v).toMatchObject({ big: 2, unit: ["Sundays", "with us"], wreath: { kind: "flower", leaves: 2 } })
    expect(JSON.stringify(v)).not.toMatch(/last 52|streak/)
  })
  it("works for someone with no Sundays yet", () => expect(recordView(rec([], 1))).toMatchObject({ big: 1, unit: ["special", "event with us"], facts: [] }))
  it("only claims a start date when it is known", () => expect(rec([sundays[30]]).since).toBe("June 2026"))
})
