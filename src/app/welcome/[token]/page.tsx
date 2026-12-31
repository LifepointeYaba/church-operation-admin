import type { Metadata } from "next"
import { prisma } from "@/lib/db"
import { formWindow } from "@/lib/first-timers"
import { formatDate, isoDate } from "@/lib/dates"
import { lagosTime } from "@/lib/checkin-shared"
import { WelcomeForm } from "./welcome-form"

export const metadata: Metadata = { title: "Welcome Home · LifePointe" }
export const dynamic = "force-dynamic"

export default async function WelcomePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const link = await prisma.firstTimerLink.findUnique({ where: { token }, include: { event: true } })
  const window = link ? formWindow(link) : null
  const message = !link
    ? "This link isn’t valid. Please scan the QR code shared in church today."
    : !link.active || (window && !window.open && window.reason === "closed")
      ? "This welcome form has closed. Speak to anyone at the welcome desk and we’ll get you connected."
      : window && !window.open
        ? link.event
          ? `This form opens with ${link.event.name}, ${formatDate(isoDate(link.serviceDate), "long")} at ${lagosTime(link.event.opensAt!)}.`
          : `This form opens the day before Sunday ${formatDate(isoDate(link.serviceDate), "long")}.`
        : null
  return (
    <main className="min-h-svh bg-gradient-to-b from-orange-50 via-background to-background px-4 py-6 sm:px-6 sm:py-10 lg:px-10 dark:from-orange-950/20">
      <div className={message ? "mx-auto w-full max-w-lg" : "mx-auto w-full max-w-6xl"}>
        {message
          ? (
            <div className="space-y-4 pt-16 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/lifepointe-mark.png" alt="LifePointe" className="mx-auto size-16" />
              <p className="text-lg">{message}</p>
            </div>
          )
          : <WelcomeForm token={token} day={link!.event ? `${link!.event.name} · ${formatDate(isoDate(link!.serviceDate), "long")}` : `Sunday ${formatDate(isoDate(link!.serviceDate), "long")}`} />}
      </div>
    </main>
  )
}
