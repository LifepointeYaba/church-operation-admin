import type { Prisma, PrismaClient } from "@prisma/client"
import type { AttendanceParseResult, ParsedPerson } from "./attendance"
import { matchAttendancePerson } from "./matching"
import { promoteFoundMembers } from "../status-progression"
import type { HeadcountRow, ParsedNote } from "./headcount"
import { linkSundaysWithResponses, needsLinkReview } from "../first-timers"

type Db = PrismaClient

export type ImportSummary = {
  membersAdded: number
  membersUpdated: number
  membersPromoted: number
  /** Matched several registered people; `person` is kept so they can be resolved in the review list. */
  membersNeedingConfirm: { row: number; name: string; person?: ParsedPerson; reason?: "contact" | "name" }[]
  /** `not_on_link`: a new person on a Sunday whose first-timer link was used, but they didn't register on it. */
  membersPendingApproval: { row: number; person: ParsedPerson; reason?: "not_matched" | "not_on_link" }[]
  servicesAdded: number
  attendanceAdded: number
  rejected: { row?: number; header?: string; reason: string }[]
  /** Blank profile fields the file filled in on existing people, so deleting the upload can clear them again. */
  filled: { memberId: number; field: ClearableField; value: string }[]
  /** Sundays this upload created. */
  servicesCreated: string[]
}

export const FILL_FIELDS = ["email", "gender", "personResponsible"] as const
export type FillField = (typeof FILL_FIELDS)[number]
/** Fields an upload (or its review) may fill on an existing person, which deleting the upload clears again. */
export const CLEARABLE_FIELDS = [...FILL_FIELDS, "altPhone"] as const
export type ClearableField = (typeof CLEARABLE_FIELDS)[number]

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

async function ensureServices(db: Db, services: { date: string; recordTaken: boolean }[]) {
  const existing = await db.service.findMany({ where: { date: { in: services.map((s) => toDate(s.date)) } } })
  const have = new Set(existing.map((s) => s.date.toISOString().slice(0, 10)))
  const missing = services.filter((s) => !have.has(s.date))
  if (missing.length) {
    await db.service.createMany({
      data: missing.map((s) => ({ date: toDate(s.date), recordTaken: s.recordTaken })),
      skipDuplicates: true,
    })
  }
  const all = await db.service.findMany({ where: { date: { in: services.map((s) => toDate(s.date)) } } })
  return { added: missing.length, created: missing.map((s) => s.date), byDate: new Map(all.map((s) => [s.date.toISOString().slice(0, 10), s])) }
}

/**
 * Import parsed attendance-file data. Matching people (name + phone) are updated, never duplicated:
 * empty fields are filled from the file, teams are added, and new present marks are added.
 * People with no phone are matched on name only when exactly one phoneless record has that name;
 * otherwise they are reported for manual confirmation (or created when `createUnmatchedNoPhone`).
 */
