import { describe, expect, it } from "vitest"
import { classifySendError } from "@/lib/email"
import { categoriesInput } from "@/lib/wrap"
import {
  buildWrap, categoryFor, DEFAULT_CATEGORIES, defaultTeamMessage, defaultTemplate, displayFirstName, displayFullName, findTwins, getsWrap, limitForDay, looksLikeEmail, readCategories, sundaysFor, renderEmail, unknownTags, whatsappText, wrapStats,
} from "@/lib/wrap-shared"

const weeks = (f: (i: number) => boolean, n = 52) => Array.from({ length: n }, (_, i) => (f(i) ? "1" : "0")).join("")
const cat = (w: string, before = true) => categoryFor(wrapStats(w, before), before, DEFAULT_CATEGORIES).key
const months = Array.from({ length: 52 }, (_, i) => new Date(Date.UTC(2026, 0, 4 + 7 * i)).getUTCMonth())
const person = { firstName: "ADA", weeks: weeks((i) => i % 2 === 0), cameBefore: true, teams: [] as string[], status: "Member", twin: null }
const urls = { link: "https://x.test/wrapped/abc", unsubscribe: "https://x.test/wrapped/unsubscribe/abc", logo: "https://x.test/logo.png" }

describe("wrapStats", () => {
  it("finds the longest streak and the longest gap", () => expect(wrapStats("1101110001", true)).toEqual({ visits: 6, sundays: 10, sinceJoining: 60, gap: 3, best: 3 }))
  it("knows how often someone came since joining", () => {
    expect(wrapStats("0000011111", false).sinceJoining).toBe(100)
    expect(wrapStats("0000011111", true).sinceJoining).toBe(50)
  })
  it("handles nobody present", () => expect(wrapStats("000", true).visits).toBe(0))
})

describe("categories", () => {
  it("puts people in the first category that fits", () => {
    // Fewest Sundays out of 52 for 90, 80, 70, 60, 50, 40 and 30%, and one fewer.
    const first = (n: number) => cat(weeks((i) => i < n))
    expect([47, 42, 37, 32, 26, 21, 16].map(first)).toEqual(["pillar", "faithful", "steady", "rooted", "family", "homegrown", "bright"])
    expect([46, 41, 36, 31, 25, 20, 15].map(first)).toEqual(["faithful", "steady", "rooted", "family", "homegrown", "bright", "familiar"])
    expect([90, 80, 70, 60, 50, 40, 30].map((p) => sundaysFor(p, 52))).toEqual([47, 42, 37, 32, 26, 21, 16])
    expect(cat(weeks((i) => i > 33 && i % 2 === 0), false)).toBe("new")
    expect(cat(weeks((i) => i < 4 || i > 45))).toBe("comeback")
    expect(cat(weeks((i) => i === 3 || i === 5))).toBe("familiar")
    expect(cat(weeks((i) => i === 3))).toBe("guest")
  })
  it("counts from every Sunday of the year, not from someone's first one", () => {
    const joinedInJuly = weeks((i) => i >= 26)
    expect(cat(joinedInJuly, false)).toBe("family")
    expect(cat(joinedInJuly, true)).toBe("family")
  })
  it("works with added and deleted categories, in any order", () => {
    const mine = [{ key: "x", type: "percent" as const, name: "Half", message: "", limit: 55, send: true }, ...DEFAULT_CATEGORIES.filter((c) => c.type === "rest" || c.type === "guest")].reverse()
    const of = (n: number) => categoryFor(wrapStats(weeks((i) => i < n), true), true, mine).name
    expect([52, 29, 28, 2, 1].map(of)).toEqual(["Half", "Half", "Familiar Face", "Familiar Face", "Honoured Guest"])
  })
  it("keeps the words and limits of lists saved before categories could be added", () => {
    const old = [{ key: "pillar", name: "Rock", message: "Hi", limit: 95, send: true }, { key: "steady", name: "Steady Flame", message: "", limit: 80, send: false }]
    const now = readCategories(old)
    expect(now[0]).toMatchObject({ name: "Rock", limit: 95, type: "percent" })
    expect(now.filter((c) => c.limit === 80).map((c) => c.name)).toEqual(["Steady Flame"])
    expect(readCategories(JSON.parse(JSON.stringify(now)))).toEqual(now)
    expect(readCategories([])).toEqual(DEFAULT_CATEGORIES)
  })
  it("refuses two categories with the same name or percentage, or a missing fallback", () => {
    const bad = (f: (c: typeof DEFAULT_CATEGORIES) => typeof DEFAULT_CATEGORIES) => categoriesInput.safeParse(f(DEFAULT_CATEGORIES)).success
    expect(bad((c) => c)).toBe(true)
    expect(bad((c) => c.map((x) => (x.key === "steady" ? { ...x, limit: 90 } : x)))).toBe(false)
    expect(bad((c) => c.map((x) => (x.key === "steady" ? { ...x, name: "pillar" } : x)))).toBe(false)
    expect(bad((c) => c.filter((x) => x.type !== "rest"))).toBe(false)
  })
  it("never gives a wrap to someone who came once, even if the category is switched on", () => {
    const all = DEFAULT_CATEGORIES.map((c) => ({ ...c, send: true }))
    expect(getsWrap({ weeks: weeks((i) => i === 9), cameBefore: true }, all)).toBe(false)
    expect(getsWrap({ weeks: weeks((i) => i === 9 || i === 10), cameBefore: true }, all)).toBe(true)
  })
  it("leaves out a category that is switched off", () => {
    const off = DEFAULT_CATEGORIES.map((c) => (c.key === "family" ? { ...c, send: false } : c))
    expect(getsWrap(person, off)).toBe(false)
  })
})

