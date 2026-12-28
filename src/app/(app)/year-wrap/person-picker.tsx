"use client"

import { useDeferredValue, useMemo, useState } from "react"
import { Check, ChevronsUpDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import type { Entry } from "./year-wrap-client"

const MAX = 50

/** Search anyone who gets a wrap by name, email or category. */
export function PersonPicker({ id, label, people, value, onChange }: {
  id?: string; label: string; people: Entry[]; value: Entry | undefined; onChange: (id: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const [active, setActive] = useState("")
  const query = useDeferredValue(q.trim().toLowerCase())
  const found = useMemo(() => {
    const words = query.split(/\s+/)
    return people.filter((p) => { const text = `${p.name} ${p.email ?? ""} ${p.category}`.toLowerCase(); return words.every((w) => text.includes(w)) })
  }, [people, query])
  const shown = found.slice(0, MAX)
  // Keep a row highlighted as the list narrows, so Enter always picks the top match.
  const highlighted = shown.some((p) => String(p.id) === active) ? active : String(shown[0]?.id ?? "")

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ("") }}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} aria-label={`${label}: ${value ? value.name : "nobody"}`}
          disabled={!people.length} className="w-full justify-between font-normal">
          <span className="truncate">{value ? `${value.name} (${value.category})` : "Nobody gets a wrap yet"}</span>
          <ChevronsUpDown className="size-4 opacity-60" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command shouldFilter={false} value={highlighted} onValueChange={setActive}>
          <CommandInput placeholder="Search name, email or category" value={q} onValueChange={setQ} />
          <CommandList>
            {shown.map((p) => (
              <CommandItem key={p.id} value={String(p.id)} onSelect={() => { onChange(p.id); setOpen(false); setQ("") }}>
                <Check className={cn("size-4", p.id !== value?.id && "opacity-0")} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{p.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{p.visits} Sundays · {p.category}{p.email && ` · ${p.email}`}</span>
                </span>
              </CommandItem>
            ))}
            {!found.length && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nobody matches. People who came once don’t get a wrap.</p>}
            {found.length > MAX && <p className="px-3 py-2 text-xs text-muted-foreground">Showing {MAX} of {found.length}. Type to narrow it down.</p>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