export async function applyAttendanceImport(
  db: Db,
  parsed: AttendanceParseResult,
  opts: { createUnmatchedNoPhone?: boolean; uploadId?: number } = {},
): Promise<ImportSummary> {
  const { uploadId } = opts
  const summary: ImportSummary = {
    membersAdded: 0,
    membersUpdated: 0,
    membersPromoted: 0,
    membersNeedingConfirm: [],
    membersPendingApproval: [],
    servicesAdded: 0,
    attendanceAdded: 0,
    rejected: [
      ...parsed.rejectedColumns.map((c) => ({ header: c.header, reason: c.reason })),
      ...parsed.rejectedRows.map((r) => ({ row: r.row, reason: r.reason })),
    ],
    filled: [],
    servicesCreated: [],
  }

  const { added, created: servicesCreated, byDate } = await ensureServices(db, parsed.services)
  summary.servicesAdded = added
  summary.servicesCreated = servicesCreated

  // Teams
  const teamNames = [...new Set(parsed.people.flatMap((p) => p.teams))]
  if (teamNames.length) await db.team.createMany({ data: teamNames.map((name) => ({ name })), skipDuplicates: true })
  const teams = new Map((await db.team.findMany()).map((t) => [t.name.toLowerCase(), t.id]))

  // Existing members
  const existing = await db.member.findMany({
    where: { deletedAt: null },
    select: { id: true, nameKey: true, phoneKey: true, email: true, gender: true, personResponsible: true, lastName: true },
  })
  const idForRow = new Map<number, number>()
  const foundIds = new Set<number>()
  const toCreate: typeof parsed.people = []
  const linkSundays = await linkSundaysWithResponses(db, parsed.services.map((s) => s.date))

  for (const p of parsed.people) {
    const result = matchAttendancePerson(p, existing)
    if (result.kind === "ambiguous" && (result.reason === "contact" || !opts.createUnmatchedNoPhone)) {
      summary.membersNeedingConfirm.push({ row: p.row, name: `${p.firstName} ${p.lastName}`.trim(), person: p, reason: result.reason })
      continue
    }
    const match = result.kind === "matched" ? result.member : undefined
    if (match) {
      idForRow.set(p.row, match.id)
      foundIds.add(match.id)
      const data: Prisma.MemberUpdateInput = {}
      for (const field of FILL_FIELDS) {
        const value = p[field]
        if (!match[field] && value) {
          data[field] = value
          summary.filled.push({ memberId: match.id, field, value })
        }
      }
      if (Object.keys(data).length) {
        await db.member.update({ where: { id: match.id }, data })
        summary.membersUpdated++
      }
    } else if (p.firstTime === false) {
      summary.membersPendingApproval.push({ row: p.row, person: p, reason: "not_matched" })
    } else if (needsLinkReview(p, linkSundays)) {
      summary.membersPendingApproval.push({ row: p.row, person: p, reason: "not_on_link" })
    } else {
      toCreate.push(p)
    }
  }

  // Create new members in bulk, then look their ids up by key.
  for (let i = 0; i < toCreate.length; i += 500) {
    const chunk = toCreate.slice(i, i + 500)
    await db.member.createMany({
      data: chunk.map((p) => ({
        firstName: p.firstName,
        lastName: p.lastName,
        nameKey: p.nameKey,
        phone: p.phone,
        phoneKey: p.phoneKey,
        email: p.email,
        gender: p.gender,
        status: p.status,
        personResponsible: p.personResponsible,
        flags: p.flags,
        uploadId,
      })),
    })
  }
  summary.membersAdded = toCreate.length
  if (toCreate.length) {
    const created = await db.member.findMany({
      where: { nameKey: { in: toCreate.map((p) => p.nameKey) }, ...(uploadId ? { uploadId } : {}) },
      select: { id: true, nameKey: true, phoneKey: true },
      orderBy: { id: "asc" },
    })
    const used = new Set(idForRow.values())
    for (const p of toCreate) {
      const m = created.find((c) => !used.has(c.id) && c.nameKey === p.nameKey && c.phoneKey === p.phoneKey)
      if (m) {
        idForRow.set(p.row, m.id)
        used.add(m.id)
      }
    }
    await db.statusHistory.createMany({
      data: toCreate
        .filter((p) => idForRow.has(p.row))
        .map((p) => ({ memberId: idForRow.get(p.row)!, old: null, new: p.status, reason: "Imported from attendance file", uploadId })),
    })
  }

  // Team links and attendance
  const links: { memberId: number; teamId: number; uploadId?: number }[] = []
  const marks: { memberId: number; serviceId: number; uploadId?: number }[] = []
  for (const p of parsed.people) {
    const memberId = idForRow.get(p.row)
    if (!memberId) continue
    p.teams.forEach((t) => {
      const teamId = teams.get(t.toLowerCase())
      if (teamId) links.push({ memberId, teamId, uploadId })
    })
    p.present.forEach((iso) => {
      const s = byDate.get(iso)
      if (s) marks.push({ memberId, serviceId: s.id, uploadId })
    })
  }
  if (links.length) await db.memberTeam.createMany({ data: links, skipDuplicates: true })

  // Existing people who gain a new Sunday in this file move up a stage. Checking for *new*
  // marks means re-uploading the same file never promotes anyone twice.
  const foundMarks = marks.filter((m) => foundIds.has(m.memberId))
  const already = foundMarks.length
    ? await db.attendance.findMany({
      where: { memberId: { in: [...foundIds] }, serviceId: { in: [...new Set(foundMarks.map((m) => m.serviceId))] } },
      select: { memberId: true, serviceId: true },
    })
    : []
  const have = new Set(already.map((a) => `${a.memberId}|${a.serviceId}`))
  const promoteIds = new Set(foundMarks.filter((m) => !have.has(`${m.memberId}|${m.serviceId}`)).map((m) => m.memberId))
  for (let i = 0; i < marks.length; i += 5000) {
    const res = await db.attendance.createMany({ data: marks.slice(i, i + 5000), skipDuplicates: true })
    summary.attendanceAdded += res.count
  }
  if (uploadId) {
    for (let i = 0; i < marks.length; i += 5000) {
      await db.uploadMark.createMany({
        data: marks.slice(i, i + 5000).map((m) => ({ uploadId, memberId: m.memberId, serviceId: m.serviceId })),
        skipDuplicates: true,
      })
    }
  }

  summary.membersPromoted = await promoteFoundMembers(db, promoteIds, "Attended again (attendance import)", uploadId)

  await refreshDerivedMemberData(db)
  return summary
}

