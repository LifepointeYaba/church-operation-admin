"use client"

import { useDeferredValue, useMemo, useState } from "react"
import Link from "next/link"
import { Eye, MessageCircle } from "lucide-react"
import { EmptyState } from "@/components/common"
import { SelectField } from "@/components/select-field"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { WrapPlayer } from "@/components/wrap/wrap-player"
import { useRunAction } from "@/hooks/use-action-mutation"
import type { WrapCategory } from "@/lib/wrap-shared"
import { cn } from "@/lib/utils"
import { resolveCheckAction, retryFailedAction, whatsappSentAction } from "./actions"
import type { Entry } from "./year-wrap-client"

const PAGE = 50

type State = "none" | "out" | "sent" | "whatsapp" | "failed" | "check" | "sending" | "unsubscribed" | "noemail" | "nocontact" | "waiting"
const LABEL: Record<State, string> = {
  none: "No wrap", out: "Left out", sent: "Sent", whatsapp: "Sent on WhatsApp", failed: "Failed", check: "Check", sending: "Sending",
  unsubscribed: "Unsubscribed", noemail: "No email", nocontact: "No email or phone", waiting: "Waiting",
}
const TONE: Partial<Record<State, string>> = {
  sent: "bg-status-good-soft text-status-good", whatsapp: "bg-status-good-soft text-status-good",
  failed: "bg-status-bad-soft text-status-bad", check: "bg-warning-soft text-warning",
}

export function stateOf(e: Entry): State {
  if (e.visits < 2) return "none"
  if (!e.gets) return "out"
  const r = e.recipient
  if (r && r.status !== "waiting") return r.status as State
  if (r?.whatsappSent) return "whatsapp"
  if (e.optedOut) return "unsubscribed"
  if (!e.hasEmail) return e.phone ? "noemail" : "nocontact"
  return "waiting"
}

export function PeopleTab({ entries, categories, approved }: { entries: Entry[]; categories: WrapCategory[]; approved: boolean }) {
  const [q, setQ] = useState("")
  const [category, setCategory] = useState("")
  const [state, setState] = useState("")
  const [shown, setShown] = useState(PAGE)
  const [preview, setPreview] = useState<Entry | null>(null)
  const { run, isPending } = useRunAction()
  const query = useDeferredValue(q.trim().toLowerCase())

  const rows = useMemo(() => entries.map((e) => ({ e, s: stateOf(e) })), [entries])
  const states = useMemo(() => [...new Set(rows.map((r) => r.s))], [rows])
  const found = rows.filter(({ e, s }) =>
    (!query || e.name.toLowerCase().includes(query) || e.email?.toLowerCase().includes(query)) && (!category || e.category === category) && (!state || s === state))

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:flex sm:flex-wrap">
        <Input type="search" aria-label="Search name or email" placeholder="Search name or email" className="sm:w-64" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE) }} />
        <SelectField aria-label="Category" className="w-full sm:w-48" value={category} onValueChange={(v) => { setCategory(v); setShown(PAGE) }}
          options={[{ value: "", label: "All categories" }, ...[...new Set(categories.map((c) => c.name))].map((n) => ({ value: n, label: n }))]} />
        <SelectField aria-label="Status" className="w-full sm:w-48" value={state} onValueChange={(v) => { setState(v); setShown(PAGE) }}
          options={[{ value: "", label: "Any status" }, ...states.map((s) => ({ value: s, label: LABEL[s] }))]} />
        <p className="self-center text-sm text-muted-foreground" role="status">{found.length} {found.length === 1 ? "person" : "people"}</p>
      </div>

      {!found.length ? <EmptyState title="Nobody matches">Try a different search or filter.</EmptyState> : (
        <ul className="divide-y rounded-xl border bg-card">
          {found.slice(0, shown).map(({ e, s }) => {
            const r = e.recipient
            return (
              <li key={e.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto]">
                <div className="min-w-0">
                  <Link href={`/members/${e.id}`} className="block truncate font-medium hover:underline">{e.name}</Link>
                  <span className={cn("block truncate text-muted-foreground", !e.hasEmail && "italic")}>{e.email ?? "No email"}{e.email && !e.hasEmail && " (not valid)"}</span>
                </div>
                <div className="col-start-1 md:col-start-auto">
                  <span className="font-semibold tabular-nums">{e.visits}</span> {e.visits === 1 ? "Sunday" : "Sundays"}
                  <span className="text-muted-foreground"> · {e.category}</span>
                </div>
                <div className="col-start-1 flex flex-wrap items-center gap-2 md:col-start-auto">
                  <Badge variant="secondary" className={TONE[s]}>{LABEL[s]}</Badge>
                  {r?.sentAt && <span className="text-xs text-muted-foreground">{new Date(r.sentAt).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short" })}</span>}
                  {r?.opened && <span className="text-xs text-muted-foreground">Opened</span>}
                  {r?.error && <span className="basis-full text-xs text-muted-foreground">{r.error}</span>}
                  {s === "failed" && <Button size="sm" variant="outline" disabled={isPending} onClick={() => run(() => retryFailedAction(e.data.year, r!.id), `${e.name} is back in the queue`)}>Try again</Button>}
                  {s === "check" && (<>
                    <span className="basis-full text-xs text-muted-foreground">Look for {r!.email} in Gmail’s Sent folder.</span>
                    <Button size="sm" variant="outline" disabled={isPending} onClick={() => run(() => resolveCheckAction(r!.id, true), "Marked as sent")}>It’s there</Button>
                    <Button size="sm" variant="outline" disabled={isPending} onClick={() => run(() => resolveCheckAction(r!.id, false), `${e.name} is back in the queue`)}>It’s not there</Button>
                  </>)}
                  {s === "noemail" && r?.whatsapp && (
                    <Button size="sm" variant="outline" asChild>
                      <a href={r.whatsapp} target="_blank" rel="noreferrer" onClick={() => run(() => whatsappSentAction(r.id, true))}><MessageCircle className="size-4" /> Send on WhatsApp</a>
                    </Button>
                  )}
                  {s === "whatsapp" && <Button size="sm" variant="ghost" disabled={isPending} onClick={() => run(() => whatsappSentAction(r!.id, false), "Marked as not sent")}>I didn’t send it</Button>}
                </div>
                <div className="col-start-2 row-start-1 justify-self-end md:col-start-auto md:row-start-auto">
                  {e.visits >= 2 && <Button size="sm" variant="outline" aria-label={`Preview ${e.name}’s wrap`} onClick={() => setPreview(e)}><Eye className="size-4" /> Preview</Button>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {found.length > shown && <Button variant="outline" className="w-full" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, found.length - shown)} more</Button>}
      {!approved && rows.some((r) => r.s === "noemail") && <p className="text-sm text-muted-foreground">WhatsApp buttons for people without an email appear here after you approve the wrap.</p>}

      <Dialog open={!!preview} onOpenChange={(o) => { if (!o) setPreview(null) }}>
        <DialogContent className="gap-3 sm:max-w-[420px]">
          <DialogTitle className="pr-8">{preview?.name}</DialogTitle>
          <DialogDescription>What they see when they open their link.</DialogDescription>
          <div className="h-[min(680px,72svh)] overflow-hidden rounded-3xl">{preview && <WrapPlayer data={preview.data} />}</div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
