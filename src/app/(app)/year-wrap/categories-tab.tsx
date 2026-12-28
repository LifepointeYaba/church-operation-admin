"use client"

import { useMemo } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useActionMutation } from "@/hooks/use-action-mutation"
import {
  categoryFor, CATEGORY_RULES, DEFAULT_CATEGORIES, orderCategories, sameCategories, sundaysFor, wrapStats, type WrapCategory,
} from "@/lib/wrap-shared"
import { saveCategoriesAction } from "./actions"
import type { Entry } from "./year-wrap-client"

/** A blank percentage category at the next free step of 10 (or any free number). */
function blankPercent(list: WrapCategory[]): WrapCategory {
  const used = new Set(list.filter((c) => c.type === "percent").map((c) => c.limit))
  const limit = [90, 80, 70, 60, 50, 40, 30, 20, 10, ...Array.from({ length: 100 }, (_, i) => 100 - i)].find((n) => !used.has(n)) ?? 1
  return { key: `c${Date.now().toString(36)}${list.length}`, type: "percent", name: "", message: "", limit, send: true }
}

export function CategoriesTab({ year, saved, draft, setDraft, approved, entries, sundays }: {
  year: number; saved: WrapCategory[]; draft: WrapCategory[]; setDraft: (c: WrapCategory[]) => void; approved: boolean; entries: Entry[]; sundays: number
}) {
  const save = useActionMutation((c: WrapCategory[]) => saveCategoriesAction(year, c), { success: "Categories saved" })
  const list = approved ? saved : draft
  const changed = !sameCategories(draft, saved)
  const edit = (key: string, patch: Partial<WrapCategory>) => setDraft(draft.map((c) => (c.key === key ? { ...c, ...patch } : c)))
  const add = (c: WrapCategory) => {
    // After the last category checked before it, so rows never jump while someone is typing.
    const at = draft.findIndex((x) => x.type !== "percent" && (c.type !== "comeback" || x.type !== "new"))
    setDraft([...draft.slice(0, at), c, ...draft.slice(at)])
    requestAnimationFrame(() => document.getElementById(`cat-${c.key}`)?.focus())
  }
  const missing = DEFAULT_CATEGORIES.filter((d) => (d.type === "new" || d.type === "comeback") && !draft.some((c) => c.type === d.type))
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
          : `Each person gets the first one that fits: the highest percentage first, then the others. Percentages are of all ${sundays} Sundays, whenever someone started coming. Members see the name and the message, never the percentage.`}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const sorted = orderCategories(draft); setDraft(sorted); save.mutate(sorted) }}>
          <ul className="divide-y">
            {list.map((c) => {
              const rule = CATEGORY_RULES[c.type]
              const guest = c.type === "guest"
              const label = c.name || "new category"
              return (
                <li key={c.key} className="grid gap-2 py-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.7fr)_170px_36px] lg:items-center lg:gap-4">
                  <Input id={`cat-${c.key}`} aria-label="Category name" placeholder="Category name" maxLength={30} required disabled={approved} value={c.name} onChange={(e) => edit(c.key, { name: e.target.value })} />
                  {guest ? <span className="text-sm text-muted-foreground">No wrap is sent</span>
                    : <Input aria-label={`Message for ${label}`} placeholder="Message they read" maxLength={160} disabled={approved} value={c.message} onChange={(e) => edit(c.key, { message: e.target.value })} />}
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {rule.before}
                    {rule.after && <><Input type="number" min={1} max={rule.max} required aria-label={`Limit for ${label}`} className="w-18" disabled={approved} value={c.limit || ""} onChange={(e) => edit(c.key, { limit: Number(e.target.value) })} />{rule.after}</>}
                    {c.type === "percent" && c.limit >= 1 && c.limit <= 100 && <span className="text-muted-foreground">({sundaysFor(c.limit, sundays)} or more)</span>}
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="whitespace-nowrap tabular-nums"><b>{counts[c.key] ?? 0}</b> {counts[c.key] === 1 ? "person" : "people"}</span>
                    {!guest && <label className="flex items-center gap-2">Send <Switch checked={c.send} disabled={approved} onCheckedChange={(send) => edit(c.key, { send })} aria-label={`Send a wrap to ${label}`} /></label>}
                  </div>
                  {!approved && !guest && c.type !== "rest" && (
                    <Button type="button" size="icon" variant="ghost" className="justify-self-end" aria-label={`Delete ${label}`} title="Delete"
                      onClick={() => setDraft(draft.filter((x) => x.key !== c.key))}><Trash2 className="size-4" /></Button>
                  )}
                </li>
              )
            })}
          </ul>
          {!approved && (<>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => add(blankPercent(draft))}><Plus className="size-4" /> Add category</Button>
              {missing.map((d) => <Button key={d.key} type="button" variant="outline" onClick={() => add(d)}><Plus className="size-4" /> Add {d.name} back</Button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button loading={save.isPending} disabled={!changed}>Save categories</Button>
              {changed && <Button type="button" variant="outline" onClick={() => setDraft(saved)}>Undo changes</Button>}
              {changed && <span className="text-sm text-muted-foreground">Not saved yet. The People tab already shows these changes.</span>}
            </div>
          </>)}
        </form>
      </CardContent>
    </Card>
  )
}
