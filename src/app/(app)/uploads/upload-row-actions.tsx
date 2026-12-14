"use client"

import { useState } from "react"
import { Download, FileSearch, Trash2 } from "lucide-react"
import { toast } from "@/components/notifications"
import { useConfirm } from "@/components/confirm-dialog"
import { useActionMutation } from "@/hooks/use-action-mutation"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { deleteUploadAction, previewUploadDelete } from "./actions"

export type UploadDetails = {
  id: number
  fileName: string
  kind: string
  status: string
  hasOriginal: boolean
  error: string | null
  counts: { label: string; value: number }[]
  rejected: { where: string; reason: string }[]
  needsConfirm: { row: number; name: string; reason: string; canReview: boolean }[]
  pendingApproval: { row: number; name: string; reason: string }[]
  headcount: { created: string[]; refreshed: string[]; kept: string[] } | null
}

const fmtDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })

export function UploadRowActions({ upload }: { upload: UploadDetails }) {
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const confirm = useConfirm()
  const remove = useActionMutation((id: number) => deleteUploadAction(id), {
    success: (r) => ({
      title: `Deleted ${r.fileName}`,
      description: [
        `${r.marksRemoved} present marks removed`,
        r.marksKept ? `${r.marksKept} kept (another upload has them)` : null,
        `${r.membersDeleted} people removed`,
        r.membersKept ? `${r.membersKept} kept (recorded elsewhere too)` : null,
        r.statusesReverted ? `${r.statusesReverted} status changes undone` : null,
        r.sundaysRemoved ? `${r.sundaysRemoved} empty Sundays removed` : null,
      ].filter(Boolean).join(" · "),
    }),
  })
  const issues = upload.rejected.length + upload.needsConfirm.length + upload.pendingApproval.length

  async function onDelete() {
    setChecking(true)
    const info = await previewUploadDelete(upload.id).finally(() => setChecking(false))
    if (!info.ok) return toast.error(info.error)
    const ok = await confirm({
      title: `Delete ${info.fileName}?`,
      destructive: true,
      confirmLabel: "Delete upload",
      requireText: "DELETE",
      description: (
        <span className="block space-y-2">
          {info.kind === "attendance" ? (
            <span className="block">
              This removes the {info.marks} present marks this upload added, the {info.members} people it created
              (unless they were also recorded elsewhere), {info.statusChanges} status changes it made, and blank fields it filled in.
              Headcounts are recalculated and Sundays left empty are removed. Marks another upload also contained are kept.
            </span>
          ) : (
            <span className="block">This removes the {info.headcounts} headcounts this upload saved and restores the previous version where there was one.</span>
          )}
          {info.untracked && <span className="block font-medium text-destructive">Nothing was recorded against this upload, so deleting it only removes it from the history.</span>}
          {info.overlapping.length > 0 && (
            <span className="block text-amber-700 dark:text-amber-300">
              These older uploads cover the same Sunday but were imported before marks were tracked per upload, so attendance
              they shared with this one will also be removed: {info.overlapping.map((o) => o.fileName).join(", ")}. Re-import that file afterwards if you still need it.
            </span>
          )}
          <span className="block">This can’t be undone.</span>
        </span>
      ),
    })
    if (ok) remove.mutate(upload.id)
  }

  return (
    <div className="flex items-center justify-end gap-1">
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <FileSearch className="size-4" /> Details{issues > 0 && <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{issues}</span>}
      </Button>
      {upload.hasOriginal && <Button size="sm" variant="ghost" asChild><a href={`/api/uploads/${upload.id}`}><Download className="size-4" /> Original</a></Button>}
      <Button size="icon" variant="ghost" className="size-8 text-destructive hover:text-destructive" aria-label={`Delete ${upload.fileName}`}
        loading={checking || remove.isPending} onClick={onDelete}>
        {!(checking || remove.isPending) && <Trash2 className="size-4" />}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="break-all">{upload.fileName}</DialogTitle>
            <DialogDescription className="capitalize">{upload.kind} upload · {upload.status}</DialogDescription>
          </DialogHeader>
          <div className="space-y-5 text-left text-sm">
            {upload.error && <p className="rounded-md bg-destructive/10 p-3 text-destructive">Import failed: {upload.error}</p>}
            {upload.counts.length > 0 && (
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {upload.counts.map((c) => (
                  <div key={c.label} className="rounded-md bg-muted/50 p-2">
                    <dt className="text-xs text-muted-foreground">{c.label}</dt>
                    <dd className="text-base font-semibold tabular-nums">{c.value}</dd>
                  </div>
                ))}
              </dl>
            )}

            <Section title="Waiting for approval" empty="Nobody is waiting for approval." count={upload.pendingApproval.length}>
              {upload.pendingApproval.map((p) => <li key={p.row}><b>{p.name}</b> <span className="text-muted-foreground">(row {p.row})</span> — {p.reason}</li>)}
              {upload.pendingApproval.length > 0 && <li className="list-none pt-1"><a href="#review" className="font-medium text-primary underline-offset-4 hover:underline" onClick={() => setOpen(false)}>Review them under Pending member approvals</a></li>}
            </Section>

            <Section title="Needs confirmation" empty="No one matched more than one registered person." count={upload.needsConfirm.length}>
              {upload.needsConfirm.map((p) => (
                <li key={p.row}>
                  <b>{p.name}</b> <span className="text-muted-foreground">(row {p.row})</span> — {p.reason}
                  {!p.canReview && <span className="text-muted-foreground"> · details not kept, can only be dismissed</span>}
                </li>
              ))}
              {upload.needsConfirm.length > 0 && <li className="list-none pt-1"><a href="#review" className="font-medium text-primary underline-offset-4 hover:underline" onClick={() => setOpen(false)}>Resolve them under Pending member approvals</a></li>}
            </Section>

            <Section title="Not imported" empty="Every row and column was read." count={upload.rejected.length}>
              {upload.rejected.map((r, i) => <li key={i}><b>{r.where}</b> — {r.reason}</li>)}
            </Section>

            {upload.headcount && (upload.headcount.created.length + upload.headcount.refreshed.length + upload.headcount.kept.length > 0) && (
              <div className="space-y-1">
                <h4 className="font-semibold">Weekly headcount</h4>
                <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                  {upload.headcount.created.length > 0 && <li>Created for {upload.headcount.created.map(fmtDate).join(", ")}</li>}
                  {upload.headcount.refreshed.length > 0 && <li>Updated from the register for {upload.headcount.refreshed.map(fmtDate).join(", ")}</li>}
                  {upload.headcount.kept.length > 0 && <li>Left as entered by hand for {upload.headcount.kept.map(fmtDate).join(", ")}</li>}
                </ul>
              </div>
            )}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Section({ title, empty, count, children }: { title: string; empty: string; count: number; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <h4 className="font-semibold">{title} <span className="font-normal text-muted-foreground">({count})</span></h4>
      {count === 0 ? <p className="text-muted-foreground">{empty}</p> : <ul className="list-disc space-y-1 pl-5">{children}</ul>}
    </div>
  )
}
