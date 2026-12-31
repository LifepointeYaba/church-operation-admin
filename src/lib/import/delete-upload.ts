import type { Prisma, PrismaClient } from "@prisma/client"
import { del } from "@vercel/blob"
import { blobConfigured } from "../blob"
import { isoDate } from "../dates"
import { syncHeadcountsFromRegister } from "../headcount-sync"
import { NEXT_STATUS } from "../status-progression"
import { refreshDerivedMemberData, CLEARABLE_FIELDS, type ClearableField } from "./apply"

export type DeleteUploadResult = {
  fileName: string
  marksRemoved: number
  /** Marks another upload also contained: kept and handed over to that upload. */
  marksKept: number
  membersDeleted: number
  /** People this upload created who also have attendance from elsewhere, so they were kept. */
  membersKept: number
  statusesReverted: number
  fieldsCleared: number
  headcountsRemoved: number
  sundaysRemoved: number
}

const PREVIOUS_STATUS: Record<string, string> = Object.fromEntries(Object.entries(NEXT_STATUS).map(([from, to]) => [to, from]))

const asObject = (v: Prisma.JsonValue | null | undefined) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Prisma.JsonObject) : null
const strings = (v: Prisma.JsonValue | undefined) => (Array.isArray(v) ? v.filter((d): d is string => typeof d === "string") : [])

/** Other uploads whose Sundays overlap this one but can't share marks (imported before marks were tracked). */
export async function overlappingLegacyUploads(db: PrismaClient, uploadId: number) {
  const upload = await db.upload.findUnique({ where: { id: uploadId }, select: { summary: true } })
  const dates = new Set(strings(asObject(upload?.summary)?.serviceDates))
  if (!dates.size) return []
  const others = await db.upload.findMany({
    where: { id: { not: uploadId }, kind: "attendance", marks: { none: {} } },
    select: { id: true, fileName: true, uploadedAt: true, summary: true },
  })
  return others
    .filter((o) => strings(asObject(o.summary)?.serviceDates).some((d) => dates.has(d)))
    .map((o) => ({ id: o.id, fileName: o.fileName, uploadedAt: o.uploadedAt.toISOString() }))
}

/**
 * Delete an upload and undo what it did: its present marks (unless another upload also had
 * them), the people it created who have no other attendance, its automatic status step-ups,
 * the blank fields it filled, its team links and headcounts. Sundays left empty are removed,
 * and the weekly headcounts are recomputed from the register.
 */
