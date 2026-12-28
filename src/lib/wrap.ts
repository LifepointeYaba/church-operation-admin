import { createHash, randomBytes } from "node:crypto"
import { Prisma, type WrapCampaign } from "@prisma/client"
import { z } from "zod"
import { prisma } from "./db"
import { isoDate, todayLagos } from "./dates"
import { classifySendError, openMailer, type Mail } from "./email"
import {
  buildWrap, getsWrap, findTwins, limitForDay, orderCategories, readCategories, CATEGORY_RULES, CATEGORY_TYPES, DEFAULT_CATEGORIES, MAX_A_DAY, TEAM_MESSAGE_MAX, defaultTemplate, MIN_VISITS, renderEmail,
  type CategoryType, type TeamMessages, type Twin, type WrapCategory, type WrapData,
} from "./wrap-shared"

/** Test links stop working after this long. */
const TEST_LINK_DAYS = 7
/** An email still marked "sending" after this long was cut off (the server stopped); we can't tell if it went out. */
const STUCK_MINUTES = 5
const MAX_TESTS_PER_DAY = 30

const newToken = () => randomBytes(18).toString("base64url")

/* ---------- Campaign ---------- */

/** Years with attendance, newest first. */
export async function wrapYears(): Promise<number[]> {
  const rows = await prisma.$queryRaw<{ y: number }[]>`
    SELECT DISTINCT EXTRACT(YEAR FROM s.date)::int AS y FROM services s
    WHERE s.record_taken AND s.date <= ${todayLagos()}::date AND EXISTS (SELECT 1 FROM attendance a WHERE a.service_id = s.id) ORDER BY 1 DESC`
  return rows.map((r) => r.y)
}

/** In January and February people are still sending last year's wrap. */
export function defaultWrapYear(years: number[], today = todayLagos()) {
  const y = today.getUTCMonth() < 2 ? today.getUTCFullYear() - 1 : today.getUTCFullYear()
  return years.includes(y) ? y : years[0] ?? y
}

export type Campaign = Omit<WrapCampaign, "categories" | "teamMessages"> & { categories: WrapCategory[]; teamMessages: TeamMessages }
const typed = (c: WrapCampaign): Campaign => ({ ...c, categories: readCategories(c.categories), teamMessages: (c.teamMessages ?? {}) as TeamMessages, dayLimits: c.dayLimits ?? [] })

/** The year's campaign, created with the standard template the first time. */
export async function getCampaign(year: number): Promise<Campaign> {
  const found = await prisma.wrapCampaign.findUnique({ where: { year } })
  if (found) return typed(found)
  return typed(await prisma.wrapCampaign.upsert({
    where: { year }, update: {},
    create: { year, ...defaultTemplate(year), categories: DEFAULT_CATEGORIES },
  }))
}

export const templateHash = (t: { subject: string; body: string }) => createHash("sha256").update(`${t.subject}\n${t.body}`).digest("hex")
export const isTested = (c: Pick<Campaign, "testedHash" | "subject" | "body">) => c.testedHash === templateHash(c)

export const templateInput = z.object({
  subject: z.string().trim().min(1, "Write a subject").max(150, "Keep the subject under 150 characters"),
  body: z.string().trim().min(1, "Write the message").max(10_000, "The message is too long"),
  whatsapp: z.string().trim().min(1, "Write the WhatsApp message").max(1_500, "The WhatsApp message is too long"),
})

export const categoriesInput = z.array(z.object({
  key: z.string().min(1).max(60),
  type: z.enum(CATEGORY_TYPES),
  name: z.string().trim().min(1, "Every category needs a name").max(30, "Keep category names under 30 characters"),
  message: z.string().trim().max(160, "Keep category messages under 160 characters"),
  limit: z.number().int("Use whole numbers for the limits").min(1, "Limits must be 1 or more"),
  send: z.boolean(),
})).max(30, "That’s a lot of categories. Keep it to 30 or fewer.").superRefine((cats, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message })
  const names = new Set<string>(), percents = new Set<number>()
  for (const c of cats) {
    const max = CATEGORY_RULES[c.type].max
    if (max && c.limit > max) fail(`The limit for ${c.name} can’t be more than ${max}`)
    if (names.has(c.name.toLowerCase())) fail(`Two categories are called ${c.name}. Give each one its own name.`)
    names.add(c.name.toLowerCase())
    if (c.type === "percent" && percents.has(c.limit)) fail(`Two categories use ${c.limit}%. Give each one its own percentage.`)
    if (c.type === "percent") percents.add(c.limit)
  }
  const count = (t: CategoryType) => cats.filter((c) => c.type === t).length
  if (count("rest") !== 1 || count("guest") !== 1 || count("new") > 1 || count("comeback") > 1 || new Set(cats.map((c) => c.key)).size !== cats.length) {
    fail("The categories are out of date. Reload the page and try again.")
  }
}).transform(orderCategories)

