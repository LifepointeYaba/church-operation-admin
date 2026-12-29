/**
 * Year wrap rules: attendance numbers, categories and the email template.
 * Pure code, used by the server and by the live previews in the admin.
 */

/** Checked in this order. "rest" and "guest" always exist, so everyone has a category. */
export const CATEGORY_TYPES = ["percent", "new", "comeback", "rest", "guest"] as const
export type CategoryType = (typeof CATEGORY_TYPES)[number]
export type WrapCategory = { key: string; type: CategoryType; name: string; message: string; limit: number; send: boolean }

/** The fixed part of each rule. `limit` is the number people can change. */
export const CATEGORY_RULES: Record<CategoryType, { before: string; after?: string; max?: number }> = {
  percent: { before: "Came to at least", after: "% of Sundays", max: 100 },
  new: { before: "First came this year, at least", after: "visits", max: 53 },
  comeback: { before: "Came 4 or more times, and came back after", after: "or more Sundays away", max: 53 },
  rest: { before: "Everyone else who came 2 or more times" },
  guest: { before: "Came once" },
}

const percent = (key: string, limit: number, name: string, message: string): WrapCategory => ({ key, type: "percent", name, message, limit, send: true })
export const DEFAULT_CATEGORIES: WrapCategory[] = [
  percent("pillar", 90, "Pillar", "You hold this house up. Thank you."),
  percent("faithful", 80, "Faithful Heart", "Rain or shine, you were here."),
  percent("steady", 70, "Steady Flame", "Week after week, you kept showing up."),
  percent("rooted", 60, "Rooted", "You put down deep roots with us this year."),
  percent("family", 50, "True Family", "Church is better with you in it."),
  percent("homegrown", 40, "Homegrown", "This is your home, and it shows."),
  percent("bright", 30, "Bright Light", "The room is brighter when you walk in."),
  { key: "new", type: "new", name: "New Family", message: "You found us this year, and you stayed.", limit: 4, send: true },
  { key: "comeback", type: "comeback", name: "Comeback Story", message: "You came back, and we are so glad.", limit: 8, send: true },
  { key: "familiar", type: "rest", name: "Familiar Face", message: "It is always good to see you.", limit: 2, send: true },
  { key: "guest", type: "guest", name: "Honoured Guest", message: "Thank you for visiting.", limit: 1, send: false },
]

/** Percentages first, highest to lowest, then the other rules. Also fixes the field order, so two lists can be compared. */
export const orderCategories = (list: WrapCategory[]): WrapCategory[] => list
  .map(({ key, type, name, message, limit, send }) => ({ key, type, name: name.trim(), message: message.trim(), limit, send }))
  .sort((a, b) => CATEGORY_TYPES.indexOf(a.type) - CATEGORY_TYPES.indexOf(b.type) || b.limit - a.limit)

/** Ignores the order, which the database and the screen may change. */
export const sameCategories = (a: WrapCategory[], b: WrapCategory[]) => JSON.stringify(orderCategories(a)) === JSON.stringify(orderCategories(b))

/** Reads saved categories. Lists saved before categories could be added have no `type`: keep their words and limits, and add the new ones. */
export function readCategories(saved: unknown): WrapCategory[] {
  const list = Array.isArray(saved) ? (saved as WrapCategory[]) : []
  if (list.length && list.every((c) => c.type)) return orderCategories(list)
  const merged = DEFAULT_CATEGORIES.map((d) => ({ ...d, ...list.find((c) => c.key === d.key), type: d.type }))
  const kept = new Set(list.map((c) => c.key))
  return orderCategories(merged.filter((c) => c.type !== "percent" || kept.has(c.key) || !merged.some((o) => o.type === "percent" && kept.has(o.key) && o.limit === c.limit)))
}

/** Fewest Sundays that reach a percentage. */
export const sundaysFor = (percentage: number, sundays: number) => Math.max(MIN_VISITS, Math.ceil((percentage * sundays) / 100))

