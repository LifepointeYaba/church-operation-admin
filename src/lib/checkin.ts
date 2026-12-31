import { createHash, randomBytes } from "node:crypto"
import { z } from "zod"
import type { CheckinEvent, Prisma } from "@prisma/client"
import { prisma } from "./db"
import { audit, clientIp } from "./audit"
import { isNigerianMobile, normalizePhone } from "./phone"
import { cleanName, fullName, nameKey } from "./keys"
import { cleanEmail, cleanGender, flagsFor } from "./import/attendance"
import { syncHeadcountsForMark, syncHeadcountsFromRegister } from "./headcount-sync"
import { getSettings } from "./settings"
import { fromIso, isoDate, isSunday, todayLagos } from "./dates"
import { SUNDAY_TOKEN, PHONE_ERROR, buildRecord, eventWindow, fromLagosInput, lagosTime, type MemberRecord } from "./checkin-shared"

type Tx = Prisma.TransactionClient

/** The page should reload: check-in isn't open any more (or yet). */
export class CheckinClosed extends Error {
  constructor() {
    super("Check-in isn’t open right now.")
  }
}

/** The permanent Sunday link, created the first time it's needed. */
export const sundayEvent = () =>
  prisma.checkinEvent.upsert({ where: { token: SUNDAY_TOKEN }, create: { token: SUNDAY_TOKEN, name: "Sunday service", kind: "sunday" }, update: {} })

export const findEvent = (token: string) => (token === SUNDAY_TOKEN ? sundayEvent() : prisma.checkinEvent.findUnique({ where: { token } }))

async function openEvent(token: string) {
  const event = await findEvent(token)
  const w = event && eventWindow(event)
  if (!event || !w || !w.open) throw new CheckinClosed()
  return { event, date: w.date }
}

/**
 * Stops someone trying thousands of numbers. Many people share one address (church wifi, mobile networks),
 * so the limit is well above what a full church does.
 */