export const teamMessagesInput = z.record(
  z.string().min(1).max(200),
  z.string().trim().max(TEAM_MESSAGE_MAX, `Keep team messages under ${TEAM_MESSAGE_MAX} characters`),
).transform((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v)))

const dayLimit = z.number({ error: "Enter a number for each day" }).int("Use whole numbers").min(1, "Send at least 1 a day")
  .max(MAX_A_DAY, `Gmail allows 500 a day. Keep each day at ${MAX_A_DAY} or less.`)
export const dayLimitsInput = z.array(dayLimit).min(1, "Enter a number for each day").max(400)

/** Only while not approved: once approved, everyone must get the same email and rules. */
export async function saveDraft(year: number, data: Prisma.WrapCampaignUpdateManyMutationInput) {
  await getCampaign(year)
  const { count } = await prisma.wrapCampaign.updateMany({ where: { year, approvedAt: null }, data })
  if (!count) throw new Error("This wrap is already approved, so it can’t be changed.")
}

/* ---------- People ---------- */

export type WrapPerson = {
  id: number
  firstName: string
  name: string
  email: string | null
  phone: string | null
  status: string
  teams: string[]
  cameBefore: boolean
  weeks: string
  optedOut: boolean
  twin: Twin | null
}

/** Everyone who came at least once in the year, with one mark per recorded Sunday. */
export async function wrapPeople(year: number, db: Prisma.TransactionClient = prisma): Promise<{ sundays: string[]; people: WrapPerson[] }> {
  const start = new Date(Date.UTC(year, 0, 1))
  const end = new Date(Math.min(Date.UTC(year, 11, 31), todayLagos().getTime()))
  const services = await db.service.findMany({ where: { recordTaken: true, date: { gte: start, lte: end } }, orderBy: { date: "asc" }, select: { id: true, date: true } })
  if (!services.length) return { sundays: [], people: [] }
  const index = new Map(services.map((s, i) => [s.id, i]))
  const rows = await db.$queryRaw<{
    id: number; first_name: string; last_name: string; email: string | null; phone: string | null; status: string
    opted_out: boolean; teams: string[]; came_before: boolean; services: number[]
  }[]>`
    SELECT m.id, m.first_name, m.last_name, m.email, m.phone, m.status, m.email_opt_out_at IS NOT NULL AS opted_out,
      COALESCE((SELECT array_agg(t.name ORDER BY t.name) FROM member_teams mt JOIN teams t ON t.id = mt.team_id WHERE mt.member_id = m.id), '{}') AS teams,
      EXISTS (SELECT 1 FROM attendance b JOIN services bs ON bs.id = b.service_id WHERE b.member_id = m.id AND bs.date < ${start}::date) AS came_before,
      array_agg(a.service_id) AS services
    FROM members m JOIN attendance a ON a.member_id = m.id
    WHERE m.deleted_at IS NULL AND a.service_id IN (${Prisma.join(services.map((s) => s.id))})
    GROUP BY m.id ORDER BY COUNT(*) DESC, m.first_name, m.last_name, m.id`
  const people = rows.map((r) => {
      const weeks = Array<string>(services.length).fill("0")
      for (const id of r.services) weeks[index.get(id)!] = "1"
      return {
        id: r.id, firstName: r.first_name, name: `${r.first_name} ${r.last_name}`.trim(), email: r.email?.trim() || null, phone: r.phone,
        status: r.status, teams: r.teams, cameBefore: r.came_before, weeks: weeks.join(""), optedOut: r.opted_out,
      }
  })
  const twins = findTwins(people)
  return { sundays: services.map((s) => isoDate(s.date)), people: people.map((p) => ({ ...p, twin: twins.get(p.id) ?? null })) }
}

