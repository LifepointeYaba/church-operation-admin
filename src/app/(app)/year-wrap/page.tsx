import { requirePermission } from "@/lib/auth"
import { prisma } from "@/lib/db"
import { baseUrl, isLocalUrl } from "@/lib/base-url"
import { emailConfigured, senderAddress } from "@/lib/email"
import { whatsappLink } from "@/lib/first-timers-shared"
import { defaultWrapYear, getCampaign, isTested, monthsOf, releaseStuck, sendingState, wrapPeople, wrapYears } from "@/lib/wrap"
import { looksLikeEmail, whatsappText, type WrapData } from "@/lib/wrap-shared"
import { EmptyState, PageHeader } from "@/components/common"
import { ParamSelect } from "@/components/param-select"
import { YearWrapClient, type PersonRow } from "./year-wrap-client"

export const metadata = { title: "Year wrap" }
// Server actions on this page send emails for up to ~40 seconds per call.
export const maxDuration = 60

export default async function YearWrapPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const user = await requirePermission("wrap.manage")
  const sp = await searchParams
  const years = await wrapYears()
  if (!years.length) return <><PageHeader title="Year wrap" /><EmptyState title="No attendance yet">Mark or upload attendance first. The wrap is built from it.</EmptyState></>
  const year = years.includes(Number(sp.year)) ? Number(sp.year) : defaultWrapYear(years)

  const campaign = await getCampaign(year)
  await releaseStuck(campaign.id)
  const [{ sundays, people }, recipients, sending, base, daily] = await Promise.all([
    wrapPeople(year),
    prisma.wrapRecipient.findMany({
      where: { campaignId: campaign.id },
      include: { member: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, status: true, emailOptOutAt: true, deletedAt: true } } },
    }),
    sendingState(campaign),
    baseUrl(),
    prisma.$queryRaw<{ day: string; sent: number }[]>`
      SELECT to_char(sent_at + interval '1 hour', 'YYYY-MM-DD') AS day, COUNT(*)::int AS sent FROM wrap_recipients
      WHERE campaign_id = ${campaign.id} AND status = 'sent' AND sent_at IS NOT NULL GROUP BY 1 ORDER BY 1`,
  ])

  const byMember = new Map(recipients.map((r) => [r.memberId, r]))
  const toRow = (p: Omit<PersonRow, "recipient" | "hasEmail">, r?: (typeof recipients)[number]): PersonRow => {
    const hasEmail = looksLikeEmail(p.email)
    const data = r?.data as WrapData | undefined
    return {
      ...p, hasEmail,
      recipient: r && data ? {
        id: r.id, status: r.status, data, email: r.email, error: r.error, sentAt: r.sentAt?.toISOString() ?? null,
        opened: !!r.openedAt, whatsappSent: !!r.whatsappAt,
        // Only people we can't email get a WhatsApp link here.
        whatsapp: r.status === "waiting" && !p.optedOut && !hasEmail
          ? whatsappLink(p.phone, whatsappText(campaign.whatsapp, data, `${base}/wrapped/${r.token}`))
          : null,
      } : null,
    }
  }
  const rows = people.map((p) => toRow(p, byMember.get(p.id)))
  // Someone whose attendance was corrected after approval still has a wrap, so keep them visible.
  const listed = new Set(people.map((p) => p.id))
  for (const r of recipients) {
    if (listed.has(r.memberId) || r.member.deletedAt) continue
    const m = r.member
    rows.push(toRow({
      id: m.id, firstName: m.firstName, name: `${m.firstName} ${m.lastName}`.trim(), email: m.email, phone: m.phone, status: m.status,
      teams: [], cameBefore: (r.data as WrapData).cameBefore, weeks: (r.data as WrapData).weeks, optedOut: !!m.emailOptOutAt, twin: null,
    }, r))
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Year wrap"
        description={`Each person’s own look back at ${year}, built from ${sundays.length} recorded Sundays.`}
        actions={years.length > 1 && <ParamSelect name="year" label="Year" value={String(year)} options={years.map((y) => ({ value: String(y), label: String(y) }))} />}
      />
      <YearWrapClient
        key={year}
        year={year}
        months={monthsOf(sundays)}
        people={rows}
        campaign={{
          subject: campaign.subject, body: campaign.body, whatsapp: campaign.whatsapp, categories: campaign.categories, teamMessages: campaign.teamMessages,
          batchSize: campaign.batchSize, dayLimits: campaign.dayLimits, approved: !!campaign.approvedAt, tested: isTested(campaign),
        }}
        sending={{ ...sending, daily }}
        mail={{ ready: emailConfigured(), from: senderAddress(), localLinks: isLocalUrl(base) }}
        myEmail={user.email}
      />
    </div>
  )
}
