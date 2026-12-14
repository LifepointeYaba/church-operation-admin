"use server"

import { requirePermission } from "@/lib/auth"
import { prisma } from "@/lib/db"
import { audit } from "@/lib/audit"
import { refreshData } from "@/lib/revalidate"
import { readGrid } from "@/lib/import/csv"
import { parseAttendanceGrid } from "@/lib/import/attendance"
import { applyAttendanceImport, refreshDerivedMemberData, type ClearableField } from "@/lib/import/apply"
import { deleteUpload, overlappingLegacyUploads } from "@/lib/import/delete-upload"
import { promoteFoundMembers } from "@/lib/status-progression"
import { syncHeadcountsFromRegister } from "@/lib/headcount-sync"
import { storeFile } from "@/lib/blob"
import { getSettings } from "@/lib/settings"
import type { Prisma } from "@prisma/client"
import type { ParsedPerson } from "@/lib/import/attendance"
import { matchAttendancePerson } from "@/lib/import/matching"
import { cleanName, nameKey as makeNameKey } from "@/lib/keys"
import { normalizePhone } from "@/lib/phone"
import { createHash } from "node:crypto"
import { linkSundaysWithResponses, needsLinkReview } from "@/lib/first-timers"

async function read(form: FormData) {
  const file = form.get("file")
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose the attendance CSV or Excel file")
  if (file.size > 10 * 1024 * 1024) throw new Error("File is larger than 10 MB")
  const buf = Buffer.from(await file.arrayBuffer())
  const sundayDate = form.get("sundayDate")
  return {
    file,
    buf,
    parsed: parseAttendanceGrid(readGrid(buf, file.name), undefined, typeof sundayDate === "string" ? sundayDate : undefined),
  }
}

type ParsedAttendance = Awaited<ReturnType<typeof read>>["parsed"]

/**
 * Detects a re-upload: either the exact same file was imported before, or every Sunday in
 * the file already has attendance recorded. Multi-Sunday sheets that add at least one new
 * Sunday are allowed through (re-importing them only merges), but report the overlap.
 */
async function findDuplicateUpload(fileHash: string, parsed: ParsedAttendance) {
  const dates = [...new Set(parsed.services.map((s) => s.date))].sort()
  const [sameFile, recorded] = await Promise.all([
    prisma.upload.findFirst({
      where: { kind: "attendance", summary: { path: ["fileHash"], equals: fileHash } },
      orderBy: { uploadedAt: "desc" },
      select: { id: true, fileName: true, uploadedAt: true },
    }),
    // Marks added by the first-timer form don't count as "already uploaded".
    dates.length
      ? prisma.$queryRaw<{ date: Date }[]>`
        SELECT DISTINCT s.date FROM services s JOIN attendance a ON a.service_id = s.id
        WHERE s.date = ANY(${dates}::date[])
          AND NOT EXISTS (
            SELECT 1 FROM first_timer_responses r JOIN first_timer_links l ON l.id = r.link_id
            WHERE r.member_id = a.member_id AND l.service_date = s.date)`
      : Promise.resolve([]),
  ])
  const alreadyRecorded = recorded.map((s) => s.date.toISOString().slice(0, 10)).sort()
  const allWeeksRecorded = dates.length > 0 && alreadyRecorded.length === dates.length
  return {
    blocked: Boolean(sameFile) || allWeeksRecorded,
    sameFile: sameFile ? { id: sameFile.id, fileName: sameFile.fileName, uploadedAt: sameFile.uploadedAt.toISOString() } : null,
    alreadyRecorded,
    allWeeksRecorded,
  }
}

function hashFile(buf: Buffer) {
  return createHash("sha256").update(buf).digest("hex")
}