export const monthsOf = (sundays: string[]) => sundays.map((d) => Number(d.slice(5, 7)) - 1)

/* ---------- Approve ---------- */

/**
 * Freeze the numbers and create one private link per person. People who came once, or whose
 * category is switched off, get no row, so nothing later on can send to them.
 */
export async function approveCampaign(year: number, userId: string) {
  await getCampaign(year)
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM wrap_campaigns WHERE year = ${year} FOR UPDATE`
    const c = typed(await tx.wrapCampaign.findUniqueOrThrow({ where: { year } }))
    if (c.approvedAt) throw new Error("This wrap is already approved.")
    if (!isTested(c)) throw new Error("Send yourself a test of this email first.")
    const { sundays, people } = await wrapPeople(year, tx)
    const months = monthsOf(sundays)
    const rows = people
      .filter((p) => getsWrap(p, c.categories))
      .map((p) => ({ memberId: p.id, data: buildWrap(p, year, months, c.categories, c.teamMessages) }))
    if (!rows.length) throw new Error("Nobody would get this wrap. Check the categories.")
    await tx.wrapRecipient.createMany({ data: rows.map((r) => ({ campaignId: c.id, memberId: r.memberId, token: newToken(), data: r.data })) })
    await tx.wrapCampaign.update({ where: { id: c.id }, data: { approvedAt: new Date(), approvedById: userId } })
    return rows.length
  }, { timeout: 30_000, maxWait: 10_000 })
}

/** Go back to editing. Only possible while nobody has been contacted. */
export async function unapproveCampaign(year: number) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM wrap_campaigns WHERE year = ${year} FOR UPDATE`
    const c = await tx.wrapCampaign.findUniqueOrThrow({ where: { year } })
    const contacted = await tx.wrapRecipient.count({ where: { campaignId: c.id, OR: [{ status: { not: "waiting" } }, { whatsappAt: { not: null } }] } })
    if (contacted) throw new Error("Some people already have their wrap, so it can’t be changed.")
    await tx.wrapRecipient.deleteMany({ where: { campaignId: c.id } })
    await tx.wrapCampaign.update({ where: { id: c.id }, data: { approvedAt: null, approvedById: null } })
  })
}

/* ---------- Sending ---------- */

const urlsFor = (base: string, token: string) => ({
  link: `${base}/wrapped/${token}`,
  unsubscribe: `${base}/wrapped/unsubscribe/${token}`,
  logo: `${base}/brand/lifepointe-mark.png`,
})

function mailFor(c: Pick<Campaign, "subject" | "body">, data: WrapData, to: string, base: string, token: string): Mail {
  const urls = urlsFor(base, token)
  const m = renderEmail(c, data, urls)
  return { to, ...m, unsubscribeUrl: `${urls.unsubscribe}/one-click` }
}

export async function sendTest(year: number, memberId: number, to: string, base: string) {
  const c = await getCampaign(year)
  const today = await prisma.wrapTest.count({ where: { campaignId: c.id, createdAt: { gte: lagosDayStart() } } })
  if (today >= MAX_TESTS_PER_DAY) throw new Error("That’s a lot of tests for one day. Try again tomorrow.")
  let data = (await prisma.wrapRecipient.findUnique({ where: { campaignId_memberId: { campaignId: c.id, memberId } } }))?.data as WrapData | undefined
  if (!data) {
    const { sundays, people } = await wrapPeople(year)
    const p = people.find((x) => x.id === memberId)
    if (!p) throw new Error("Pick whose wrap to use")
    data = buildWrap(p, year, monthsOf(sundays), c.categories, c.teamMessages)
    if (data.visits < MIN_VISITS) throw new Error("This person came once, so they don’t get a wrap. Pick someone else.")
  }
  const token = newToken()
  const mail = mailFor(c, data, to, base, token)
  await prisma.wrapTest.create({ data: { campaignId: c.id, memberId, token, data, sentTo: to } })
  const mailer = openMailer()
  try {
    // A test has no unsubscribe header: it isn't the member's own email.
    await mailer.send({ ...mail, subject: `[TEST] ${mail.subject}`, unsubscribeUrl: undefined })
  } catch (e) {
    await prisma.wrapTest.delete({ where: { token } })
    throw new Error(classifySendError(e).message)
  } finally {
    mailer.close()
  }
  await prisma.wrapCampaign.update({ where: { id: c.id }, data: { testedHash: templateHash(c) } })
}