/** Recompute first-seen Sunday and the shared-phone flag for all members. */
export async function refreshDerivedMemberData(db: Db) {
  await db.$executeRaw`
    UPDATE members m SET first_seen_service_id = sub.sid
    FROM (
      SELECT DISTINCT ON (a.member_id) a.member_id, a.service_id AS sid
      FROM attendance a JOIN services s ON s.id = a.service_id
      ORDER BY a.member_id, s.date
    ) sub
    WHERE m.id = sub.member_id AND m.first_seen_service_id IS DISTINCT FROM sub.sid`
  await db.$executeRaw`
    UPDATE members SET flags = array_remove(flags, 'shared_phone')
    WHERE 'shared_phone' = ANY(flags)`
  await db.$executeRaw`
    UPDATE members SET flags = array_append(flags, 'shared_phone')
    WHERE deleted_at IS NULL AND phone_key IN (
      SELECT phone_key FROM members WHERE phone_key IS NOT NULL AND deleted_at IS NULL
      GROUP BY phone_key HAVING COUNT(DISTINCT name_key) > 1
    )`
}

export type HeadcountApplyResult = { saved: number; replaced: number; skippedExisting: string[]; failed: number; notesAdded: number }

/** Save headcount rows. Rows with errors are skipped. Existing Sundays are replaced (old version kept) only if listed in `replaceDates`. */
export async function applyHeadcounts(
  db: Db,
  rows: HeadcountRow[],
  notes: ParsedNote[],
  opts: { uploadId?: number; replaceDates?: string[] | "all" } = {},
): Promise<HeadcountApplyResult> {
  const res: HeadcountApplyResult = { saved: 0, replaced: 0, skippedExisting: [], failed: 0, notesAdded: 0 }
  const valid = rows.filter((r) => !r.errors.length)
  res.failed = rows.length - valid.length
  if (!valid.length) return res
  const { byDate } = await ensureServices(db, valid.map((r) => ({ date: r.date, recordTaken: true })))
  const current = await db.serviceHeadcount.findMany({
    where: { isCurrent: true, serviceId: { in: valid.map((r) => byDate.get(r.date)!.id) } },
  })
  const currentBySvc = new Map(current.map((c) => [c.serviceId, c]))
  const savedDates = new Set<string>()
  for (const r of valid) {
    const svc = byDate.get(r.date)!
    const cur = currentBySvc.get(svc.id)
    const values = {
      workers: r.workers, members: r.members, firstTimers: r.firstTimers, secondTimers: r.secondTimers,
      male: r.male, female: r.female, children: r.children, guests: r.guests, total: r.total,
    }
    if (cur) {
      const same = Object.entries(values).every(([k, v]) => cur[k as keyof typeof values] === v)
      const allowed = opts.replaceDates === "all" || opts.replaceDates?.includes(r.date)
      if (same || !allowed) {
        if (!same) res.skippedExisting.push(r.date)
        continue
      }
      await db.$transaction([
        db.serviceHeadcount.update({ where: { id: cur.id }, data: { isCurrent: false } }),
        db.serviceHeadcount.create({ data: { ...values, serviceId: svc.id, uploadId: opts.uploadId, version: cur.version + 1 } }),
      ])
      res.replaced++
    } else {
      await db.serviceHeadcount.create({ data: { ...values, serviceId: svc.id, uploadId: opts.uploadId } })
    }
    res.saved++
    savedDates.add(r.date)
  }
  // Notes: add only ones not already stored for that Sunday.
  const forSaved = notes.filter((n) => byDate.has(n.date))
  if (forSaved.length) {
    const existing = await db.serviceNote.findMany({ where: { serviceId: { in: forSaved.map((n) => byDate.get(n.date)!.id) } } })
    const have = new Set(existing.map((e) => `${e.serviceId}|${e.text}`))
    const fresh = forSaved
      .map((n) => ({ serviceId: byDate.get(n.date)!.id, type: n.type, text: n.text }))
      .filter((n) => !have.has(`${n.serviceId}|${n.text}`))
    if (fresh.length) res.notesAdded = (await db.serviceNote.createMany({ data: fresh })).count
  }
  return res
}