/** People who came once never get a wrap, whatever the categories say. */
export const MIN_VISITS = 2
/** From this share of Sundays the wrap shows "out of 52" and the calendar; below it that would feel like a scolding. */
const OFTEN = 40

export type WrapStats = {
  visits: number
  /** Every recorded Sunday of the year, whenever they started coming. */
  sundays: number
  /** Share of the Sundays since they joined. Only sets the tone of the wrap, never the category. */
  sinceJoining: number
  /** Most Sundays missed in a row between two visits. */
  gap: number
  /** Most Sundays in a row. */
  best: number
}

/** `weeks` has one character per recorded Sunday of the year: "1" present, "0" not. */
export function wrapStats(weeks: string, cameBefore: boolean): WrapStats {
  const at = [...weeks].flatMap((c, i) => (c === "1" ? [i] : []))
  if (!at.length) return { visits: 0, sundays: weeks.length, sinceJoining: 0, gap: 0, best: 0 }
  let gap = 0, run = 1, best = 1
  for (let i = 1; i < at.length; i++) {
    const missed = at[i] - at[i - 1] - 1
    gap = Math.max(gap, missed)
    run = missed ? 1 : run + 1
    best = Math.max(best, run)
  }
  const possible = weeks.length - (cameBefore ? 0 : at[0])
  return { visits: at.length, sundays: weeks.length, sinceJoining: (100 * at.length) / possible, gap, best }
}

/** The first that fits wins. Percentages are of every recorded Sunday, so someone who joined late isn't counted from their first visit. */
export function categoryFor(s: WrapStats, cameBefore: boolean, categories: WrapCategory[]): WrapCategory {
  const fits = (c: WrapCategory) => {
    if (c.type === "guest" || s.visits < MIN_VISITS) return c.type === "guest"
    if (c.type === "rest") return true
    if (!(c.limit >= 1)) return false // being typed
    if (c.type === "percent") return s.visits * 100 >= c.limit * s.sundays
    if (c.type === "new") return !cameBefore && s.visits >= c.limit
    return s.visits >= 4 && s.gap >= c.limit
  }
  return orderCategories(categories).find(fits)!
}

/** Came at least twice, and their category isn't switched off. */
export function getsWrap(p: { weeks: string; cameBefore: boolean }, categories: WrapCategory[]) {
  const s = wrapStats(p.weeks, p.cameBefore)
  return s.visits >= MIN_VISITS && categoryFor(s, p.cameBefore, categories).send
}

/* ---------- Daily sending plan ---------- */

/** Gmail allows 500 a day; this leaves room for the church's other emails. */
export const MAX_A_DAY = 400

/** Emails allowed on a sending day (1 is the first). Days past the end of the plan repeat its last number. */
export const limitForDay = (limits: number[], fallback: number, day: number) => limits[day - 1] ?? limits.at(-1) ?? fallback

/* ---------- Team messages ---------- */

export const TEAM_MESSAGE_MAX = 120
/** Words an admin has changed, by team name. */
export type TeamMessages = Record<string, string>

const ANY_TEAM = "Sunday happens because of people like you."
/** Standard words, by team name in lower case without "team" at the end. */
const TEAM_DEFAULTS: Record<string, string> = {
  "admin": "You kept everything running behind the scenes.",
  "ambience": "You set the atmosphere and made our space beautiful.",
  "bloom": "You helped people grow and flourish.",
  "carepointe": "You made sure people felt cared for.",
  "communications": "You kept everyone in the loop.",
  "community": "You keep the community together.",
  "community management": "You keep the community together.",
  "counselling": "You listened, and helped people find their way.",
  "creative": "You brought fresh ideas and beauty to our house.",
  "data management": "You made sure every person counted.",
  "facility": "You kept our home ready for everyone who walked in.",
  "financial": "You looked after what God has given us.",
  "hospitality": "You made everyone feel at home.",
  "lifepointe band": "You gave every song its heartbeat.",
  "lifepointe worship": "You led us into God’s presence, song after song.",
  "media": "You helped people see what God is doing here.",
  "missions": "You carried God’s love beyond our walls.",
  "nest": "You made a safe, warm place to grow.",
  "pastoral": "You watched over us and walked with us.",
  "prayer": "You stood in the gap and prayed for us all.",
  "production": "You made sure everything was ready before we were.",
  "protocol": "You kept our Sundays in order, with grace.",
  "service experience": "You made every Sunday feel special.",
  "teaching": "You helped us understand God’s word and live it.",
  "ushering": "You welcomed us in and helped everyone find a seat.",
  "welfare": "You made sure nobody in need was forgotten.",
  "workforce management": "You looked after the people who serve.",
}

