import type { Prisma, PrismaClient } from "@prisma/client"
import { readGrid } from "./csv"
import { parseAttendanceGrid } from "./attendance"

const asObject = (v: Prisma.JsonValue | null | undefined) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Prisma.JsonObject) : null

/**
 * Uploads made before "needs confirm" people were stored in full only kept their row and name.
 * Re-read the original file once to fill in their details so they can be reviewed like the rest.
 * Entries that can't be recovered are marked so they're only offered for dismissal.
 */
export async function recoverNeedsConfirmPeople(db: PrismaClient, upload: { id: number; fileName: string; blobUrl: string | null; summary: Prisma.JsonValue }) {
  const summary = asObject(upload.summary)
  const list = summary?.membersNeedingConfirm
  if (!summary || !Array.isArray(list)) return false
  const missing = list.some((item) => {
    const e = asObject(item)
    return e && !e.person && !e.unrecoverable
  })
  if (!missing) return false

  let people: Map<number, Prisma.JsonObject> | null = null
  if (upload.blobUrl) {
    let buf: Buffer
    try {
      const file = await fetch(upload.blobUrl)
      if (!file.ok) return false
      buf = Buffer.from(await file.arrayBuffer())
    } catch {
      // Couldn't reach the stored file right now: try again next time rather than giving up.
      return false
    }
    try {
      const dates = Array.isArray(summary.serviceDates) ? summary.serviceDates.filter((d): d is string => typeof d === "string") : []
      const parsed = parseAttendanceGrid(readGrid(buf, upload.fileName), undefined, dates.length === 1 ? dates[0] : undefined)
      people = new Map(parsed.people.map((p) => [p.row, JSON.parse(JSON.stringify(p)) as Prisma.JsonObject]))
    } catch {
      people = null
    }
  }
  const next = list.map((item) => {
    const e = asObject(item)
    if (!e || e.person || e.unrecoverable) return item
    const person = typeof e.row === "number" ? people?.get(e.row) : undefined
    return person ? { ...e, person } : { ...e, unrecoverable: true }
  })
  await db.upload.update({ where: { id: upload.id }, data: { summary: { ...summary, membersNeedingConfirm: next } } })
  return true
}
