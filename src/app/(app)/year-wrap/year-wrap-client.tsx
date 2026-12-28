"use client"

import { useMemo, useState } from "react"
import { Ban, Gift, Mail, MessageCircle } from "lucide-react"
import { StatCard } from "@/components/common"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { buildWrap, categoryFor, getsWrap, sameCategories, sameTeamMessages, wrapStats, type TeamMessages, type Twin, type WrapCategory, type WrapData } from "@/lib/wrap-shared"
import { CategoriesTab } from "./categories-tab"
import { EmailTab } from "./email-tab"
import { PeopleTab } from "./people-tab"
import { SendTab } from "./send-tab"
import { TeamsTab } from "./teams-tab"

export type PersonRow = {
  id: number
  firstName: string
  name: string
  email: string | null
  phone: string | null
  status: string
  teams: string[]
  cameBefore: boolean
  weeks: string
  optedOut: boolean
  twin: Twin | null
  hasEmail: boolean
  /** Set once the wrap is approved. */
  recipient: null | {
    id: number; status: string; data: WrapData; email: string | null; error: string | null; sentAt: string | null
    opened: boolean; whatsappSent: boolean; whatsapp: string | null
  }
}

/** A person with their wrap worked out from the categories on screen, or the frozen one after approval. */
export type Entry = PersonRow & { visits: number; category: string; gets: boolean; data: WrapData }

export type CampaignView = {
  subject: string; body: string; whatsapp: string; categories: WrapCategory[]; teamMessages: TeamMessages; batchSize: number; dayLimits: number[]; approved: boolean; tested: boolean
}
export type SendingView = { day: number; attemptedToday: number; ready: number; canSendNow: number; daily: { day: string; sent: number }[] }
export type MailView = { ready: boolean; from: string | null; localLinks: boolean }

export function YearWrapClient({ year, months, people, campaign, sending, mail, myEmail }: {
  year: number; months: number[]; people: PersonRow[]; campaign: CampaignView; sending: SendingView; mail: MailView; myEmail: string
}) {
  // Unsaved category edits show in the list and previews straight away.
  const [draft, setDraft] = useState(campaign.categories)
  const [teamDraft, setTeamDraft] = useState(campaign.teamMessages)
  const categories = campaign.approved ? campaign.categories : draft

  const entries = useMemo<Entry[]>(() => people.map((p) => {
    if (p.recipient) return { ...p, data: p.recipient.data, visits: p.recipient.data.visits, category: p.recipient.data.category, gets: true }
    const stats = wrapStats(p.weeks, p.cameBefore)
    return {
      ...p, visits: stats.visits, category: categoryFor(stats, p.cameBefore, categories).name,
      gets: !campaign.approved && getsWrap(p, categories), data: buildWrap(p, year, months, categories, teamDraft),
    }
  }), [people, categories, teamDraft, campaign.approved, year, months])

  const getting = entries.filter((e) => e.gets)
  const byEmail = getting.filter((e) => e.hasEmail && !e.optedOut).length
  const noEmail = getting.filter((e) => !e.hasEmail).length
  const once = entries.filter((e) => e.visits < 2).length

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Get a wrap" value={getting.length} icon={Gift} tone="violet" hint="Came 2 or more times" />
        <StatCard label="By email" value={byEmail} icon={Mail} />
        <StatCard label="No email" value={noEmail} icon={MessageCircle} hint="Send these on WhatsApp" />
        <StatCard label="Came once" value={once} icon={Ban} hint="No wrap is sent" />
      </div>
      {!mail.ready && (
        <Alert><AlertDescription>
          <span>Email isn’t set up yet, so nothing can be sent. Add <code>GMAIL_USER</code> and <code>GMAIL_APP_PASSWORD</code> to the app’s settings. You can still edit and preview everything.</span>
        </AlertDescription></Alert>
      )}
      <Tabs defaultValue="people">
        <div className="overflow-x-auto"><TabsList>
          <TabsTrigger value="people">People</TabsTrigger>
          <TabsTrigger value="categories">Categories</TabsTrigger>
          <TabsTrigger value="teams">Teams</TabsTrigger>
          <TabsTrigger value="email">Message</TabsTrigger>
          <TabsTrigger value="send">Test and send</TabsTrigger>
        </TabsList></div>
        <TabsContent value="people"><PeopleTab entries={entries} categories={categories} approved={campaign.approved} /></TabsContent>
        <TabsContent value="categories" forceMount className="data-[state=inactive]:hidden">
          <CategoriesTab year={year} saved={campaign.categories} draft={draft} setDraft={setDraft} approved={campaign.approved} entries={entries} sundays={months.length} />
        </TabsContent>
        <TabsContent value="teams" forceMount className="data-[state=inactive]:hidden">
          <TeamsTab year={year} saved={campaign.teamMessages} draft={teamDraft} setDraft={setTeamDraft} approved={campaign.approved} entries={entries} />
        </TabsContent>
        <TabsContent value="email" forceMount className="data-[state=inactive]:hidden">
          <EmailTab year={year} campaign={campaign} getting={getting} from={mail.from} />
        </TabsContent>
        <TabsContent value="send">
          <SendTab year={year} campaign={campaign} sending={sending} mail={mail} entries={entries} getting={getting} byEmail={byEmail} myEmail={myEmail}
            unsaved={campaign.approved ? null : !sameCategories(draft, campaign.categories) ? "categories" : !sameTeamMessages(teamDraft, campaign.teamMessages) ? "team messages" : null} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