export async function previewAttendanceImport(form: FormData) {
  await requirePermission("imports.manage")
  try {
    const { buf, parsed } = await read(form)
    const duplicate = await findDuplicateUpload(hashFile(buf), parsed)
    const existing = await prisma.member.findMany({
      where: { deletedAt: null },
      select: { id: true, nameKey: true, phoneKey: true, email: true },
    })
    const services = await prisma.service.findMany({ select: { date: true, label: true } })
    const haveDates = new Set(services.map((s) => s.date.toISOString().slice(0, 10)))
    const labelOf = new Map(services.map((s) => [s.date.toISOString().slice(0, 10), s.label]))
    const linkSundays = await linkSundaysWithResponses(prisma, parsed.services.map((s) => s.date))
    const matches = parsed.people.map((person) => ({ person, result: matchAttendancePerson(person, existing) }))
    const matched = matches.filter(({ result }) => result.kind === "matched").length
    const toReview = (person: ParsedPerson) => person.firstTime === false || needsLinkReview(person, linkSundays)
    const unmatchedExisting = matches.filter(({ person, result }) => toReview(person) && result.kind === "unmatched")
    const needsConfirm = matches.filter(({ result }) => result.kind === "ambiguous")
    return {
      ok: true as const,
      people: parsed.people.length,
      matched,
      added: matches.filter(({ person, result }) => !toReview(person) && result.kind === "unmatched").length,
      /** First timers in the file who are on a Sunday with a first-timer link but didn't register on it. */
      notOnLink: matches.filter(({ person, result }) => person.firstTime !== false && needsLinkReview(person, linkSundays) && result.kind === "unmatched").length,
      linkSundays: [...linkSundays],
      pendingApproval: unmatchedExisting.map(({ person }) => ({ row: person.row, name: `${person.firstName} ${person.lastName}`.trim() })),
      needsConfirm: needsConfirm.map(({ person }) => ({ row: person.row, name: `${person.firstName} ${person.lastName}`.trim() })),
      flagged: parsed.people.filter((p) => p.flags.length).length,
      sundays: parsed.services.length,
      newSundays: parsed.services.filter((s) => !haveDates.has(s.date)).length,
      /** Each Sunday in the file with its current label, so labels can be set before importing. */
      serviceDates: [...new Set(parsed.services.map((s) => s.date))].sort().map((date) => ({ date, label: labelOf.get(date) ?? null })),
      marks: parsed.people.reduce((a, p) => a + p.present.length, 0),
      rejectedColumns: parsed.rejectedColumns,
      rejectedRows: parsed.rejectedRows,
      duplicate,
    }
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Could not read the file" }
  }
}

export async function commitAttendanceImport(
  form: FormData, createUnmatchedNoPhone: boolean, allowDuplicate = false,
  /** Sunday labels chosen in the preview, by ISO date ("" = regular Sunday). */
  labels: Record<string, string> = {},
) {
  await requirePermission("imports.manage")
  let uploadId: number | null = null
  try {
    const { file, buf, parsed } = await read(form)
    const fileHash = hashFile(buf)
    const duplicate = await findDuplicateUpload(fileHash, parsed)
    if (duplicate.blocked && !allowDuplicate) {
      return {
        ok: false as const,
        error: duplicate.sameFile
          ? `This exact file was already imported as “${duplicate.sameFile.fileName}”.`
          : `Attendance for ${duplicate.alreadyRecorded.join(", ")} has already been uploaded.`,
        duplicate,
      }
    }
    const serviceDates = [...new Set(parsed.services.map((s) => s.date))].sort()
    const blobUrl = await storeFile("attendance", file.name, buf, file.type)
    const upload = await prisma.upload.create({ data: { kind: "attendance", fileName: file.name, blobUrl, status: "processing" } })
    uploadId = upload.id
    const sum = await applyAttendanceImport(prisma, parsed, { createUnmatchedNoPhone, uploadId: upload.id })
    const headcount = await syncHeadcountsFromRegister(prisma, serviceDates, upload.id)
    const labelsSet = await applySundayLabels(serviceDates, labels, upload.id)
    await prisma.upload.update({
      where: { id: upload.id },
      data: {
        rowsOk: parsed.people.length - sum.membersNeedingConfirm.length - sum.membersPendingApproval.length,
        rowsFailed: sum.rejected.length + sum.membersNeedingConfirm.length,
        status: sum.membersPendingApproval.length || sum.membersNeedingConfirm.length ? "needs review" : "completed",
        summary: { ...sum, headcount, fileHash, serviceDates, reimport: duplicate.blocked },
      },
    })
    await audit("import", "upload", upload.id, null, { ...sum, reimport: duplicate.blocked })
    refreshData()
    return { ok: true as const, ...sum, headcount, labelsSet }
  } catch (e) {
    const error = e instanceof Error ? e.message : "Import failed"
    if (uploadId !== null) {
      await prisma.upload.update({ where: { id: uploadId }, data: { status: "failed", summary: { error } } }).catch(() => {})
      refreshData()
    }
    return { ok: false as const, error }
  }
}

