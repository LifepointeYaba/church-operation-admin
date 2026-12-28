"use client"

import { useMemo } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useActionMutation } from "@/hooks/use-action-mutation"
import { defaultTeamMessage, sameTeamMessages, TEAM_MESSAGE_MAX, type TeamMessages } from "@/lib/wrap-shared"
import { saveTeamMessagesAction } from "./actions"
import type { Entry } from "./year-wrap-client"

export function TeamsTab({ year, saved, draft, setDraft, approved, entries }: {
  year: number; saved: TeamMessages; draft: TeamMessages; setDraft: (t: TeamMessages) => void; approved: boolean; entries: Entry[]
}) {
  const save = useActionMutation((t: TeamMessages) => saveTeamMessagesAction(year, t), { success: "Team messages saved" })
  const list = approved ? saved : draft
  const changed = !sameTeamMessages(draft, saved)
  const teams = useMemo(() => {
    const n = new Map<string, number>()
    for (const e of entries) for (const t of e.teams) n.set(t, (n.get(t) ?? 0) + (e.gets ? 1 : 0))
    return [...n].sort(([a], [b]) => a.localeCompare(b))
  }, [entries])

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Teams</CardTitle>
        <CardDescription>{approved
          ? "Locked, because the wrap is approved."
          : "What each team’s members read under their team name. Leave one empty to use the standard words shown in grey."}</CardDescription>
      </CardHeader>
      <CardContent>
        {!teams.length ? <p className="text-sm text-muted-foreground">Nobody who came this year is in a team yet.</p> : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(draft) }}>
            <ul className="divide-y">
              {teams.map(([team, count]) => (
                <li key={team} className="grid gap-2 py-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)_110px] lg:items-center lg:gap-4">
                  <span className="font-medium">{team}</span>
                  <Input aria-label={`Message for ${team}`} maxLength={TEAM_MESSAGE_MAX} disabled={approved} placeholder={defaultTeamMessage(team)}
                    value={list[team] ?? ""} onChange={(e) => {
                      const next = { ...draft, [team]: e.target.value }
                      if (!e.target.value) delete next[team]
                      setDraft(next)
                    }} />
                  <span className="text-sm tabular-nums"><b>{count}</b> {count === 1 ? "person" : "people"}</span>
                </li>
              ))}
            </ul>
            {!approved && (
              <div className="flex flex-wrap items-center gap-2">
                <Button loading={save.isPending} disabled={!changed}>Save team messages</Button>
                {changed && <Button type="button" variant="outline" onClick={() => setDraft(saved)}>Undo changes</Button>}
                {changed && <span className="text-sm text-muted-foreground">Not saved yet.</span>}
              </div>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  )
}
