import { describe, expect, it } from "vitest"
import { classifySendError } from "@/lib/email"
import {
  buildWrap, categoryFor, DEFAULT_CATEGORIES, defaultTeamMessage, defaultTemplate, displayFirstName, getsWrap, looksLikeEmail, renderEmail, unknownTags, whatsappText, wrapStats,
} from "@/lib/wrap-shared"

const weeks = (f: (i: number) => boolean, n = 52) => Array.from({ length: n }, (_, i) => (f(i) ? "1" : "0")).join("")
const cat = (w: string, before = true) => categoryFor(wrapStats(w, before), before, DEFAULT_CATEGORIES).key
const months = Array.from({ length: 52 }, (_, i) => new Date(Date.UTC(2026, 0, 4 + 7 * i)).getUTCMonth())
const person = { firstName: "ADA", weeks: weeks((i) => i % 2 === 0), cameBefore: true, teams: [] as string[], status: "Member" }
const urls = { link: "https://x.test/wrapped/abc", unsubscribe: "https://x.test/wrapped/unsubscribe/abc", logo: "https://x.test/logo.png" }

describe("wrapStats", () => {
  it("finds the longest streak and the longest gap", () => expect(wrapStats("1101110001", true)).toEqual({ visits: 6, rate: 60, gap: 3, best: 3 }))
  it("counts new people from their first Sunday", () => {
    expect(wrapStats("0000011111", false).rate).toBe(100)
    expect(wrapStats("0000011111", true).rate).toBe(50)
  })
  it("handles nobody present", () => expect(wrapStats("000", true).visits).toBe(0))
})

describe("categories", () => {
  it("puts people in the first category that fits", () => {
    expect(cat(weeks((i) => i % 12 !== 3))).toBe("pillar")
    expect(cat(weeks((i) => i % 5 !== 0))).toBe("steady")
    expect(cat(weeks((i) => i > 33 && i % 2 === 0), false)).toBe("new")
    expect(cat(weeks((i) => i < 4 || i > 45))).toBe("comeback")
    expect(cat(weeks((i) => i % 2 === 0))).toBe("homegrown")
    expect(cat(weeks((i) => i === 3 || i === 5))).toBe("familiar")
    expect(cat(weeks((i) => i === 3))).toBe("guest")
  })
  it("never gives a wrap to someone who came once, even if the category is switched on", () => {
    const all = DEFAULT_CATEGORIES.map((c) => ({ ...c, send: true }))
    expect(getsWrap({ weeks: weeks((i) => i === 9), cameBefore: true }, all)).toBe(false)
    expect(getsWrap({ weeks: weeks((i) => i === 9 || i === 10), cameBefore: true }, all)).toBe(true)
  })
  it("leaves out a category that is switched off", () => {
    const off = DEFAULT_CATEGORIES.map((c) => (c.key === "homegrown" ? { ...c, send: false } : c))
    expect(getsWrap(person, off)).toBe(false)
  })
})

describe("buildWrap", () => {
  it("works out the month, teams and tone", () => {
    const w = buildWrap({ ...person, teams: ["Media Team", "Prayer Team"] }, 2026, months, DEFAULT_CATEGORIES)
    expect(w).toMatchObject({ first: "Ada", visits: 26, often: true, serving: "Media Team and Prayer Team", category: "Homegrown" })
    expect(w.topMonthVisits).toBe(3)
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

describe("templates", () => {
  const w = buildWrap(person, 2026, months, DEFAULT_CATEGORIES)
  it("fills tags in any case and links the button", () => {
    const m = renderEmail({ subject: "[first name], hi", body: "Dear [First Name]\n\n[Sundays] Sundays, [Category]\n[Button]" }, w, urls)
    expect(m.subject).toBe("Ada, hi")
    expect(m.html).toContain("26 Sundays, Homegrown")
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