const LOOKUPS = 400
const LOOKUP_MINUTES = 10
async function limitLookups() {
  const ip = await clientIp()
  if (!ip) return
  const bucket = createHash("sha256").update(`${process.env.AUTH_SECRET}:${ip}`).digest("hex").slice(0, 32)
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO checkin_limits (bucket, count, reset_at)
    VALUES (${bucket}, 1, (now() AT TIME ZONE 'utc') + make_interval(mins => ${LOOKUP_MINUTES}::int))
    ON CONFLICT (bucket) DO UPDATE SET
      count = CASE WHEN checkin_limits.reset_at < (now() AT TIME ZONE 'utc') THEN 1 ELSE checkin_limits.count + 1 END,
      reset_at = CASE WHEN checkin_limits.reset_at < (now() AT TIME ZONE 'utc') THEN EXCLUDED.reset_at ELSE checkin_limits.reset_at END
    RETURNING count`
  if (row.count > LOOKUPS) throw new Error("Too many tries from this connection. Wait a few minutes, or speak to anyone on the team.")
}

const byPhone = (db: Tx, phoneKey: string) =>
  db.member.findMany({ where: { deletedAt: null, OR: [{ phoneKey }, { altPhone: phoneKey }] }, orderBy: { id: "asc" }, take: 10 })

/** Read a typed number. Numbers already saved always work; new ones must be Nigerian mobile numbers. */
async function readPhone(raw: string) {
  const { phoneKey } = normalizePhone(raw)
  if (!phoneKey) throw new Error(PHONE_ERROR)
  const people = await byPhone(prisma, phoneKey)
  if (!people.length && !isNigerianMobile(phoneKey)) throw new Error(PHONE_ERROR)
  return { phoneKey, people }
}

/** Who has this number? Gives only names back: never an address, email or full number. */
export async function lookup(token: string, phone: string) {
  await openEvent(token)
  await limitLookups()
  const { people } = await readPhone(phone)
  return { people: people.map((m) => ({ id: m.id, name: fullName(m) })) }
}

const lockPerson = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`

/** Save one check-in. Checking in twice keeps the first. On Sundays it also marks them present in the register. */
async function mark(tx: Tx, event: CheckinEvent, date: Date, memberId: number, isNew: boolean) {
  const row = await tx.checkin.upsert({
    where: { eventId_memberId_date: { eventId: event.id, memberId, date } },
    create: { eventId: event.id, memberId, date, isNew },
    update: { source: "checkin" },
  })
  if (event.kind === "sunday") {
    const service = await tx.service.upsert({ where: { date }, create: { date, recordTaken: true }, update: { recordTaken: true } })
    await tx.attendance.upsert({ where: { memberId_serviceId: { memberId, serviceId: service.id } }, create: { memberId, serviceId: service.id }, update: {} })
    await setFirstSeen(tx, memberId)
  }
  return row
}

const setFirstSeen = (tx: Tx, memberId: number) => tx.$executeRaw`
  UPDATE members SET first_seen_service_id = (
    SELECT a.service_id FROM attendance a JOIN services s ON s.id = a.service_id
    WHERE a.member_id = ${memberId} ORDER BY s.date LIMIT 1)
  WHERE id = ${memberId}`

/** The member's record as shown after checking in. */
async function recordOf(member: { id: number; firstName: string; lastName: string }, date: Date, at: Date): Promise<MemberRecord> {
  const [services, attendance, events] = await Promise.all([
    prisma.service.findMany({ where: { recordTaken: true, date: { lte: date } }, orderBy: { date: "asc" }, select: { date: true } }),
    prisma.attendance.findMany({ where: { memberId: member.id }, select: { service: { select: { date: true } } } }),
    prisma.checkin.count({ where: { memberId: member.id, event: { kind: "special" } } }),
  ])
  return {
    name: fullName(member), time: lagosTime(at), events,
    ...buildRecord(services.map((s) => isoDate(s.date)), new Set(attendance.map((a) => isoDate(a.service.date)))),
  }
}

/** Check in someone already on file. `memberId` must belong to the number they typed. */
export async function checkInMember(token: string, phone: string, memberId: number) {
  const { event, date } = await openEvent(token)
  await limitLookups()
  const { people } = await readPhone(phone)
  const member = people.find((m) => m.id === memberId)
  if (!member) throw new Error("We couldn’t match that number. Please type it again.")
  const row = await prisma.$transaction((tx) => mark(tx, event, date, member.id, false), { timeout: 20_000, maxWait: 15_000 })
  return { record: await recordOf(member, date, row.createdAt), sundayDate: event.kind === "sunday" ? isoDate(date) : null }
}

const name = (label: string) => z.string().trim().min(1, `Enter your ${label}`).max(60)
export const joinInput = z.object({
  phone: z.string(),
  firstName: name("first name"),
  lastName: name("last name"),
  gender: z.enum(["Male", "Female"], { message: "Choose male or female" }),
  email: z.string().trim().max(200).optional().default("").refine((v) => !v || cleanEmail(v) !== null, "Check your email address, or leave it empty"),
  /** Honeypot: real people never fill this hidden field. */
  website: z.string().optional().default(""),
})
export type JoinInput = z.input<typeof joinInput>

/** Create a member record for someone new and check them in. If they're already on this number, use that record. */
export async function joinAndCheckIn(token: string, input: JoinInput) {
  const { event, date } = await openEvent(token)
  const v = joinInput.parse(input)
  const firstName = cleanName(v.firstName), lastName = cleanName(v.lastName)
  const name = fullName({ firstName, lastName })
  if (v.website) return { name, sundayDate: null } // bot: pretend it worked
  await limitLookups()
  const { phoneKey } = await readPhone(v.phone)
  const settings = await getSettings()
  const status = settings.statuses.includes("First Timer") ? "First Timer" : settings.statuses[0]
  const gender = cleanGender(v.gender)
  const key = nameKey(firstName, lastName)

  const { id, created } = await prisma.$transaction(async (tx) => {
    await lockPerson(tx, phoneKey) // a double tap waits here, then finds the record the first one made
    const others = await byPhone(tx, phoneKey)
    const same = others.find((m) => m.nameKey === key) ?? await tx.member.findFirst({ where: { nameKey: key, phoneKey } })
    if (same) {
      // A record deleted in the last 30 days comes back when the person does.
      if (same.deletedAt) await tx.member.update({ where: { id: same.id }, data: { deletedAt: null } })
      await mark(tx, event, date, same.id, false)
      return { id: same.id, created: false }
    }
    const member = await tx.member.create({
      data: {
        firstName, lastName, nameKey: key, phone: phoneKey, phoneKey, email: cleanEmail(v.email), gender, status,
        flags: [...flagsFor({ lastName, gender, phoneProblem: null }), ...(others.some((m) => m.phoneKey === phoneKey) ? ["shared_phone"] : [])],
      },
    })
    await tx.statusHistory.create({ data: { memberId: member.id, old: null, new: status, reason: `Checked in: ${event.name}` } })
    await mark(tx, event, date, member.id, true)
    return { id: member.id, created: true }
  }, { timeout: 20_000, maxWait: 15_000 })

  if (created) await audit("checkin_new_member", "member", id, null, { event: event.name, date: isoDate(date) })
  return { name, sundayDate: event.kind === "sunday" ? isoDate(date) : null }
}

/**
 * Bring a Sunday's headcount up to date after a check-in. Runs one at a time and always recounts from the register,
 * so many people checking in together can't leave it wrong. A headcount typed in by hand is left alone.
 */
export async function refreshSundayHeadcount(dateIso: string) {
  await prisma.$transaction(async (tx) => {
    await lockPerson(tx, "sunday-headcount")
    await syncHeadcountsFromRegister(tx as unknown as typeof prisma, [dateIso], null)
  }, { timeout: 30_000, maxWait: 30_000 })
}

// ---- Admin ----

export const eventInput = z.object({
  name: z.string().trim().min(2, "Enter the event name").max(60, "Use a shorter name (60 letters or fewer)"),
  date: z.string(),
  opens: z.string(),
  closes: z.string(),
}).transform((v, ctx) => {
  const date = fromIso(v.date), opensAt = fromLagosInput(v.opens), closesAt = fromLagosInput(v.closes)
  const fail = (message: string) => { ctx.addIssue({ code: "custom", message }); return z.NEVER }
  if (!date) return fail("Pick the event date")
  if (!opensAt || !closesAt) return fail("Pick when check-in opens and closes")
  if (closesAt <= opensAt) return fail("Check-in must close after it opens")
  if (closesAt.getTime() - opensAt.getTime() > 7 * 86400000) return fail("Check-in can stay open for 7 days at most")
  return { name: v.name, date, opensAt, closesAt }
})
export type EventInput = z.input<typeof eventInput>

/** Special events get their own first-timer link. A Sunday, or a day that already has a link, keeps using that one. */
export async function ensureEventFirstTimerLink(eventId: number, createdById?: string) {
  const event = await prisma.checkinEvent.findUniqueOrThrow({ where: { id: eventId }, include: { firstTimerLink: true } })
  if (event.firstTimerLink || !event.date || isSunday(event.date)) return event.firstTimerLink
  if (await prisma.firstTimerLink.findUnique({ where: { serviceDate: event.date } })) return null
  return prisma.firstTimerLink.create({ data: { serviceDate: event.date, eventId, token: randomBytes(9).toString("base64url"), createdById } })
}

export async function createEvent(input: EventInput, createdById?: string) {
  const v = eventInput.parse(input)
  const event = await prisma.checkinEvent.create({ data: { ...v, token: randomBytes(6).toString("base64url"), createdById } })
  await ensureEventFirstTimerLink(event.id, createdById)
  await audit("checkin_event_create", "checkin_event", event.id, null, { name: v.name, opensAt: v.opensAt, closesAt: v.closesAt })
  return event
}

export async function updateEvent(id: number, input: EventInput) {
  const v = eventInput.parse(input)
  const before = await prisma.checkinEvent.findUniqueOrThrow({ where: { id }, include: { firstTimerLink: { include: { _count: { select: { responses: true } } } } } })
  if (before.kind !== "special") throw new Error("The Sunday link has no times to change")
  const moved = before.date?.getTime() !== v.date.getTime()
  const link = before.firstTimerLink
  await prisma.$transaction(async (tx) => {
    if (moved && link) {
      const taken = isSunday(v.date) || await tx.firstTimerLink.findUnique({ where: { serviceDate: v.date } })
      if (taken && link._count.responses) throw new Error("People have filled this event’s first timer form, and the new date already has its own. Keep the date.")
      if (taken) await tx.firstTimerLink.delete({ where: { id: link.id } })
      else await tx.firstTimerLink.update({ where: { id: link.id }, data: { serviceDate: v.date } })
    }
    await tx.checkinEvent.update({ where: { id }, data: v })
    if (moved) await tx.checkin.updateMany({ where: { eventId: id }, data: { date: v.date } })
  })
  await ensureEventFirstTimerLink(id)
  await audit("checkin_event_update", "checkin_event", id, { name: before.name, date: before.date, opensAt: before.opensAt, closesAt: before.closesAt }, v)
}

/** Delete someone the check-in created, if nothing else records them. */
async function removeIfOnlyCheckin(tx: Tx, memberId: number) {
  const m = await tx.member.findUnique({ where: { id: memberId }, select: { _count: { select: { attendance: true, firstTimerForms: true, followUps: true, checkins: true, teams: true, wraps: true } } } })
  if (!m || Object.values(m._count).some(Boolean)) return false
  await tx.member.delete({ where: { id: memberId } })
  return true
}

/** Undo one check-in, and the record it created if the person has nothing else. */
export async function removeCheckin(id: number) {
  const row = await prisma.checkin.findUnique({ where: { id }, include: { event: true, member: true } })
  if (!row) throw new Error("This check-in was already removed")
  const memberDeleted = await prisma.$transaction(async (tx) => {
    await tx.checkin.delete({ where: { id } })
    if (row.event.kind === "sunday") {
      const service = await tx.service.findUnique({ where: { date: row.date } })
      const form = await tx.firstTimerResponse.count({ where: { memberId: row.memberId, link: { serviceDate: row.date } } })
      if (service && !form) {
        await syncHeadcountsForMark(tx, row.memberId, isoDate(row.date), async () => {
          await tx.attendance.deleteMany({ where: { memberId: row.memberId, serviceId: service.id } })
        })
        await setFirstSeen(tx, row.memberId)
      }
    }
    return row.isNew && removeIfOnlyCheckin(tx, row.memberId)
  }, { timeout: 30_000, maxWait: 10_000 })
  await audit("checkin_remove", "member", row.memberId, { event: row.event.name, date: isoDate(row.date) }, { memberDeleted })
  return { name: fullName(row.member), memberDeleted }
}

/** Delete an event, its check-ins, and the records it created for people who have nothing else. */
export async function deleteEvent(id: number) {
  const event = await prisma.checkinEvent.findUniqueOrThrow({
    where: { id }, include: { checkins: { select: { memberId: true, isNew: true } }, firstTimerLink: { include: { _count: { select: { responses: true } } } } },
  })
  if (event.kind !== "special") throw new Error("The Sunday link can’t be deleted. Close it instead.")
  if (event.firstTimerLink?._count.responses) throw new Error("People have filled this event’s first timer form. Delete that link first, on the First timer link page.")
  let membersDeleted = 0
  await prisma.$transaction(async (tx) => {
    await tx.checkinEvent.delete({ where: { id } })
    for (const c of event.checkins) if (c.isNew && await removeIfOnlyCheckin(tx, c.memberId)) membersDeleted++
  }, { timeout: 60_000, maxWait: 10_000 })
  await audit("checkin_event_delete", "checkin_event", id, { name: event.name, checkins: event.checkins.length }, { membersDeleted })
  return { checkins: event.checkins.length, membersDeleted }
}

/** The Sunday the admin page shows: today if it's Sunday, otherwise the last one people checked in on. */
export async function sundayToShow(eventId: number) {
  const today = todayLagos()
  if (isSunday(today)) return today
  return (await prisma.checkin.findFirst({ where: { eventId }, orderBy: { date: "desc" }, select: { date: true } }))?.date ?? null
}
