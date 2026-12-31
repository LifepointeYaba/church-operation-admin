"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { useConfirm } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useActionMutation, useRunAction } from "@/hooks/use-action-mutation"
import type { EventInput } from "@/lib/checkin"
import { addFirstTimerLinkAction, deleteEventAction, removeCheckinAction, saveEventAction, setEventActiveAction } from "./actions"

/** Create an event, or change its name and times. */
export function EventDialog({ id, initial }: { id?: number; initial: EventInput }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [v, setV] = useState(initial)
  const m = useActionMutation((input: EventInput) => saveEventAction(id ?? null, input), {
    success: (r) => (r.created ? { title: "Event created", description: "Print the poster or share the link." } : "Event saved"),
    onSuccess: (r) => { setOpen(false); if (r.created) router.push(`/events?e=${r.id}`) },
  })
  const field = (label: string, key: keyof EventInput, type: string, onChange?: (value: string) => void) => (
    <label className="min-w-0 space-y-1 text-sm">
      <span className="block font-medium">{label}</span>
      <Input type={type} required maxLength={type === "text" ? 60 : undefined} className="h-10" value={v[key]} onChange={(e) => (onChange ?? ((value) => setV({ ...v, [key]: value })))(e.target.value)} />
    </label>
  )
  // Changing the day moves the opening and closing times with it.
  const setDate = (date: string) => {
    const days = (Date.parse(date) - Date.parse(v.date)) / 86400000
    const shift = (t: string) => new Date(Date.parse(`${t}Z`) + days * 86400000).toISOString().slice(0, 16)
    setV(Number.isFinite(days) ? { ...v, date, opens: shift(v.opens), closes: shift(v.closes) } : { ...v, date })
  }
  return (
    <>
      <Button size={id ? "sm" : "default"} variant={id ? "outline" : "default"} onClick={() => { setV(initial); setOpen(true) }}>
        {id ? <><Pencil className="size-4" /> Edit name and times</> : <><Plus className="size-4" /> New event</>}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{id ? "Edit event" : "New event"}</DialogTitle>
            <DialogDescription>For special days like Cross Over. For normal Sundays, use the Sunday service code.</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(v) }}>
            <div className="grid gap-3 sm:grid-cols-2">
              {field("Event name", "name", "text")}
              {field("Date", "date", "date", setDate)}
              {field("Check-in opens", "opens", "datetime-local")}
              {field("Check-in closes", "closes", "datetime-local")}
            </div>
            <p className="text-sm text-muted-foreground">If the event runs past midnight, set the closing time on the next day. Everyone still counts for the event date.</p>
            <Button className="w-full" loading={m.isPending}>{id ? "Save" : "Create event"}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function EventActiveToggle({ id, active }: { id: number; active: boolean }) {
  const { run, isPending } = useRunAction()
  return (
    <Button size="sm" variant="outline" loading={isPending} onClick={() => run(() => setEventActiveAction(id, !active), active ? "Check-in closed" : "Check-in reopened")}>
      {active ? "Close check-in now" : "Reopen check-in"}
    </Button>
  )
}

export function DeleteEventButton({ id, name, checkins }: { id: number; name: string; checkins: number }) {
  const confirm = useConfirm()
  const router = useRouter()
  const m = useActionMutation((v: number) => deleteEventAction(v), {
    success: (r) => ({ title: "Event deleted", description: r.membersDeleted ? `${r.membersDeleted} member record${r.membersDeleted === 1 ? "" : "s"} it created ${r.membersDeleted === 1 ? "was" : "were"} deleted too.` : undefined }),
    onSuccess: () => router.push("/events"),
  })
  return (
    <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" loading={m.isPending}
      onClick={async () => {
        const ok = await confirm({
          title: `Delete ${name}?`,
          description: checkins
            ? `This deletes the event and its ${checkins} check-in${checkins === 1 ? "" : "s"}. New people it added who have nothing else on record are deleted too. The QR code stops working. This can’t be undone.`
            : "The link and its QR code stop working. This can’t be undone.",
          confirmLabel: "Delete event", destructive: true,
        })
        if (ok) m.mutate(id)
      }}>
      {!m.isPending && <Trash2 className="size-4" />} Delete event
    </Button>
  )
}

export function RemoveCheckinButton({ id, name, isNew, sunday }: { id: number; name: string; isNew: boolean; sunday: boolean }) {
  const confirm = useConfirm()
  const m = useActionMutation((v: number) => removeCheckinAction(v), {
    success: (r) => ({ title: `${r.name} removed`, description: r.memberDeleted ? "Their member record was deleted too." : undefined }),
  })
  return (
    <Button size="icon" variant="ghost" aria-label={`Remove ${name}`} loading={m.isPending}
      onClick={async () => {
        const ok = await confirm({
          title: `Remove ${name}?`,
          description: `Removes this check-in${sunday ? " and marks them absent for this Sunday" : ""}.${isNew ? " If they have nothing else on record, the member record it created is deleted too." : ""}`,
          confirmLabel: "Remove", destructive: true,
        })
        if (ok) m.mutate(id)
      }}>
      {!m.isPending && <Trash2 className="size-4" />}
    </Button>
  )
}

export function AddFirstTimerLinkButton({ eventId }: { eventId: number }) {
  const { run, isPending } = useRunAction()
  return <Button size="sm" variant="outline" loading={isPending} onClick={() => run(() => addFirstTimerLinkAction(eventId), "First timer link created")}>Create first timer link</Button>
}

/** While check-in is open, brings in new check-ins without reloading the page. */
export function LiveRefresh({ seconds = 10 }: { seconds?: number }) {
  const router = useRouter()
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) router.refresh() }, seconds * 1000)
    return () => clearInterval(t)
  }, [router, seconds])
  return null
}
