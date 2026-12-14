import { Prisma } from "@prisma/client"
import { requirePermission } from "@/lib/auth"
import { prisma } from "@/lib/db"
import { blobConfigured } from "@/lib/blob"
import { getSettings } from "@/lib/settings"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { EmptyState, PageHeader } from "@/components/common"
import { AttendanceImport } from "./import-client"
import { PendingAttendanceReviews } from "./pending-reviews"
import { UploadRowActions, type UploadDetails } from "./upload-row-actions"
import { recoverNeedsConfirmPeople } from "@/lib/import/review"

const obj = (v: Prisma.JsonValue | undefined | null) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Prisma.JsonObject) : null)
const arr = (v: Prisma.JsonValue | undefined) => (Array.isArray(v) ? v : [])
const num = (v: Prisma.JsonValue | undefined) => (typeof v === "number" ? v : 0)
const strs = (v: Prisma.JsonValue | undefined) => arr(v).filter((d): d is string => typeof d === "string")

const PENDING_REASON = {
  not_matched: "marked First Time = No but didn’t match anyone registered",
  not_on_link: "first timer who didn’t register on that Sunday’s first-timer link",
} as const
const CONFIRM_REASON = {
  contact: "phone or email matches more than one registered person",
  name: "no phone, and the name matches more than one registered person",
} as const