describe("buildWrap", () => {
  it("works out the teams and tone", () => {
    const w = buildWrap({ ...person, teams: ["Media Team", "Prayer Team"] }, 2026, months, DEFAULT_CATEGORIES)
    expect(w).toMatchObject({ first: "Ada", visits: 26, often: true, serving: "Media Team and Prayer Team", category: "True Family" })
  })
  it("treats a Worker with no team recorded as serving", () => expect(buildWrap({ ...person, status: "Worker" }, 2026, months, DEFAULT_CATEGORIES).serving).toBeTruthy())
  it("uses each team's own words, and an admin's words over the standard ones", () => {
    const words = (teams: string[], own = {}) => buildWrap({ ...person, teams }, 2026, months, DEFAULT_CATEGORIES, own).servingMessage
    expect(words(["Community Management"])).toBe("You keep the community together.")
    expect(words(["Community Management", "Community Team"])).toBe("You keep the community together.")
    expect(words(["Media Team", "Prayer Team"], { "Media Team": "Great shots!" })).toBe(`Great shots! ${defaultTeamMessage("prayer")}`)
    expect(words(["Media Team"], { "Media Team": "  " })).toBe(defaultTeamMessage("Media Team"))
    expect(words(["Brand New Team"])).toBe("Sunday happens because of people like you.")
  })
  it("only fixes names typed in one case", () => {
    expect(displayFirstName("mary-jane")).toBe("Mary-Jane")
    expect(displayFirstName("McDonald")).toBe("McDonald")
  })
})

describe("limitForDay", () => {
  it("follows the plan, repeats its last number and falls back when there is no plan", () => {
    expect([1, 2, 3, 9].map((d) => limitForDay([50, 100], 30, d))).toEqual([50, 100, 100, 100])
    expect(limitForDay([], 30, 4)).toBe(30)
  })
})