/** Midnight today in Lagos (UTC+1). */
export const lagosDayStart = () => new Date(todayLagos().getTime() - 60 * 60 * 1000)

/** Who the next email can go to: not contacted in any way, still a member, hasn't unsubscribed, has a usable address. */
const READY = Prisma.sql`r.status = 'waiting' AND r.whatsapp_at IS NULL AND m.deleted_at IS NULL AND m.email_opt_out_at IS NULL
  AND trim(m.email) ~* '^[^@[:space:],;]+@[^@[:space:],;]+[.][a-z]{2,}$'`

/** Which sending day today is: days with no sending don't count, so a skipped day never loses a step of the plan. */
async function sendingDay(campaignId: number, db: Prisma.TransactionClient = prisma) {
  const [{ n }] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(DISTINCT (attempted_at + interval '1 hour')::date)::int AS n FROM wrap_recipients
    WHERE campaign_id = ${campaignId} AND (attempted_at + interval '1 hour')::date < ${todayLagos()}::date`
  return n + 1
}

export async function sendingState(c: Pick<Campaign, "id" | "batchSize" | "dayLimits">) {
  const campaignId = c.id
  const [day, attempted, [{ n }]] = await Promise.all([
    sendingDay(campaignId),
    prisma.wrapRecipient.count({ where: { campaignId, attemptedAt: { gte: lagosDayStart() } } }),
    prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM wrap_recipients r JOIN members m ON m.id = r.member_id WHERE r.campaign_id = ${campaignId} AND ${READY}`,
  ])
  return { day, attemptedToday: attempted, ready: n, canSendNow: Math.min(n, Math.max(0, limitForDay(c.dayLimits, c.batchSize, day) - attempted)) }
}

/** Emails cut off mid-send become "check": they are never resent automatically. */
export async function releaseStuck(campaignId: number) {
  await prisma.wrapRecipient.updateMany({
    where: { campaignId, status: "sending", attemptedAt: { lt: new Date(Date.now() - STUCK_MINUTES * 60_000) } },
    data: { status: "check", error: "Sending was interrupted, so we can’t tell if this one was sent." },
  })
}

/**
 * Reserve the next person before emailing them. The campaign row is locked while we pick, so two
 * admins (or two clicks) can never pick the same person or go over the day's limit.
 */
export async function claimNext(campaignId: number) {
  return prisma.$transaction(async (tx) => {
    const [c] = await tx.$queryRaw<{ batch_size: number; day_limits: number[] | null }[]>`SELECT batch_size, day_limits FROM wrap_campaigns WHERE id = ${campaignId} AND approved_at IS NOT NULL FOR UPDATE`
    if (!c) return null
    const today = await tx.wrapRecipient.count({ where: { campaignId, attemptedAt: { gte: lagosDayStart() } } })
    if (today >= limitForDay(c.day_limits ?? [], c.batch_size, await sendingDay(campaignId, tx))) return null
    const [next] = await tx.$queryRaw<{ id: number; email: string }[]>`
      SELECT r.id, trim(m.email) AS email FROM wrap_recipients r JOIN members m ON m.id = r.member_id
      WHERE r.campaign_id = ${campaignId} AND ${READY} ORDER BY r.id LIMIT 1`
    if (!next) return null
    return tx.wrapRecipient.update({ where: { id: next.id }, data: { status: "sending", email: next.email, attemptedAt: new Date(), error: null } })
  }, { timeout: 15_000, maxWait: 15_000 })
}

export type SendStep = { sent: number; failed: number; check: number; left: number; stopped: string | null }