function uploadDetails(u: { id: number; fileName: string; kind: string; status: string; blobUrl: string | null; summary: Prisma.JsonValue }): UploadDetails {
  const s = obj(u.summary)
  const counts = s && !s.error ? (u.kind === "attendance"
    ? [
      { label: "People added", value: num(s.membersAdded) },
      { label: "People updated", value: num(s.membersUpdated) },
      { label: "Moved up a stage", value: num(s.membersPromoted) },
      { label: "Present marks added", value: num(s.attendanceAdded) },
      { label: "Sundays added", value: num(s.servicesAdded) },
    ]
    : [
      { label: "Saved", value: num(s.saved) },
      { label: "Replaced", value: num(s.replaced) },
      { label: "Notes added", value: num(s.notesAdded) },
      { label: "Failed", value: num(s.failed) },
    ]) : []
  const hc = obj(s?.headcount)
  return {
    id: u.id,
    fileName: u.fileName,
    kind: u.kind,
    status: u.status,
    hasOriginal: !!u.blobUrl,
    error: typeof s?.error === "string" ? s.error : null,
    counts,
    rejected: arr(s?.rejected).flatMap((r) => {
      const e = obj(r)
      if (!e || typeof e.reason !== "string") return []
      const where = typeof e.header === "string" ? `Column “${e.header}”` : typeof e.row === "number" ? `Row ${e.row}` : "File"
      return [{ where, reason: e.reason }]
    }),
    needsConfirm: arr(s?.membersNeedingConfirm).flatMap((r) => {
      const e = obj(r)
      if (!e || typeof e.row !== "number") return []
      return [{
        row: e.row,
        name: typeof e.name === "string" ? e.name : `Row ${e.row}`,
        reason: e.reason === "name" ? CONFIRM_REASON.name : e.reason === "contact" ? CONFIRM_REASON.contact : "matches more than one registered person",
        canReview: !!obj(e.person),
      }]
    }),
    pendingApproval: arr(s?.membersPendingApproval).flatMap((r) => {
      const e = obj(r)
      const p = obj(e?.person)
      if (!e || typeof e.row !== "number" || !p) return []
      return [{ row: e.row, name: `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim(), reason: e.reason === "not_on_link" ? PENDING_REASON.not_on_link : PENDING_REASON.not_matched }]
    }),
    headcount: hc ? { created: strs(hc.created), refreshed: strs(hc.refreshed), kept: strs(hc.kept) } : null,
  }
}

export const metadata = { title: "Uploads & import" }

export default async function UploadsPage() {
  await requirePermission("imports.manage")
  const loadUploads = () => prisma.upload.findMany({ orderBy: { uploadedAt: "desc" }, take: 200 })
  const [initialUploads, settings] = await Promise.all([loadUploads(), getSettings()])
  let uploads = initialUploads
  // Older uploads kept only the name of people who matched several records: fill in their details once.
  const recovered = await Promise.all(initialUploads
    .filter((u) => u.kind === "attendance" && u.status === "needs review")
    .map((u) => recoverNeedsConfirmPeople(prisma, u).catch(() => false)))
  if (recovered.some(Boolean)) uploads = await loadUploads()
  const pendingUploadsRaw = uploads.flatMap((upload) => {
    const summary = obj(upload.summary)
    if (!summary) return []
    const toReview = [
      ...arr(summary.membersPendingApproval).map((item) => ({ item, ambiguous: false })),
      ...arr(summary.membersNeedingConfirm).map((item) => ({ item, ambiguous: true })),
    ]
    const people = toReview.flatMap(({ item, ambiguous }) => {
      const entry = obj(item)
      if (!entry || typeof entry.row !== "number") return []
      const details = obj(entry.person)
      if (!details || typeof details.firstName !== "string" || typeof details.lastName !== "string") {
        // Details weren't kept: can only be dismissed.
        if (!ambiguous) return []
        return [{ row: entry.row, name: typeof entry.name === "string" ? entry.name : `Row ${entry.row}`, phone: null, email: null, gender: null, reason: "ambiguous" as const, canApprove: false }]
      }
      return [{
        row: entry.row,
        name: `${details.firstName} ${details.lastName}`.trim(),
        phone: typeof details.phone === "string" ? details.phone : null,
        email: typeof details.email === "string" ? details.email : null,
        gender: typeof details.gender === "string" ? details.gender : null,
        reason: ambiguous ? "ambiguous" as const : entry.reason === "not_on_link" ? "not_on_link" as const : "not_matched" as const,
        canApprove: true,
      }]
    })
    const dates = (summary as Prisma.JsonObject).serviceDates
    const serviceDates = Array.isArray(dates) ? dates.filter((d): d is string => typeof d === "string") : []
    return people.length ? [{ id: upload.id, fileName: upload.fileName, people, serviceDates }] : []
  })
  // People who registered on the first-timer link for those Sundays: offered as quick merge targets.
  const linkDates = [...new Set(pendingUploadsRaw.flatMap((u) => u.serviceDates))]
  const registrants = linkDates.length
    ? await prisma.firstTimerResponse.findMany({
      where: { link: { serviceDate: { in: linkDates.map((d) => new Date(`${d}T00:00:00.000Z`)) } }, member: { deletedAt: null } },
      select: { link: { select: { serviceDate: true } }, member: { select: { id: true, firstName: true, lastName: true, phone: true, altPhone: true, email: true, gender: true, status: true } } },
      orderBy: { createdAt: "asc" },
    })
    : []
  const pendingUploads = pendingUploadsRaw.map(({ serviceDates, ...u }) => ({
    ...u,
    linkRegistrants: registrants
      .filter((r) => r.member && serviceDates.includes(r.link.serviceDate.toISOString().slice(0, 10)))
      .map((r) => r.member!),
  }))
  return (
    <div className="stagger space-y-4">
      <PageHeader title="Uploads & import" description="Re-importing updates matching people (name + phone) and Sundays instead of duplicating them." />
      {!blobConfigured() && (
        <Alert><AlertDescription>Vercel Blob is not connected yet, so original files are not stored. Add BLOB_READ_WRITE_TOKEN to keep downloadable copies.</AlertDescription></Alert>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Import attendance file</CardTitle>
          <CardDescription>Upload the standard sheet with one TRUE/FALSE column per Sunday, or a weekly sheet with Name, Phone, Gender, and First Time (Yes/No). For weekly sheets, select the Sunday date above; the first word in Name is treated as the first name. Yes creates a First Timer record. No updates a matching person; unmatched people wait for approval or rejection below.</CardDescription>
        </CardHeader>
        <CardContent><AttendanceImport /></CardContent>
      </Card>
      {pendingUploads.length > 0 && (
        <Card id="review" className="scroll-mt-20">
          <CardHeader>
            <CardTitle className="text-base">Pending member approvals</CardTitle>
            <CardDescription>These attendees didn’t match exactly one registered person: they were marked First Time = No but weren’t found, they’re first timers who didn’t register on that Sunday’s first-timer link, or their details match several people. Pick a match (link registrants are listed first) to merge the attendance and fill blank details, create a new record, or reject the row.</CardDescription>
          </CardHeader>
          <CardContent><PendingAttendanceReviews uploads={pendingUploads} statuses={settings.statuses} /></CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle className="text-base">Upload history</CardTitle></CardHeader>
        <CardContent className="px-0">
          {uploads.length === 0 ? <div className="px-6"><EmptyState title="No uploads yet" /></div> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Date</TableHead><TableHead>Type</TableHead><TableHead>File</TableHead>
                  <TableHead className="text-right">Saved</TableHead><TableHead className="text-right">Failed</TableHead><TableHead>Status</TableHead><TableHead className="pr-6" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {uploads.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="pl-6 whitespace-nowrap">{u.uploadedAt.toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" })}</TableCell>
                    <TableCell className="capitalize">{u.kind}</TableCell>
                    <TableCell className="max-w-64 truncate">{u.fileName}</TableCell>
                    <TableCell className="text-right tabular-nums">{u.rowsOk}</TableCell>
                    <TableCell className="text-right tabular-nums">{u.rowsFailed}</TableCell>
                    <TableCell><Badge variant={u.status === "completed" ? "secondary" : u.status === "failed" ? "destructive" : "outline"}>{u.status}</Badge></TableCell>
                    <TableCell className="pr-6 text-right">
                      <UploadRowActions upload={uploadDetails(u)} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