/** Save labels for Sundays in this upload; each change is audited. Returns how many changed. */
async function applySundayLabels(dates: string[], labels: Record<string, string>, uploadId: number) {
  let changed = 0
  for (const date of dates) {
    if (!(date in labels)) continue
    const next = cleanName(labels[date]).slice(0, 60) || null
    const service = await prisma.service.findUnique({ where: { date: new Date(`${date}T00:00:00Z`) } })
    if (!service || service.label === next) continue
    await prisma.service.update({ where: { id: service.id }, data: { label: next } })
    await audit("service_label", "service", date, { label: service.label }, { label: next, uploadId })
    changed++
  }
  return changed
}

function jsonObject(value: Prisma.JsonValue | null): Prisma.JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Prisma.JsonObject : null
}

function pendingPerson(value: Prisma.JsonValue | undefined, row: number): ParsedPerson | null {
  const entry = jsonObject(value ?? null)
  const person = jsonObject(entry?.person ?? null)
  if (!person || person.row !== row) return null
  const stringValue = (key: string) => person[key]
  const nullableString = (key: string) => {
    const v = stringValue(key)
    return typeof v === "string" || v === null ? v : undefined
  }
  const arrayOfStrings = (key: string) => {
    const v = stringValue(key)
    return Array.isArray(v) && v.every((item) => typeof item === "string") ? v as string[] : undefined
  }
  const firstName = stringValue("firstName")
  const lastName = stringValue("lastName")
  const nameKey = stringValue("nameKey")
  const phone = nullableString("phone")
  const phoneKey = nullableString("phoneKey")
  const email = nullableString("email")
  const personResponsible = nullableString("personResponsible")
  const gender = nullableString("gender")
  const teams = arrayOfStrings("teams")
  const flags = arrayOfStrings("flags")
  const present = arrayOfStrings("present")
  const status = stringValue("status")
  if (
    typeof firstName !== "string" || typeof lastName !== "string" || typeof nameKey !== "string" ||
    phone === undefined || phoneKey === undefined || email === undefined || personResponsible === undefined ||
    gender === undefined || !teams || !flags || !present || typeof status !== "string"
  ) return null
  return {
    row,
    firstName,
    lastName,
    nameKey,
    phone,
    phoneKey,
    email,
    teams,
    status,
    personResponsible,
    gender,
    flags,
    firstTime: false,
    present,
  }
}