/** Send for up to `budgetMs`, one person at a time. The page calls this again until the day's batch is done. */
export async function sendStep(year: number, base: string, budgetMs = 8_000): Promise<SendStep> {
  const c = await getCampaign(year)
  if (!c.approvedAt) throw new Error("Approve the wrap before sending.")
  await releaseStuck(c.id)
  const step = { sent: 0, failed: 0, check: 0 }
  let stopped: string | null = null
  const mailer = openMailer()
  try {
    // Sign in first: a wrong password or no connection must not touch anyone's record.
    try {
      await mailer.verify()
    } catch (e) {
      const r = classifySendError(e)
      throw new Error(r.kind === "check" ? "Couldn’t reach the mail server. Nobody was emailed." : r.message)
    }
    const until = Date.now() + budgetMs
    while (Date.now() < until && !stopped) {
      const r = await claimNext(c.id)
      if (!r) break
      try {
        await mailer.send(mailFor(c, r.data as WrapData, r.email!, base, r.token))
      } catch (e) {
        const { kind, message } = classifySendError(e)
        if (kind === "stop") {
          // Definitely not sent: back in the queue, and it doesn't use up today's batch.
          await prisma.wrapRecipient.update({ where: { id: r.id }, data: { status: "waiting", attemptedAt: null, email: null } })
          stopped = message
        } else {
          await prisma.wrapRecipient.update({ where: { id: r.id }, data: { status: kind, error: message } })
          step[kind]++
          if (kind === "check") stopped = message
        }
        continue
      }
      // Outside the try: if saving this fails, the row stays "sending" and becomes "check", never "waiting".
      await prisma.wrapRecipient.update({ where: { id: r.id }, data: { status: "sent", sentAt: new Date() } })
      step.sent++
    }
  } finally {
    mailer.close()
  }
  return { ...step, left: (await sendingState(await getCampaign(year))).canSendNow, stopped }
}

/** Put failed emails back in the queue (all of them, or one). */
export async function retryFailed(year: number, recipientId?: number) {
  const c = await getCampaign(year)
  const { count } = await prisma.wrapRecipient.updateMany({
    where: { campaignId: c.id, status: "failed", ...(recipientId ? { id: recipientId } : {}) },
    data: { status: "waiting", error: null, email: null },
  })
  return count
}

/** A person checked Gmail's Sent folder for an email we couldn't confirm. */
export async function resolveCheck(recipientId: number, wasSent: boolean) {
  const { count } = await prisma.wrapRecipient.updateMany({
    where: { id: recipientId, status: "check" },
    data: wasSent ? { status: "sent", sentAt: new Date(), error: null } : { status: "waiting", error: null, email: null },
  })
  if (!count) throw new Error("This one was already sorted out.")
}

/** Record (or undo) that someone was sent their link on WhatsApp; they are then never emailed. */
export async function setWhatsappSent(recipientId: number, sent: boolean) {
  const { count } = await prisma.wrapRecipient.updateMany({ where: { id: recipientId, status: "waiting" }, data: { whatsappAt: sent ? new Date() : null } })
  if (!count) throw new Error("This person was already emailed.")
}

/* ---------- Public link ---------- */

export async function wrapByToken(token: string): Promise<{ data: WrapData; test: boolean } | null> {
  const r = await prisma.wrapRecipient.findUnique({ where: { token }, select: { data: true, member: { select: { deletedAt: true } } } })
  if (r) return r.member.deletedAt ? null : { data: r.data as WrapData, test: false }
  const t = await prisma.wrapTest.findUnique({ where: { token }, select: { data: true, createdAt: true } })
  if (!t || t.createdAt < new Date(Date.now() - TEST_LINK_DAYS * 86400000)) return null
  return { data: t.data as WrapData, test: true }
}

export async function markOpened(token: string) {
  await prisma.wrapRecipient.updateMany({ where: { token, openedAt: null }, data: { openedAt: new Date() } })
}

/** Returns false for test links and unknown tokens. */
export async function unsubscribe(token: string) {
  const r = await prisma.wrapRecipient.findUnique({ where: { token }, select: { memberId: true } })
  if (!r) return false
  await prisma.member.updateMany({ where: { id: r.memberId, emailOptOutAt: null }, data: { emailOptOutAt: new Date() } })
  return true
}