export async function deleteUpload(db: PrismaClient, uploadId: number): Promise<DeleteUploadResult> {
  const upload = await db.upload.findUnique({ where: { id: uploadId } })
  if (!upload) throw new Error("Upload not found")
  const summary = asObject(upload.summary)
  const res: DeleteUploadResult = {
    fileName: upload.fileName, marksRemoved: 0, marksKept: 0, membersDeleted: 0, membersKept: 0,
    statusesReverted: 0, fieldsCleared: 0, headcountsRemoved: 0, sundaysRemoved: 0,
  }

  const affectedServiceIds = new Set<number>()
  const affectedMemberIds = new Set<number>()

  await db.$transaction(async (tx) => {
    // 1. Present marks. A mark this upload added that another upload also contained is handed over.
    const owned = await tx.attendance.findMany({ where: { uploadId }, select: { memberId: true, serviceId: true } })
    const contained = await tx.uploadMark.findMany({ where: { uploadId }, select: { memberId: true, serviceId: true } })
    for (const m of [...owned, ...contained]) {
      affectedServiceIds.add(m.serviceId)
      affectedMemberIds.add(m.memberId)
    }
    const others = owned.length
      ? await tx.uploadMark.findMany({
        where: { uploadId: { not: uploadId }, OR: owned.map((m) => ({ memberId: m.memberId, serviceId: m.serviceId })) },
        select: { uploadId: true, memberId: true, serviceId: true },
        orderBy: { uploadId: "desc" },
      })
      : []
    const heir = new Map<string, number>()
    for (const o of others) if (!heir.has(`${o.memberId}|${o.serviceId}`)) heir.set(`${o.memberId}|${o.serviceId}`, o.uploadId)
    const byHeir = new Map<number, { memberId: number; serviceId: number }[]>()
    /** People whose marks from this upload live on in another upload: what it did to them stays, owned by that upload. */
    const memberHeir = new Map<number, number>()
    for (const m of owned) {
      const to = heir.get(`${m.memberId}|${m.serviceId}`)
      if (!to) continue
      byHeir.set(to, [...(byHeir.get(to) ?? []), m])
      if (!memberHeir.has(m.memberId)) memberHeir.set(m.memberId, to)
    }
    for (const [to, list] of byHeir) {
      for (let i = 0; i < list.length; i += 1000) {
        const chunk = list.slice(i, i + 1000)
        await tx.attendance.updateMany({ where: { uploadId, OR: chunk }, data: { uploadId: to } })
      }
      res.marksKept += list.length
    }
    res.marksRemoved = (await tx.attendance.deleteMany({ where: { uploadId } })).count
    await tx.uploadMark.deleteMany({ where: { uploadId } })

    // 2. Team links it added.
    await tx.memberTeam.deleteMany({ where: { uploadId } })

    // 3. Automatic status step-ups, newest first. Left alone if someone changed the status by hand since.
    const history = await tx.statusHistory.findMany({ where: { uploadId }, orderBy: { id: "desc" } })
    for (const h of history) {
      const to = memberHeir.get(h.memberId)
      if (to) {
        await tx.statusHistory.update({ where: { id: h.id }, data: { uploadId: to } })
        continue
      }
      if (h.old === null) continue
      // Undo this step-up. If later automatic step-ups from other uploads moved them further, go back one stage instead.
      const later = await tx.statusHistory.findMany({ where: { memberId: h.memberId, id: { gt: h.id } } })
      const member = await tx.member.findUnique({ where: { id: h.memberId }, select: { status: true } })
      if (!member) continue
      const onlyAutomatic = later.every((l) => l.uploadId !== null && l.old !== null && NEXT_STATUS[l.old] === l.new)
      const target = member.status === h.new && !later.length ? h.old : onlyAutomatic && later.length ? PREVIOUS_STATUS[member.status] : undefined
      if (!target) continue
      await tx.member.update({ where: { id: h.memberId }, data: { status: target } })
      // The later step-ups now each start one stage lower, so a later delete can undo them in turn.
      for (const l of later) {
        if (l.old === null || !PREVIOUS_STATUS[l.old]) continue
        await tx.statusHistory.update({ where: { id: l.id }, data: { old: PREVIOUS_STATUS[l.old], new: l.old } })
      }
      res.statusesReverted++
    }
    await tx.statusHistory.deleteMany({ where: { uploadId } })

    // 4. Blank profile fields it filled, if still holding the value from the file.
    const filled = Array.isArray(summary?.filled) ? summary.filled : []
    const passOn = new Map<number, Prisma.JsonObject[]>()
    for (const f of filled) {
      const entry = asObject(f)
      const field = entry?.field as ClearableField | undefined
      if (!entry || typeof entry.memberId !== "number" || typeof entry.value !== "string" || !field || !CLEARABLE_FIELDS.includes(field)) continue
      const to = memberHeir.get(entry.memberId)
      if (to) {
        passOn.set(to, [...(passOn.get(to) ?? []), entry])
        continue
      }
      const r = await tx.member.updateMany({ where: { id: entry.memberId, [field]: entry.value }, data: { [field]: null } })
      res.fieldsCleared += r.count
    }
    for (const [to, entries] of passOn) {
      const target = await tx.upload.findUnique({ where: { id: to }, select: { summary: true } })
      const sum = asObject(target?.summary) ?? {}
      await tx.upload.update({ where: { id: to }, data: { summary: { ...sum, filled: [...(Array.isArray(sum.filled) ? sum.filled : []), ...entries] } } })
    }

    // 5. People it created: removed when nothing else records them.
    const created = await tx.member.findMany({
      where: { uploadId },
      select: { id: true, _count: { select: { attendance: true, firstTimerForms: true, followUps: true, checkins: true } } },
    })
    const removable = created.filter((m) => !m._count.attendance && !m._count.firstTimerForms && !m._count.followUps && !m._count.checkins).map((m) => m.id)
    if (removable.length) res.membersDeleted = (await tx.member.deleteMany({ where: { id: { in: removable } } })).count
    res.membersKept = created.length - removable.length
    // A kept person whose marks were handed to another upload now belongs to that upload, so deleting it later removes them too.
    for (const m of created.filter((c) => !removable.includes(c.id))) {
      const mark = await tx.attendance.findFirst({ where: { memberId: m.id, uploadId: { not: null } }, select: { uploadId: true }, orderBy: { markedAt: "asc" } })
      if (mark?.uploadId) await tx.member.update({ where: { id: m.id }, data: { uploadId: mark.uploadId } })
    }

    // 6. Headcounts saved by a headcount upload: remove them and restore the previous version.
    const headcounts = await tx.serviceHeadcount.findMany({ where: { uploadId }, select: { id: true, serviceId: true, isCurrent: true, fromRegister: true } })
    for (const h of headcounts) affectedServiceIds.add(h.serviceId)
    if (upload.kind !== "attendance") {
      for (const h of headcounts) {
        await tx.serviceHeadcount.delete({ where: { id: h.id } })
        res.headcountsRemoved++
        if (!h.isCurrent) continue
        const previous = await tx.serviceHeadcount.findFirst({ where: { serviceId: h.serviceId }, orderBy: { version: "desc" } })
        if (previous) await tx.serviceHeadcount.update({ where: { id: previous.id }, data: { isCurrent: true } })
      }
    }

    await tx.upload.delete({ where: { id: uploadId } })
  }, { timeout: 120_000, maxWait: 15_000 })

  // 7. Sundays: drop register headcounts on Sundays with no attendance left, then empty Sundays.
  for (const d of strings(summary?.serviceDates)) {
    const s = await db.service.findUnique({ where: { date: new Date(`${d}T00:00:00.000Z`) }, select: { id: true } })
    if (s) affectedServiceIds.add(s.id)
  }
  const services = await db.service.findMany({
    where: { id: { in: [...affectedServiceIds] } },
    select: {
      id: true, date: true, label: true,
      _count: { select: { attendance: true, notes: true } },
      headcounts: { select: { id: true, isCurrent: true, fromRegister: true, children: true, guests: true, upload: { select: { kind: true } } } },
    },
  })
  const resync: string[] = []
  for (const s of services) {
    if (s._count.attendance) {
      resync.push(isoDate(s.date))
      continue
    }
    for (const h of s.headcounts) {
      const followsRegister = h.fromRegister || h.upload?.kind === "attendance"
      if (!followsRegister) continue
      if (!h.children && !h.guests) {
        await db.serviceHeadcount.delete({ where: { id: h.id } })
        res.headcountsRemoved++
      } else {
        await db.serviceHeadcount.update({
          where: { id: h.id },
          data: { workers: 0, members: 0, firstTimers: 0, secondTimers: 0, male: 0, female: 0, total: h.children + h.guests },
        })
      }
    }
    const left = await db.serviceHeadcount.count({ where: { serviceId: s.id } })
    if (!left && !s._count.notes && !s.label) {
      await db.service.delete({ where: { id: s.id } })
      res.sundaysRemoved++
    }
  }

  // First/second timer counts on later Sundays depend on earlier attendance, so re-sync from the earliest affected Sunday on.
  const earliest = [...resync, ...services.map((s) => isoDate(s.date))].sort()[0]
  if (earliest) {
    const later = await db.service.findMany({
      where: { date: { gte: new Date(`${earliest}T00:00:00.000Z`) }, attendance: { some: {} } },
      select: { date: true },
    })
    await syncHeadcountsFromRegister(db, later.map((s) => isoDate(s.date)), null)
  }

  if (affectedMemberIds.size) {
    await db.member.updateMany({
      where: { id: { in: [...affectedMemberIds] }, attendance: { none: {} } },
      data: { firstSeenServiceId: null },
    })
  }
  await refreshDerivedMemberData(db)

  if (upload.blobUrl && blobConfigured()) await del(upload.blobUrl).catch(() => {})
  return res
}