export async function searchPendingAttendanceMembers(uploadId: number, row: number, query: string) {
  await requirePermission("imports.manage")
  try {
    if (!Number.isSafeInteger(uploadId) || uploadId < 1 || !Number.isSafeInteger(row) || row < 2) {
      throw new Error("Invalid upload or row")
    }
    const upload = await prisma.upload.findUnique({ where: { id: uploadId }, select: { kind: true, summary: true } })
    if (!upload || upload.kind !== "attendance") throw new Error("Attendance upload not found")
    if (!findReviewEntry(jsonObject(upload.summary), row)) throw new Error("Pending member could not be found; refresh and try again")

    const term = query.trim()
    if (term.length < 2) throw new Error("Enter at least 2 characters to search")
    const normalizedPhone = normalizePhone(term).phoneKey
    const digits = term.replace(/\D/g, "")
    const phoneSearch = digits.startsWith("0")
      ? `+234${digits.slice(1)}`
      : digits.startsWith("234")
        ? `+${digits}`
        : /^[789]/.test(digits)
          ? `+234${digits}`
          : null
    const terms = term.split(/\s+/).filter(Boolean)
    const where: Prisma.MemberWhereInput = {
      deletedAt: null,
      OR: [
        { phone: { contains: term } },
        ...(phoneSearch ? [{ phoneKey: { contains: phoneSearch } }] : []),
        ...(normalizedPhone ? [{ phoneKey: normalizedPhone }] : []),
        { email: { contains: term, mode: "insensitive" } },
        {
          AND: terms.map((word) => ({
            OR: [
              { firstName: { contains: word, mode: "insensitive" } },
              { lastName: { contains: word, mode: "insensitive" } },
            ],
          })),
        },
      ],
    }
    const members = await prisma.member.findMany({
      where,
      select: { id: true, firstName: true, lastName: true, phone: true, altPhone: true, email: true, gender: true, status: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      take: 10,
    })
    return { ok: true as const, members }
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Could not search members" }
  }
}

export async function resolvePendingAttendanceImport(
  uploadId: number,
  row: number,
  decision: "approve" | "reject",
  status = "Member",
  selectedMemberId?: number,
) {
  await requirePermission("imports.manage")
  try {
    if (!Number.isSafeInteger(uploadId) || uploadId < 1 || !Number.isSafeInteger(row) || row < 2) {
      throw new Error("Invalid upload or row")
    }
    if (decision !== "approve" && decision !== "reject") throw new Error("Invalid review decision")
    if (selectedMemberId !== undefined && (!Number.isSafeInteger(selectedMemberId) || selectedMemberId < 1)) {
      throw new Error("Invalid selected member")
    }
    const upload = await prisma.upload.findUnique({ where: { id: uploadId } })
    if (!upload || upload.kind !== "attendance") throw new Error("Attendance upload not found")
    const summary = jsonObject(upload.summary)
    const found = findReviewEntry(summary, row)
    if (!summary || !found) throw new Error("Pending member could not be found; refresh and try again")
    const candidate = found.person
    if (!candidate && decision === "approve") throw new Error("This person’s details weren’t kept with the upload, so they can only be dismissed")
    const filled: { memberId: number; field: ClearableField; value: string }[] = []

    let approvedMemberCreated = false
    let approvedMemberUpdated = false
    let approvedMarksAdded = 0
    let approvedPromoted = 0
    if (decision === "approve") {
      const settings = await getSettings()
      if (selectedMemberId === undefined && !settings.statuses.includes(status)) throw new Error("Choose a valid member status")
      const updatedCandidate = { ...candidate!, status }
      const { member, created, updated, marksAdded, promoted } = await prisma.$transaction(async (tx) => {
        let existing: { id: number; firstName: string; lastName: string; nameKey: string; phone: string | null; phoneKey: string | null; altPhone: string | null; email: string | null; gender: string | null; personResponsible: string | null } | null = null
        if (selectedMemberId !== undefined) {
          existing = await tx.member.findFirst({
            where: { id: selectedMemberId, deletedAt: null },
            select: { id: true, firstName: true, lastName: true, nameKey: true, phone: true, phoneKey: true, altPhone: true, email: true, gender: true, personResponsible: true },
          })
          if (!existing) throw new Error("Selected member is no longer available")
        } else if (found.list === "membersNeedingConfirm") {
          // Matched several people at import time: no single match, so "create new" means a new record.
          existing = null
        } else {
          const registered = await tx.member.findMany({
            where: { deletedAt: null },
            select: { id: true, nameKey: true, phoneKey: true, email: true },
          })
          const match = matchAttendancePerson(updatedCandidate, registered)
          if (match.kind === "ambiguous") throw new Error("Contact details now match multiple registered people; please resolve the match before approving")
          if (match.kind === "matched") {
            existing = await tx.member.findUnique({
              where: { id: match.member.id },
              select: { id: true, firstName: true, lastName: true, nameKey: true, phone: true, phoneKey: true, altPhone: true, email: true, gender: true, personResponsible: true },
            })
          }
        }
        const saved = existing ?? await tx.member.create({
          data: {
            firstName: updatedCandidate.firstName,
            lastName: updatedCandidate.lastName,
            nameKey: updatedCandidate.nameKey,
            phone: updatedCandidate.phone,
            phoneKey: updatedCandidate.phoneKey,
            email: updatedCandidate.email,
            gender: updatedCandidate.gender,
            status: updatedCandidate.status,
            personResponsible: updatedCandidate.personResponsible,
            flags: updatedCandidate.flags,
            uploadId,
          },
          select: { id: true },
        })
        let updated = false
        if (existing) {
          const data: Prisma.MemberUpdateInput = {}
          for (const field of ["email", "gender", "personResponsible"] as const) {
            const value = updatedCandidate[field]
            if (!existing[field] && value) {
              data[field] = value
              filled.push({ memberId: existing.id, field, value })
            }
          }
          if (!existing.phone && updatedCandidate.phone) {
            data.phone = updatedCandidate.phone
            data.phoneKey = updatedCandidate.phoneKey
          } else if (existing.phone && updatedCandidate.phone && !existing.altPhone && existing.phoneKey !== updatedCandidate.phoneKey) {
            data.altPhone = updatedCandidate.phone
            filled.push({ memberId: existing.id, field: "altPhone", value: updatedCandidate.phone })
          }
          if (!existing.lastName && updatedCandidate.lastName) {
            data.lastName = updatedCandidate.lastName
            data.nameKey = makeNameKey(existing.firstName, updatedCandidate.lastName)
          }
          if (Object.keys(data).length) {
            await tx.member.update({ where: { id: existing.id }, data })
            updated = true
          }
        } else {
          await tx.statusHistory.create({
            data: { memberId: saved.id, old: null, new: updatedCandidate.status, reason: "Approved from weekly attendance import", uploadId },
          })
        }
        let marksAdded = 0
        for (const iso of updatedCandidate.present) {
          const service = await tx.service.findUnique({ where: { date: new Date(`${iso}T00:00:00.000Z`) }, select: { id: true } })
          if (!service) throw new Error(`The attendance service for ${iso} no longer exists`)
          const result = await tx.attendance.createMany({
            data: [{ memberId: saved.id, serviceId: service.id, uploadId }],
            skipDuplicates: true,
          })
          await tx.uploadMark.createMany({ data: [{ uploadId, memberId: saved.id, serviceId: service.id }], skipDuplicates: true })
          marksAdded += result.count
        }
        // A merged existing person who gained a new Sunday moves up a stage.
        const promoted = existing && marksAdded > 0
          ? await promoteFoundMembers(tx, [existing.id], "Attended again (merged during import review)", uploadId)
          : 0
        return { member: saved, created: !existing, updated, marksAdded, promoted }
      })
      approvedMemberCreated = created
      approvedMemberUpdated = updated
      approvedMarksAdded = marksAdded
      approvedPromoted = promoted
      await refreshDerivedMemberData(prisma)
      // Keep the weekly headcount in step with the attendance this merge added.
      if (marksAdded > 0) await syncHeadcountsFromRegister(prisma, updatedCandidate.present, uploadId)
      await audit("import_approve", "member", member.id, null, { uploadId, row })
    } else {
      await audit("import_reject", "upload", uploadId, null, { row, name: found.name })
    }

    const remaining = found.entries.filter((item) => jsonObject(item)?.row !== row)
    const nextSummary: Prisma.JsonObject = {
      ...summary,
      [found.list]: remaining,
      ...(filled.length ? { filled: [...(Array.isArray(summary.filled) ? summary.filled : []), ...filled] } : {}),
      ...(decision === "reject"
        ? { rejected: [...(Array.isArray(summary.rejected) ? summary.rejected : []), { row, reason: "Rejected during review" }] }
        : {
          membersAdded: Number(summary.membersAdded ?? 0) + (approvedMemberCreated ? 1 : 0),
          membersUpdated: Number(summary.membersUpdated ?? 0) + (approvedMemberUpdated ? 1 : 0),
          attendanceAdded: Number(summary.attendanceAdded ?? 0) + approvedMarksAdded,
          membersPromoted: Number(summary.membersPromoted ?? 0) + approvedPromoted,
          }),
    }
    await prisma.upload.update({
      where: { id: uploadId },
      data: {
        summary: nextSummary,
        rowsOk: upload.rowsOk + (decision === "approve" ? 1 : 0),
        // "Needs confirm" people were already counted as failed; a rejection there changes nothing.
        rowsFailed: Math.max(0, upload.rowsFailed + (decision === "reject" ? (found.list === "membersNeedingConfirm" ? 0 : 1) : (found.list === "membersNeedingConfirm" ? -1 : 0))),
        status: reviewsLeft(nextSummary) ? "needs review" : "completed",
      },
    })
    refreshData()
    return { ok: true as const }
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Could not resolve member review" }
  }
}

type ReviewList = "membersPendingApproval" | "membersNeedingConfirm"

/** Find a person waiting for review in either list of an upload's summary. */
function findReviewEntry(summary: Prisma.JsonObject | null, row: number) {
  if (!summary) return null
  for (const list of ["membersPendingApproval", "membersNeedingConfirm"] as ReviewList[]) {
    const entries = summary[list]
    if (!Array.isArray(entries)) continue
    const item = entries.find((e) => jsonObject(e)?.row === row)
    const entry = jsonObject(item ?? null)
    if (!entry) continue
    const person = pendingPerson(item, row)
    const name = typeof entry.name === "string" ? entry.name : person ? `${person.firstName} ${person.lastName}`.trim() : `Row ${row}`
    return { list, entries, person, name }
  }
  return null
}

function reviewsLeft(summary: Prisma.JsonObject) {
  return (["membersPendingApproval", "membersNeedingConfirm"] as const)
    .some((k) => Array.isArray(summary[k]) && (summary[k] as Prisma.JsonArray).length > 0)
}

/** What deleting an upload will touch, shown before the person confirms. */
export async function previewUploadDelete(uploadId: number) {
  await requirePermission("imports.manage")
  try {
    if (!Number.isSafeInteger(uploadId) || uploadId < 1) throw new Error("Invalid upload")
    const upload = await prisma.upload.findUnique({
      where: { id: uploadId },
      select: { fileName: true, kind: true, _count: { select: { attendance: true, members: true, statusHistory: true, headcounts: true, marks: true } } },
    })
    if (!upload) throw new Error("Upload not found")
    const overlapping = await overlappingLegacyUploads(prisma, uploadId)
    return {
      ok: true as const,
      fileName: upload.fileName,
      kind: upload.kind,
      marks: upload._count.attendance,
      members: upload._count.members,
      statusChanges: upload._count.statusHistory,
      headcounts: upload._count.headcounts,
      /** Nothing was recorded against this upload (e.g. imported before tracking and not matched). */
      untracked: upload.kind === "attendance" && upload._count.attendance + upload._count.marks + upload._count.members === 0,
      overlapping,
    }
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Could not load the upload" }
  }
}

export async function deleteUploadAction(uploadId: number) {
  await requirePermission("imports.manage")
  try {
    if (!Number.isSafeInteger(uploadId) || uploadId < 1) throw new Error("Invalid upload")
    const before = await prisma.upload.findUnique({ where: { id: uploadId }, select: { fileName: true, kind: true, uploadedAt: true, rowsOk: true, rowsFailed: true } })
    if (!before) throw new Error("Upload not found")
    const result = await deleteUpload(prisma, uploadId)
    await audit("upload_delete", "upload", uploadId, before, result)
    refreshData()
    return { ok: true as const, ...result }
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Could not delete the upload" }
  }
}