export const defaultTeamMessage = (team: string) => TEAM_DEFAULTS[team.trim().toLowerCase().replace(/\s+team$/, "")] ?? ANY_TEAM

/** Ignores key order (the database doesn't keep it) and stray spaces. */
export const sameTeamMessages = (a: TeamMessages, b: TeamMessages) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => (a[k]?.trim() ?? "") === (b[k]?.trim() ?? ""))

/** One line per team, without repeats. */
function servingMessage(teams: string[], messages: TeamMessages) {
  return [...new Set(teams.map((t) => messages[t]?.trim() || defaultTeamMessage(t)))].join(" ") || ANY_TEAM
}

/* ---------- Church twins ---------- */

/** The person on their twin card: `same` counts the Sundays both came to and the ones both missed. `name` is their full name; early wraps may only have `first`. */
export type Twin = { first: string; name?: string; same: number }

/** Fixes each word on its own, so "ADA obi" becomes "Ada Obi", and drops placeholders like "-". */
export const displayFullName = (raw: string) => raw.trim().split(/\s+/).filter((w) => /\p{L}/u.test(w)).map(displayFirstName).join(" ")

/**
 * Puts everyone who came at least twice in pairs, by id: twins have each other, and nobody is given out twice.
 * Exact matches are paired first, then the closest pair left, and so on; then partners are swapped wherever
 * that helps, so the last people paired don't get poor matches. With an odd number, the last one joins a pair
 * to make a circle of three. The same people always give the same twins, in any order.
 */
export function findTwins(people: { id: number; firstName: string; name: string; weeks: string }[]): Map<number, Twin> {
  const pool = people.map((p) => ({ id: p.id, first: displayFirstName(p.firstName), name: displayFullName(p.name), came: [...p.weeks].map((c) => c === "1") }))
    .filter((p) => p.first && p.came.filter(Boolean).length >= MIN_VISITS).sort((a, b) => a.id - b.id)
  const n = pool.length
  const same = pool.map(() => new Array<number>(n).fill(0)), score = pool.map(() => new Array<number>(n).fill(0))
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const x = pool[a].came, y = pool[b].came
    let matched = 0, together = 0
    for (let i = 0; i < x.length; i++) if (x[i] === y[i]) { matched++; if (x[i]) together++ }
    same[a][b] = same[b][a] = matched
    // Squared, so one poor match costs more than two slightly weaker ones. Never having been there together is the last resort.
    // A twin with your own first name reads like a mistake, so that is avoided too.
    const namesake = pool[a].first.toLowerCase() === pool[b].first.toLowerCase()
    score[a][b] = score[b][a] = together / 100 - (x.length - matched) ** 2 - (together ? 0 : 10_000) - (namesake ? 1_000 : 0)
  }
  const twin = new Array<number>(n).fill(-1)
  const pair = (a: number, b: number) => { twin[a] = b; twin[b] = a }
  const exact = (a: number, b: number) => same[a][b] === pool[a].came.length
  const pairs = pool.flatMap((_, a) => pool.slice(a + 1).map((_, k) => [a, a + 1 + k] as const))
    .sort(([a, b], [c, d]) => Number(exact(c, d)) - Number(exact(a, b)) || score[c][d] - score[a][b])
  for (const [a, b] of pairs) if (twin[a] < 0 && twin[b] < 0) pair(a, b)

  const fixed = (a: number) => twin[a] < 0 || exact(a, twin[a])
  for (let round = 0, better = true; better && round < 50; round++) {
    better = false
    for (let a = 0; a < n; a++) for (let c = a + 1; c < n; c++) {
      if (fixed(a) || fixed(c) || twin[a] === c) continue
      const b = twin[a], d = twin[c]
      const one = score[a][c] + score[b][d], two = score[a][d] + score[b][c]
      if (Math.max(one, two) <= score[a][b] + score[c][d] + 1e-6) continue
      if (one >= two) { pair(a, c); pair(b, d) } else { pair(a, d); pair(b, c) }
      better = true
    }
  }

  const last = twin.indexOf(-1)
  if (last >= 0 && n > 2) {
    // The pair that suits them best, breaking up an exact one only if there is no other.
    const cost = (a: number) => score[a][twin[a]] - score[a][last] - score[last][twin[a]] + (exact(a, twin[a]) ? 1e6 : 0)
    const a = pool.map((_, x) => x).filter((x) => x !== last).reduce((best, x) => (cost(x) < cost(best) ? x : best))
    twin[last] = twin[a]
    twin[a] = last
  }
  return new Map(pool.flatMap((p, a) => (twin[a] < 0 ? [] : [[p.id, { first: pool[twin[a]].first, name: pool[twin[a]].name, same: same[a][twin[a]] }] as const])))
}

