"use client"

import { useMemo } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useActionMutation } from "@/hooks/use-action-mutation"
import { categoryFor, CATEGORY_RULES, wrapStats, type WrapCategory } from "@/lib/wrap-shared"
import { saveCategoriesAction } from "./actions"
import type { Entry } from "./year-wrap-client"

export function CategoriesTab({ year, saved, draft, setDraft, approved, entries }: {
  year: number; saved: WrapCategory[]; draft: WrapCategory[]; setDraft: (c: WrapCategory[]) => void; approved: boolean; entries: Entry[]
}) {
  const save = useActionMutation((c: WrapCategory[]) => saveCategoriesAction(year, c), { success: "Categories saved" })
  const list = approved ? saved : draft
  const changed = JSON.stringify(draft) !== JSON.stringify(saved)
  const edit = (i: number, patch: Partial<WrapCategory>) => setDraft(draft.map((c, n) => (n === i ? { ...c, ...patch } : c)))
  const counts = useMemo(() => {
    const n: Record<string, number> = {}
    for (const e of entries) { const k = categoryFor(wrapStats(e.weeks, e.cameBefore), e.cameBefore, list).key; n[k] = (n[k] ?? 0) + 1 }
    return n
  }, [entries, list])

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Categories</CardTitle>
        <CardDescription>{approved
          ? "Locked, because the wrap is approved."
          : "Checked from top to bottom, and each person gets the first one that fits. For people who joined this year, the percentage counts from their first Sunday. Members see the name and the message."}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(draft) }}>
          <ul className="divide-y">
            {list.map((c, i) => {
              const rule = CATEGORY_RULES[c.key]
              const guest = c.key === "guest"
              return (
                <li key={c.key} className="grid gap-2 py-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.9fr)_150px] lg:items-center lg:gap-4">
                  <Input aria-label="Category name" maxLength={30} required disabled={approved} value={c.name} onChange={(e) => edit(i, { name: e.target.value })} />
                  {guest ? <span className="text-sm text-muted-foreground">No wrap is sent</span>
                    : <Input aria-label={`Message for ${c.name}`} maxLength={160} disabled={approved} value={c.message} onChange={(e) => edit(i, { message: e.target.value })} />}
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {rule.before}
                    {rule.after && <><Input type="number" min={1} max={rule.max} required aria-label={`Limit for ${c.name}`} className="w-16" disabled={approved} value={c.limit || ""} onChange={(e) => edit(i, { limit: Number(e.target.value) })} />{rule.after}</>}
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="tabular-nums"><b>{counts[c.key] ?? 0}</b> {counts[c.key] === 1 ? "person" : "people"}</span>
                    {!guest && <label className="flex items-center gap-2">Send <Switch checked={c.send} disabled={approved} onCheckedChange={(send) => edit(i, { send })} aria-label={`Send a wrap to ${c.name}`} /></label>}
                  </div>
                </li>
              )
            })}
          </ul>
          {!approved && (
            <div className="flex flex-wrap items-center gap-2">
              <Button loading={save.isPending} disabled={!changed}>Save categories</Button>
              {changed && <Button type="button" variant="outline" onClick={() => setDraft(saved)}>Undo changes</Button>}
              {changed && <span className="text-sm text-muted-foreground">Not saved yet. The People tab already shows these changes.</span>}
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  )
}
