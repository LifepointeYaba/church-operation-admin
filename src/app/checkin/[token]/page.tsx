import type { Metadata, Viewport } from "next"
import { findEvent } from "@/lib/checkin"
import { dayMonth, dayName, eventWindow, lagosTime, sundayAfter } from "@/lib/checkin-shared"
import { todayLagos } from "@/lib/dates"
import { CheckinFlow } from "./checkin-flow"
import { MessageScreen } from "./parts"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: { absolute: "Check in · LifePointe Yaba" } }
export const viewport: Viewport = { themeColor: "#2a1406" }

export default async function CheckinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const event = await findEvent(token)
  if (!event) return <MessageScreen title="This code isn’t valid" text="Please scan the QR code shared in church today." />
  const sunday = event.kind === "sunday"
  const w = eventWindow(event)
  if (!w.open) {
    if (w.reason === "not_sunday") {
      return <MessageScreen over="Sunday check-in" title="Check-in opens on Sunday" text={`This code works every Sunday until the end of the day. See you on ${dayMonth(sundayAfter(todayLagos()))}!`} />
    }
    if (w.reason === "not_yet") {
      return <MessageScreen over={event.name} title="Check-in isn’t open yet" text={`It opens on ${dayName(todayLagos(event.opensAt!))} at ${lagosTime(event.opensAt!)}. Come back to this page then.`} />
    }
    return <MessageScreen over={sunday ? "Sunday check-in" : event.name} title="Check-in has closed" text="Were you there but missed it? Speak to anyone on the team and they’ll add you." />
  }

  const next = sundayAfter(w.date)
  const newYear = next.getUTCFullYear() > w.date.getUTCFullYear()
  return (
    <CheckinFlow
      event={{
        token, sunday, name: event.name, day: dayName(w.date),
        recordFoot: sunday ? "You just added a leaf. Enjoy the service!" : newYear ? `See you in ${next.getUTCFullYear()}!` : `See you on Sunday, ${dayMonth(next)}!`,
        welcomeText: sunday
          ? "You’re checked in. This is your first leaf, and day one of your story with us."
          : `You’re checked in for ${event.name}. This is day one of your story with us.`,
        nextTitle: sunday ? `Come back next Sunday, ${dayMonth(next)}.` : newYear ? `Our first Sunday of ${next.getUTCFullYear()} is ${dayMonth(next)}.` : `Our next Sunday is ${dayMonth(next)}.`,
        nextText: sunday ? "That makes it two in a row." : "Come and start your streak.",
      }}
    />
  )
}