/** Everything a member's wrap shows. Holds their first name and their twin's full name, and nothing else that identifies anyone. */
export type WrapData = {
  first: string
  year: number
  /** Month (0-11) of each recorded Sunday, matching `weeks`. */
  months: number[]
  weeks: string
  visits: number
  best: number
  /** Missing on wraps made before this card, and null if nobody else came twice. */
  twin?: Twin | null
  cameBefore: boolean
  /** Came often enough for "out of 52" and the calendar. */
  often: boolean
  /** Teams they serve with, or null. */
  serving: string | null
  /** Missing on wraps made before teams had their own words. */
  servingMessage?: string
  category: string
  message: string
}

export type WrapPersonInput = { firstName: string; weeks: string; cameBefore: boolean; teams: string[]; status: string; twin: Twin | null }

/** "ADA" and "ada" → "Ada"; mixed case is left as typed. */
export function displayFirstName(raw: string) {
  const n = raw.trim()
  return n && (n === n.toUpperCase() || n === n.toLowerCase()) ? n.toLowerCase().replace(/(^|[\s'’-])\p{L}/gu, (m) => m.toUpperCase()) : n
}

const list = (a: string[]) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`)

export function buildWrap(p: WrapPersonInput, year: number, months: number[], categories: WrapCategory[], teamMessages: TeamMessages = {}): WrapData {
  const s = wrapStats(p.weeks, p.cameBefore)
  const cat = categoryFor(s, p.cameBefore, categories)
  return {
    first: displayFirstName(p.firstName), year, months, weeks: p.weeks, visits: s.visits, best: s.best,
    twin: p.twin, cameBefore: p.cameBefore, often: s.sinceJoining >= OFTEN,
    serving: p.teams.length ? list(p.teams) : p.status === "Worker" ? "the LifePointe team" : null,
    servingMessage: servingMessage(p.teams, teamMessages),
    category: cat.name, message: cat.message,
  }
}

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/* ---------- Email and WhatsApp templates ---------- */

export const EMAIL_TAGS = ["[First Name]", "[Sundays]", "[Category]", "[Button]"]
export const WHATSAPP_TAGS = ["[First Name]", "[Sundays]", "[Category]", "[Link]"]

export const defaultTemplate = (year: number) => ({
  subject: `[First Name], your ${year} Wrapped is here`,
  body: `Dear [First Name],

What a year it’s been! ❤️

As ${year} comes to a close, we’re taking a moment to reflect on the moments, memories, milestones, and experiences that made this year special.

From unforgettable moments in God’s presence to the friendships we’ve built and the Sundays we’ve MVP’d, every moment has been part of our story.

And now, it’s time to relive it!

Your ${year} Wrapped is here! Get ready to discover highlights from your year, celebrate your journey, and see just how much of our church story you were part of.

[Button]

As we look forward to ${year + 1}, one thing remains certain: the best is yet to come!

Thank you for being part of the family. Here’s to an even greater year ahead!

With love,
LifePointe Yaba`,
  whatsapp: `Hi [First Name], your ${year} Wrapped from LifePointe Yaba is here! You were with us on [Sundays] Sundays. See it here: [Link]`,
})

type TagValues = Pick<WrapData, "first" | "visits" | "category">

export function fillTags(text: string, w: TagValues) {
  const v: Record<string, string> = { "first name": w.first, sundays: String(w.visits), category: w.category }
  return text.replace(/\[(first name|sundays|category)\]/gi, (_, k: string) => v[k.toLowerCase()])
}

/** Tags that won't fill in, e.g. a typo like [Frist Name]. */
export function unknownTags(text: string, known: string[]) {
  const ok = new Set(known.map((t) => t.toLowerCase()))
  return [...new Set(text.match(/\[[^\]\n]*\]/g) ?? [])].filter((t) => !ok.has(t.toLowerCase()))
}

/** The message with their link; it is added at the end if someone removed the tag. */
export function whatsappText(template: string, w: TagValues, link: string) {
  const t = fillTags(template, w)
  return /\[link\]/i.test(t) ? t.replace(/\[link\]/gi, () => link) : `${t.trim()} ${link}`
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** The finished email. The button is added at the end if someone removed the tag, so the link is never lost. */
export function renderEmail(t: { subject: string; body: string }, w: TagValues & Pick<WrapData, "year">, urls: { link: string; logo: string; unsubscribe: string }) {
  const body = /\[button\]/i.test(t.body) ? t.body : `${t.body.trim()}\n\n[Button]`
  const parts = body.replace(/\r\n/g, "\n").split(/(\[button\])|\n\s*\n/i).map((x) => x?.trim()).filter((x): x is string => !!x)
  const isButton = (x: string) => /^\[button\]$/i.test(x)
  const label = `See my ${w.year}`
  const html = parts.map((x) => isButton(x)
    ? `<p style="margin:24px 0"><a href="${esc(urls.link)}" style="display:inline-block;background:#c2410c;color:#ffffff;font-weight:bold;text-decoration:none;padding:14px 24px;border-radius:12px">${label}</a></p>`
    : `<p style="margin:0 0 16px">${esc(fillTags(x, w)).replace(/\n/g, "<br>")}</p>`).join("\n")
  return {
    subject: fillTags(t.subject, w).replace(/\s+/g, " ").trim(),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#fbe3d6"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbe3d6"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px"><tr><td style="padding:28px 24px;font-family:Nunito,Arial,sans-serif;font-size:16px;line-height:1.5;color:#2a2a2a">
<img src="${esc(urls.logo)}" alt="LifePointe Yaba" width="52" height="52" style="display:block;margin:0 0 20px">
${html}
<p style="margin:28px 0 0;font-size:13px;color:#5c544d">You’re getting this because you worshipped with us in ${w.year}. <a href="${esc(urls.unsubscribe)}" style="color:#5c544d">Unsubscribe</a></p>
</td></tr></table></td></tr></table></body></html>`,
    text: `${parts.map((x) => (isButton(x) ? `${label}: ${urls.link}` : fillTags(x, w))).join("\n\n")}\n\nUnsubscribe: ${urls.unsubscribe}`,
  }
}

export const looksLikeEmail = (s: string | null | undefined): s is string => /^[^@\s,;]+@[^@\s,;]+\.[a-z]{2,}$/i.test((s ?? "").trim())
