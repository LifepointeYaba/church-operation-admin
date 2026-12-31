import Link from "next/link"
import QRCode from "qrcode"
import { ExternalLink, Printer, QrCode } from "lucide-react"
import { requirePermission } from "@/lib/auth"
import { baseUrl, isLocalUrl } from "@/lib/base-url"
import { prisma } from "@/lib/db"
import { sundayEvent, sundayToShow } from "@/lib/checkin"
import { dayMonth, dayName, eventWindow, lagosTime, toLagosInput } from "@/lib/checkin-shared"
import { fullName } from "@/lib/keys"
import { isoDate, todayLagos } from "@/lib/dates"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { EmptyState, PageHeader } from "@/components/common"
import { NavLink } from "@/components/navigation"
import { QrArt } from "@/components/qr-art"
import { cn } from "@/lib/utils"
import { CopyLinkButton, DownloadQrButton } from "../first-timers/first-timers-client"
import { AddFirstTimerLinkButton, DeleteEventButton, EventActiveToggle, EventDialog, LiveRefresh, RemoveCheckinButton } from "./events-client"

export const metadata = { title: "Event check-in" }

const when = (d: Date) => `${dayMonth(todayLagos(d))}, ${lagosTime(d)}`

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  await requirePermission("attendance.mark")
  const { e } = await searchParams
  const sundayLink = await sundayEvent()
  const specials = await prisma.checkinEvent.findMany({ where: { kind: "special" }, orderBy: [{ date: "desc" }, { id: "desc" }], take: 30, include: { firstTimerLink: { select: { id: true } }, _count: { select: { checkins: true } } } })
  const now = new Date()
  // Default: the event that is open, then the next one coming, then the Sunday link.
  const upcoming = specials.filter((x) => x.closesAt && x.closesAt > now).at(-1)
  const picked = e === "sunday" ? null : specials.find((x) => String(x.id) === e) ?? (e ? null : upcoming ?? null)
  const event = picked ?? sundayLink
  const sunday = event.kind === "sunday"
  const date = sunday ? await sundayToShow(event.id) : event.date
  const rows = date
    ? await prisma.checkin.findMany({ where: { eventId: event.id, date }, orderBy: { createdAt: "desc" }, include: { member: { select: { firstName: true, lastName: true, deletedAt: true } } } })
    : []
  const fresh = rows.filter((r) => r.isNew).length

  const url = `${await baseUrl()}/checkin/${event.token}`
  const png = await QRCode.toDataURL(url, { width: 1200, margin: 2, errorCorrectionLevel: "M", color: { dark: "#5a2804", light: "#ffffff" } })
  const w = eventWindow(event, now)
  const today = isoDate(todayLagos())

  return (
    <div className="stagger space-y-4">
      {w.open && <LiveRefresh />}
      <PageHeader
        title="Event check-in"
        description="People scan the code and type their phone number. New people are added as First Timers."
        actions={<EventDialog initial={{ name: "", date: today, opens: `${today}T18:00`, closes: `${today}T23:59` }} />}
      />

      <div className="grid gap-3 sm:grid-cols-3">
        {[["Checked in", rows.length], ["Members", rows.length - fresh], ["New people", fresh]].map(([label, n]) => (
          <Card key={label} className="gap-0 py-4"><CardContent><p className="text-sm font-medium">{label}</p><p className="font-display text-3xl font-bold tabular-nums">{n}</p></CardContent></Card>
        ))}
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <CardTitle className="min-w-0 text-lg break-words">{event.name}</CardTitle>
              {w.open
                ? <Badge className="bg-emerald-700 text-white">Open</Badge>
                : <Badge variant="outline">{w.reason === "not_yet" ? "Not open yet" : w.reason === "not_sunday" ? "Opens on Sunday" : "Closed"}</Badge>}
            </div>
            <CardDescription>
              {sunday
                ? "One code for every Sunday: print it once. It works only on Sundays and also marks people present in the register."
                : `${dayName(event.date!, true)}. Opens ${when(event.opensAt!)}, closes ${when(event.closesAt!)}. Doesn’t change Sunday streaks or absent lists.`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
            <div className="mx-auto w-full max-w-[220px] rounded-[48px_12px] border bg-white p-5">
              <QrArt url={url} label={`Check-in QR code for ${event.name}`} className="block w-full" />
            </div>
            <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
              <code className="min-w-0 flex-1 truncate text-xs sm:text-sm">{url}</code>
              <div className="shrink-0"><CopyLinkButton url={url} /></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" asChild><a href={`/poster/${event.id}`} target="_blank"><Printer className="size-4" /> Print poster</a></Button>
              <DownloadQrButton href={png} fileName={`checkin-qr-${event.token === "sunday" ? "sunday" : isoDate(event.date!)}.png`} label="Download QR code" variant="outline" />
              <Button size="sm" variant="outline" asChild><a href={`/checkin/${event.token}`} target="_blank"><ExternalLink className="size-4" /> Open page</a></Button>
              {!sunday && (
                <EventDialog key={event.id} id={event.id} initial={{ name: event.name, date: isoDate(event.date!), opens: toLagosInput(event.opensAt!), closes: toLagosInput(event.closesAt!) }} />
              )}
              <EventActiveToggle id={event.id} active={event.active} />
              {picked && (picked.firstTimerLink
                ? <Button size="sm" variant="outline" asChild><Link href={`/first-timers?event=${picked.id}`}><QrCode className="size-4" /> First timer link</Link></Button>
                : event.date!.getUTCDay() !== 0 && <AddFirstTimerLinkButton eventId={picked.id} />)}
              {picked && <DeleteEventButton id={picked.id} name={picked.name} checkins={picked._count.checkins} />}
            </div>
            {isLocalUrl(url) && (
              <Alert><AlertDescription><p>This link points to <strong>localhost</strong>, so it only works on this computer. Print the poster from the live site.</p></AlertDescription></Alert>
            )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Check-ins</CardTitle>
            {date && <CardDescription>{dayName(date, true)}{w.open && ". Updates by itself."}</CardDescription>}
          </CardHeader>
          <CardContent>
            {rows.length === 0 ? <EmptyState title="No one has checked in yet" /> : (
              <ul className="max-h-[560px] divide-y overflow-y-auto">
                {rows.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 py-1.5 text-sm">
                    <Link href={`/members/${r.memberId}`} className="min-w-0 flex-1 truncate font-medium hover:underline">{fullName(r.member)}</Link>
                    <Badge variant="outline" className={r.isNew ? "border-st-first/40 bg-st-first-soft text-st-first" : "border-st-member/35 bg-st-member-soft text-st-member"}>{r.isNew ? "New" : "Member"}</Badge>
                    <span className="w-16 text-right text-muted-foreground tabular-nums">{lagosTime(r.createdAt)}</span>
                    <RemoveCheckinButton id={r.id} name={fullName(r.member)} isNew={r.isNew} sunday={sunday} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">All check-in codes</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm">
            <li><NavLink href="?e=sunday" className={cn("flex justify-between gap-3 py-2 hover:underline", sunday && "font-semibold")}><span>Sunday service</span><span className="text-muted-foreground">Every Sunday</span></NavLink></li>
            {specials.map((x) => (
              <li key={x.id}>
                <NavLink href={`?e=${x.id}`} className={cn("flex justify-between gap-3 py-2 hover:underline", x.id === event.id && "font-semibold")}>
                  <span className="min-w-0 truncate">{x.name}</span>
                  <span className="shrink-0 text-muted-foreground">{dayMonth(x.date!)} · {x._count.checkins} checked in</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
