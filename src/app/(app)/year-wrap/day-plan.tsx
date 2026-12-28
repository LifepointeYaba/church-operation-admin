"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useActionMutation } from "@/hooks/use-action-mutation"
import { formatDate } from "@/lib/dates"
import { limitForDay, MAX_A_DAY } from "@/lib/wrap-shared"
import { saveDayLimitsAction } from "./actions"
import type { CampaignView, SendingView } from "./year-wrap-client"

const SHOW = 7
const emails = (n: number) => `${n} ${n === 1 ? "email" : "emails"}`

/** What's typed for each day. A day nobody typed in repeats the day before it. */
export function useDayPlan(year: number, campaign: CampaignView, sending: SendingView, total: number) {
  const saved = campaign.dayLimits
  const [draft, setDraft] = useState(() => saved.map(String))
  const save = useActionMutation((limits: number[]) => saveDayLimitsAction(year, limits), { success: "Daily plan saved" })

  const valid = (s: string | undefined) => { const n = Number(s); return s && Number.isInteger(n) && n >= 1 && n <= MAX_A_DAY ? n : undefined }
  const rows: { day: number; text: string; n: number; limit: number }[] = []
  let left = total
  let limit = limitForDay([], campaign.batchSize, 1)
  for (let day = 1; day < sending.day; day++) limit = valid(draft[day - 1]) ?? limit
  for (let day = sending.day; left > 0; day++) {
    limit = valid(draft[day - 1]) ?? limit
    const n = Math.min(left, day === sending.day ? Math.max(0, limit - sending.attemptedToday) : limit)
    rows.push({ day, text: draft[day - 1] ?? String(limit), n, limit })
    left -= n
  }
  const shown = rows.slice(0, Math.max(SHOW, draft.length - sending.day + 1))
  const changed = shown.some((r) => r.text !== String(limitForDay(saved, campaign.batchSize, r.day)))

  const edit = (day: number, text: string) => {
    // Fill in the days before it with what they show now, so only this day and the ones after it change.
    const next = Array.from({ length: Math.max(draft.length, day) }, (_, i) =>
      draft[i] ?? rows.find((r) => r.day === i + 1)?.text ?? String(limitForDay(saved, campaign.batchSize, i + 1)))
    next[day - 1] = text
    setDraft(next)
  }
  // Days past the last one needed are dropped.
  const submit = () => save.mutate(draft.slice(0, shown.at(-1)?.day ?? 0).map(Number))
  return { shown, later: rows.slice(shown.length), changed, edit, submit, undo: () => setDraft(saved.map(String)), saving: save.isPending }
}

export function DayPlan({ plan, campaign, sending, disabled }: {
  plan: ReturnType<typeof useDayPlan>; campaign: CampaignView; sending: SendingView; disabled: boolean
}) {
  const { shown, later, changed } = plan
  if (!shown.length && !sending.daily.length) return null
  const label = (day: number) => {
    const ahead = day - sending.day
    return !campaign.approved ? `Day ${day}` : ahead === 0 ? "Today" : ahead === 1 ? "Tomorrow" : `In ${ahead} days`
  }
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); plan.submit() }}>
      {shown.length > 0 && <p className="text-sm text-muted-foreground">Type how many emails to send each day. The days after it follow the same number until you change them. If you skip a day, the plan waits for you.</p>}
      <ul className="divide-y rounded-lg border text-sm">
        {sending.daily.map((d) => (
          <li key={d.day} className="flex items-center justify-between gap-3 px-3 py-2.5">
            <span className="font-medium">{formatDate(d.day)}</span><span className="text-status-good">{d.sent} sent</span>
          </li>
        ))}
        {shown.map((r) => (
          <li key={r.day} className="flex items-center gap-3 px-3 py-2">
            <label htmlFor={`day-${r.day}`} className="w-20 font-medium">{label(r.day)}</label>
            <Input id={`day-${r.day}`} type="number" inputMode="numeric" min={1} max={MAX_A_DAY} required className="w-24" value={r.text} disabled={disabled}
              onChange={(e) => plan.edit(r.day, e.target.value)} />
            <span className="ml-auto text-right text-muted-foreground tabular-nums">
              {r.day === sending.day && sending.attemptedToday > 0 ? `${r.n} more today` : emails(r.n)}
            </span>
          </li>
        ))}
        {later.length > 0 && (
          <li className="flex items-center justify-between gap-3 px-3 py-2.5 text-muted-foreground">
            <span>{later.length} more {later.length === 1 ? "day" : "days"}</span><span>{emails(later.reduce((n, d) => n + d.n, 0))}</span>
          </li>
        )}
      </ul>
      {changed && (
        <div className="flex flex-wrap items-center gap-2">
          <Button loading={plan.saving} disabled={disabled}>Save daily plan</Button>
          <Button type="button" variant="outline" disabled={disabled} onClick={plan.undo}>Undo changes</Button>
        </div>
      )}
    </form>
  )
}
