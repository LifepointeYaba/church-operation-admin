"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2, Lock, Send } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SelectField } from "@/components/select-field"
import { useConfirm } from "@/components/confirm-dialog"
import { useActionMutation } from "@/hooks/use-action-mutation"
import { formatDate } from "@/lib/dates"
import { approveAction, retryFailedAction, saveBatchSizeAction, sendStepAction, sendTestAction, unapproveAction } from "./actions"
import { examples } from "./email-tab"
import { stateOf } from "./people-tab"
import type { CampaignView, Entry, MailView, SendingView } from "./year-wrap-client"

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function SendTab({ year, campaign, sending, mail, entries, getting, byEmail, myEmail, unsavedCategories }: {
  year: number; campaign: CampaignView; sending: SendingView; mail: MailView; entries: Entry[]; getting: Entry[]; byEmail: number; myEmail: string; unsavedCategories: boolean
}) {
  const confirm = useConfirm()
  const router = useRouter()
  const [to, setTo] = useState(myEmail)
  const [who, setWho] = useState("")
  const [size, setSize] = useState(String(campaign.batchSize))
  const people = examples(getting)
  const example = people.find((e) => String(e.id) === who) ?? people[0]

  const test = useActionMutation((v: { id: number; to: string }) => sendTestAction(year, v.id, v.to), {
    success: (_r, v) => ({ title: `Test sent to ${v.to}`, description: "Check the inbox, and spam too. The link in it works for 7 days." }),
  })
  const approve = useActionMutation(() => approveAction(year), { success: (r) => ({ title: "Wrap approved", description: `${plural(r.people, "person", "people")} will get one.` }) })
  const unapprove = useActionMutation(() => unapproveAction(year), { success: "You can edit the wrap again" })
  const saveSize = useActionMutation((n: number) => saveBatchSizeAction(year, n), { success: "Batch size saved" })
  const retry = useActionMutation(() => retryFailedAction(year), { success: (r) => `${plural(r.count, "person", "people")} back in the queue` })

  /* Each call sends for a few seconds, so progress shows and closing the page only pauses things. */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const stop = useRef(false)
  useEffect(() => () => { stop.current = true }, [])
  useEffect(() => {
    if (!progress) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener("beforeunload", warn)
    return () => removeEventListener("beforeunload", warn)
  }, [progress])

  const send = async () => {
    const total = sending.canSendNow
    const ok = await confirm({
      title: `Send ${plural(total, "real email")} now?`,
      description: `These go to members from ${mail.from}. Emails can’t be taken back. Keep this page open until it finishes.`,
      confirmLabel: `Send ${total}`,
    })
    if (!ok) return
    stop.current = false
    setResult(null)
    setProgress({ done: 0, total })
    let sent = 0, failed = 0, check = 0, problem: string | null = null
    try {
      while (!stop.current) {
        const r = await sendStepAction(year)
        if (!r.ok) { problem = r.error; break }
        sent += r.sent; failed += r.failed; check += r.check
        setProgress({ done: sent + failed + check, total })
        if (r.stopped) { problem = r.stopped; break }
        if (!r.left || !(r.sent + r.failed)) break
      }
    } catch {
      problem = "Lost touch with the server. Reload the page to see who was sent. Nobody gets it twice."
    }
    setProgress(null)
    setResult([`${plural(sent, "email")} sent.`, failed && `${failed} failed.`, check && `${check} to check on the People tab.`, problem].filter(Boolean).join(" "))
    router.refresh()
  }

  const states = entries.map(stateOf)
  const count = (s: string) => states.filter((x) => x === s).length
  const failed = count("failed"), check = count("check")
  const batch = campaign.batchSize
  const days: { label: string; n: number; done?: boolean }[] = sending.daily.map((d) => ({ label: formatDate(d.day), n: d.sent, done: true }))
  if (campaign.approved ? sending.ready : byEmail) {
    let left = campaign.approved ? sending.ready : byEmail
    if (campaign.approved && sending.canSendNow) { days.push({ label: "Today", n: sending.canSendNow }); left -= sending.canSendNow }
    for (let i = 1; left > 0; i++) { const n = Math.min(batch, left); days.push({ label: campaign.approved ? (i === 1 ? "Tomorrow" : `In ${i} days`) : `Day ${i}`, n }); left -= n }
  }

  // A small batch size can mean weeks of sending: list what's done and the next few days, and sum up the rest.
  const doneDays = sending.daily.length
  const listed = days.slice(0, doneDays + 5)
  const later = days.slice(doneDays + 5)

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Test it on yourself</CardTitle>
          <CardDescription>A test only goes to the address you type, starts with [TEST], and never counts as sent for that member.</CardDescription>
        </CardHeader>
        <CardContent><div className="space-y-3">
          <form className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); if (example) test.mutate({ id: example.id, to }) }}>
            <div className="grid gap-1.5"><Label htmlFor="test-to">Send the test to</Label><Input id="test-to" type="email" required value={to} onChange={(e) => setTo(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="test-who">Using the wrap of</Label>
              <SelectField id="test-who" className="w-full" value={example ? String(example.id) : ""} onValueChange={setWho} options={people.map((e) => ({ value: String(e.id), label: `${e.name} (${e.category})` }))} /></div>
            <Button loading={test.isPending} disabled={!mail.ready || !example}>Send test</Button>
          </form>
          {mail.localLinks && <p className="text-sm text-muted-foreground">The app is running on this computer, so the link in a test only opens here. Real sending is only possible from the live site.</p>}
          {campaign.tested && <p className="flex items-center gap-2 text-sm text-status-good"><CheckCircle2 className="size-4" aria-hidden /> The saved email has been tested.</p>}
        </div></CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">2. Approve</CardTitle>
          <CardDescription>Locks the numbers, categories and message, so everyone gets the same thing.</CardDescription>
        </CardHeader>
        <CardContent><div className="space-y-3">
          {campaign.approved ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="flex items-center gap-2"><Lock className="size-4" aria-hidden /> Approved for {plural(getting.length, "person", "people")}.</span>
              {!entries.some((e) => e.recipient && (e.recipient.status !== "waiting" || e.recipient.whatsappSent)) && (
                <Button size="sm" variant="outline" loading={unapprove.isPending} onClick={() => unapprove.mutate(undefined)}>Go back to editing</Button>
              )}
            </div>
          ) : (<>
            <Button loading={approve.isPending} disabled={!campaign.tested || unsavedCategories} onClick={async () => {
              if (await confirm({ title: `Approve the ${year} wrap?`, description: `${plural(getting.length, "person", "people")} will get one. No email goes out yet. You can go back to editing until the first one is sent.`, confirmLabel: "Approve" })) approve.mutate(undefined)
            }}>Approve for {plural(getting.length, "person", "people")}</Button>
            {!campaign.tested && <p className="text-sm text-muted-foreground">Send yourself a test of the saved email first. If you change the email, test it again.</p>}
            {unsavedCategories && <p className="text-sm text-muted-foreground">Save or undo your category changes first.</p>}
          </>)}
        </div></CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">3. Send in batches</CardTitle>
          <CardDescription>One batch a day{mail.from && ` from ${mail.from}`}. Anyone already sent to is always skipped.</CardDescription>
        </CardHeader>
        <CardContent><div className="space-y-4">
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); saveSize.mutate(Number(size)) }}>
            <div className="space-y-1.5"><Label htmlFor="batch">Emails a day</Label><Input id="batch" type="number" min={1} max={400} required className="w-28" value={size} disabled={!!progress} onChange={(e) => setSize(e.target.value)} /></div>
            {Number(size) !== batch && <Button variant="outline" loading={saveSize.isPending}>Save</Button>}
          </form>

          {days.length > 0 && (
            <ul className="divide-y rounded-lg border text-sm">
              {listed.map((d, i) => (
                <li key={i} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <span className="font-medium">{d.label}</span>
                  <span className={d.done ? "text-status-good" : "text-muted-foreground"}>{d.done ? `${d.n} sent` : plural(d.n, "email")}</span>
                </li>
              ))}
              {later.length > 0 && (
                <li className="flex items-center justify-between gap-3 px-3 py-2.5 text-muted-foreground">
                  <span>{plural(later.length, "more day")}</span><span>{plural(later.reduce((n, d) => n + d.n, 0), "email")}</span>
                </li>
              )}
            </ul>
          )}

          {progress ? (
            <div className="space-y-2">
              <div className="h-3 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Sending" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
                <div className="h-full bg-primary transition-all" style={{ width: `${(100 * progress.done) / progress.total}%` }} />
              </div>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span role="status">Sending: {progress.done} of {progress.total}. Keep this page open.</span>
                <Button size="sm" variant="outline" onClick={() => { stop.current = true }}>Pause</Button>
              </div>
            </div>
          ) : (
            <Button disabled={!campaign.approved || !mail.ready || mail.localLinks || !sending.canSendNow} onClick={send}><Send className="size-4" /> {sending.canSendNow ? `Send ${sending.canSendNow} now` : "Send"}</Button>
          )}
          {result && <Alert><AlertDescription role="status">{result}</AlertDescription></Alert>}
          {!progress && campaign.approved && !sending.canSendNow && (
            <p className="text-sm text-muted-foreground">{sending.ready ? "Today’s batch is done. The next one opens tomorrow." : "Everyone with an email address has been sent theirs."}</p>
          )}
          {!campaign.approved && <p className="text-sm text-muted-foreground">Opens after you approve.</p>}
          {campaign.approved && (failed > 0 || check > 0) && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {failed > 0 && <><span>{plural(failed, "email")} failed.</span><Button size="sm" variant="outline" loading={retry.isPending} disabled={!!progress} onClick={() => retry.mutate(undefined)}>Try them again</Button></>}
              {check > 0 && <span>{plural(check, "email")} to check. Filter the People tab by “Check”.</span>}
            </div>
          )}
        </div></CardContent>
      </Card>
    </div>
  )
}