describe("findTwins", () => {
  const p = (id: number, weeks: string, firstName = `P${id}`) => ({ id, firstName, name: `${firstName} Obi`, weeks })
  const idOf = (t: ReturnType<typeof findTwins>, id: number) => Number(t.get(id)!.first.slice(1))
  const crowd = (n: number, seed: number) => {
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    return Array.from({ length: n }, (_, i) => { const often = rnd(); return p(i + 1, `11${weeks(() => rnd() < often, 50)}`) })
  }
  it("pairs exact matches first and counts Sundays both came or both missed", () => {
    const t = findTwins([p(1, "110000"), p(2, "110000", "ADA"), p(3, "111000"), p(4, "111100")])
    expect(t.get(1)).toMatchObject({ first: "Ada", same: 6 })
    expect(t.get(2)).toMatchObject({ first: "P1", same: 6 })
    expect(t.get(3)).toMatchObject({ first: "P4", same: 5 })
    expect(t.get(4)).toMatchObject({ first: "P3", same: 5 })
  })
  it("gives everyone a different twin who has them back, with one circle of three if the number is odd", () => {
    for (const n of [2, 3, 4, 5, 60, 81]) {
      const people = [...crowd(n, n), p(901, weeks((i) => i < 9)), p(902, weeks((i) => i < 9))]
      const all = findTwins(people)
      expect(all.size).toBe(n + 2)
      expect(new Set([...all.values()].map((t) => t.first)).size).toBe(n + 2)
      const oneWay = [...all.keys()].filter((id) => idOf(all, idOf(all, id)) !== id)
      expect([...all.keys()].some((id) => idOf(all, id) === id)).toBe(false)
      expect(oneWay.length).toBe(n % 2 ? 3 : 0)
      expect(idOf(all, 901)).toBe(902)
      expect(idOf(all, 902)).toBe(901)
      expect(new Map([...findTwins([...people].reverse())].sort(([a], [b]) => a - b))).toEqual(all)
    }
  })
  it("uses an exact pair for the circle of three only when there is no other", () => {
    const t = findTwins([p(1, "1100"), p(2, "1100"), p(3, "1110")])
    expect([1, 2, 3].map((i) => idOf(t, i)).sort()).toEqual([1, 2, 3])
    expect([1, 2, 3].some((i) => idOf(t, i) === i)).toBe(false)
  })
  it("gives the twin's full name, tidied up", () => {
    const t = findTwins([p(1, "1100"), { id: 2, firstName: "ADA", name: "ADA  obi-okoro", weeks: "1100" }])
    expect(t.get(1)).toEqual({ first: "Ada", name: "Ada Obi-Okoro", same: 4 })
    expect(displayFullName("Ada -")).toBe("Ada")
    expect(displayFullName("Taiwo (Peace) McDonald")).toBe("Taiwo (Peace) McDonald")
  })
  it("never uses or matches people who came once", () => {
    const t = findTwins([p(1, "1100"), p(2, "1000"), p(3, "0011")])
    expect(t.get(1)?.first).toBe("P3")
    expect(t.has(2)).toBe(false)
    expect(findTwins([p(1, "1100"), p(2, "1000")]).size).toBe(0)
  })
  it("avoids a twin with the same first name", () => {
    const t = findTwins([p(1, "111000", "Tolu"), p(2, "111100", "tolu"), p(3, "111110", "Ada"), p(4, "011110", "Bola")])
    expect(t.get(1)?.first).not.toBe("Tolu")
    expect(t.get(2)?.first).not.toBe("Tolu")
  })
})

describe("templates", () => {
  const w = buildWrap(person, 2026, months, DEFAULT_CATEGORIES)
  it("fills tags in any case and links the button", () => {
    const m = renderEmail({ subject: "[first name], hi", body: "Dear [First Name]\n\n[Sundays] Sundays, [Category]\n[Button]" }, w, urls)
    expect(m.subject).toBe("Ada, hi")
    expect(m.html).toContain("26 Sundays, True Family")
    expect(m.html.match(/wrapped\/abc"/g)).toHaveLength(1)
    expect(m.text).toContain(`See my 2026: ${urls.link}`)
  })
  it("adds the button back when it was removed", () => expect(renderEmail({ subject: "s", body: "Hi" }, w, urls).html).toContain(urls.link))
  it("never lets names or text become HTML", () => {
    const m = renderEmail({ subject: "s", body: "<script>x</script> [First Name]" }, { ...w, first: "<b>" }, urls)
    expect(m.html).not.toMatch(/<script>|<b>/)
  })
  it("has no unknown tags in the standard template, and spots typos", () => {
    const t = defaultTemplate(2026)
    expect(unknownTags(t.subject + t.body, ["[First Name]", "[Button]"])).toEqual([])
    expect(unknownTags("Hi [Nmae]", ["[First Name]"])).toEqual(["[Nmae]"])
  })
  it("always includes the link on WhatsApp", () => {
    expect(whatsappText("Hi [First Name] [Link]", w, "L")).toBe("Hi Ada L")
    expect(whatsappText("Hi", w, "L")).toBe("Hi L")
  })
  it("checks email addresses", () => {
    expect(looksLikeEmail("a@b.co")).toBe(true)
    for (const bad of ["", null, "a@b", "a b@c.com", "a@b.com,c@d.com"]) expect(looksLikeEmail(bad)).toBe(false)
  })
})

describe("classifySendError", () => {
  it("only calls an email failed when the server refused it", () => {
    expect(classifySendError({ code: "EENVELOPE", responseCode: 550, response: "550 5.1.1 no such user" }).kind).toBe("failed")
    expect(classifySendError({ code: "EMESSAGE", responseCode: 550, response: "550-5.4.5 Daily user sending limit exceeded" }).kind).toBe("stop")
    expect(classifySendError({ code: "EAUTH", responseCode: 535 }).kind).toBe("stop")
    expect(classifySendError({ responseCode: 421, response: "421 try later" }).kind).toBe("stop")
  })
  it("says check when the connection dropped, because the email may have gone", () => {
    for (const code of ["ECONNECTION", "ETIMEDOUT", "ESOCKET", undefined]) expect(classifySendError({ code }).kind).toBe("check")
  })
})
