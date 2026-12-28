/**
 * Year wrap rules: attendance numbers, categories and the email template.
 * Pure code, used by the server and by the live previews in the admin.
 */

export const CATEGORY_KEYS = ["pillar", "steady", "new", "comeback", "homegrown", "familiar", "guest"] as const
export type CategoryKey = (typeof CATEGORY_KEYS)[number]
export type WrapCategory = { key: CategoryKey; name: string; message: string; limit: number; send: boolean }

/** The fixed part of each rule. `limit` is the number people can change. */
export const CATEGORY_RULES: Record<CategoryKey, { before: string; after?: string; max?: number }> = {
  pillar: { before: "Came to at least", after: "% of Sundays", max: 100 },
  steady: { before: "Came to at least", after: "% of Sundays", max: 100 },
  new: { before: "First came this year, at least", after: "visits", max: 53 },
  comeback: { before: "Came back after", after: "or more Sundays away", max: 53 },
  homegrown: { before: "Came to at least", after: "% of Sundays", max: 100 },
  familiar: { before: "Everyone else who came 2 or more times" },
  guest: { before: "Came once" },
}

export const DEFAULT_CATEGORIES: WrapCategory[] = [
  { key: "pillar", name: "Pillar", message: "You hold this house up. Thank you.", limit: 90, send: true },
  { key: "steady", name: "Steady Flame", message: "Week after week, you kept showing up.", limit: 70, send: true },
  { key: "new", name: "New Family", message: "You found us this year, and you stayed.", limit: 4, send: true },
  { key: "comeback", name: "Comeback Story", message: "You came back, and we are so glad.", limit: 8, send: true },
  { key: "homegrown", name: "Homegrown", message: "This is your home, and it shows.", limit: 40, send: true },
  { key: "familiar", name: "Familiar Face", message: "It is always good to see you.", limit: 2, send: true },
  { key: "guest", name: "Honoured Guest", message: "Thank you for visiting.", limit: 1, send: false },
]

/** People who came once never get a wrap, whatever the categories say. */
export const MIN_VISITS = 2
/** From this share of Sundays the wrap shows "out of 52" and the calendar; below it that would feel like a scolding. */
const OFTEN = 40

export type WrapStats = {
  visits: number
  /** Share of the Sundays they could have come to (from their first one, if they're new this year). */
  rate: number
  /** Most Sundays missed in a row between two visits. */
  gap: number
  /** Most Sundays in a row. */
  best: number
}

/** `weeks` has one character per recorded Sunday of the year: "1" present, "0" not. */
export function wrapStats(weeks: string, cameBefore: boolean): WrapStats {
  const at = [...weeks].flatMap((c, i) => (c === "1" ? [i] : []))
  if (!at.length) return { visits: 0, rate: 0, gap: 0, best: 0 }
  let gap = 0, run = 1, best = 1
  for (let i = 1; i < at.length; i++) {
    const missed = at[i] - at[i - 1] - 1
    gap = Math.max(gap, missed)
    run = missed ? 1 : run + 1
    best = Math.max(best, run)
  }
  const possible = weeks.length - (cameBefore ? 0 : at[0])
  return { visits: at.length, rate: (100 * at.length) / possible, gap, best }
}

/** Checked in order; the first that fits wins. */
export function categoryFor(s: WrapStats, cameBefore: boolean, categories: WrapCategory[]): WrapCategory {
  const c = Object.fromEntries(categories.map((x) => [x.key, x])) as Record<CategoryKey, WrapCategory>
  if (s.visits < MIN_VISITS) return c.guest
  if (s.rate >= c.pillar.limit && s.visits >= 10) return c.pillar
  if (s.rate >= c.steady.limit && s.visits >= 8) return c.steady
  if (!cameBefore && s.visits >= c.new.limit && s.rate >= 40) return c.new
  if (s.gap >= c.comeback.limit && s.visits >= 4) return c.comeback
  if (s.rate >= c.homegrown.limit && s.visits >= 4) return c.homegrown
  return c.familiar
}

/** Came at least twice, and their category isn't switched off. */
export function getsWrap(p: { weeks: string; cameBefore: boolean }, categories: WrapCategory[]) {
  const s = wrapStats(p.weeks, p.cameBefore)
  return s.visits >= MIN_VISITS && categoryFor(s, p.cameBefore, categories).send
}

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

/** Everything a member's wrap shows. Holds a first name and nothing else that identifies them. */
export type WrapData = {
  first: string
  year: number
  /** Month (0-11) of each recorded Sunday, matching `weeks`. */
  months: number[]
  weeks: string
  visits: number
  best: number
  topMonth: number
  topMonthVisits: number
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

export type WrapPersonInput = { firstName: string; weeks: string; cameBefore: boolean; teams: string[]; status: string }

/** "ADA" and "ada" → "Ada"; mixed case is left as typed. */
export function displayFirstName(raw: string) {
  const n = raw.trim()
  return n && (n === n.toUpperCase() || n === n.toLowerCase()) ? n.toLowerCase().replace(/(^|[\s'’-])\p{L}/gu, (m) => m.toUpperCase()) : n
}

const list = (a: string[]) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`)

export function buildWrap(p: WrapPersonInput, year: number, months: number[], categories: WrapCategory[], teamMessages: TeamMessages = {}): WrapData {
  const s = wrapStats(p.weeks, p.cameBefore)
  const cat = categoryFor(s, p.cameBefore, categories)
  const perMonth = Array<number>(12).fill(0)
  ;[...p.weeks].forEach((c, i) => { if (c === "1") perMonth[months[i]]++ })
  const topMonthVisits = Math.max(...perMonth)
  return {
    first: displayFirstName(p.firstName), year, months, weeks: p.weeks, visits: s.visits, best: s.best,
    topMonth: perMonth.indexOf(topMonthVisits), topMonthVisits, cameBefore: p.cameBefore, often: s.rate >= OFTEN,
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
