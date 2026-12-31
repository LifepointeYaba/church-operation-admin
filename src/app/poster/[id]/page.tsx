import type { CSSProperties } from "react"
import { notFound } from "next/navigation"
import { requirePermission } from "@/lib/auth"
import { baseUrl, isLocalUrl } from "@/lib/base-url"
import { dayName } from "@/lib/checkin-shared"
import { prisma } from "@/lib/db"
import { QrArt } from "@/components/qr-art"
import { PrintButton } from "./print-button"

export const metadata = { title: "QR poster" }

/** Two balanced lines: "Cross Over" / "to Takeover". */
function twoLines(name: string): [string, string] {
  const words = name.split(" ")
  let best = 1
  const longest = (i: number) => Math.max(words.slice(0, i).join(" ").length, words.slice(i).join(" ").length)
  for (let i = 1; i < words.length; i++) if (longest(i) <= longest(best)) best = i
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")]
}

export default async function PosterPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("attendance.mark")
  const id = Number((await params).id)
  const event = Number.isInteger(id) ? await prisma.checkinEvent.findUnique({ where: { id } }) : null
  if (!event) notFound()
  const sunday = event.kind === "sunday"
  const url = `${await baseUrl()}/checkin/${event.token}`
  const [a, b] = sunday ? ["Check in", "for church"] : twoLines(event.name)
  const size = Math.min(108, Math.floor(666 / (Math.max(a.length, b.length) * 0.56)))
  const leaf = (left: number, top: number, s: number, background: string, opacity: number): CSSProperties =>
    ({ position: "absolute", left, top, width: s, height: s, borderRadius: "100% 0", background, opacity })
  const leaves = sunday
    ? [leaf(-150, 300, 380, "#5a2804", 0.16), leaf(560, -90, 360, "#f5b83d", 0.75), leaf(600, 720, 340, "#5a2804", 0.16)]
    : [leaf(-150, 300, 380, "#c2410c", 0.6), leaf(560, -90, 360, "#f5b83d", 0.22), leaf(600, 720, 340, "#a2c93a", 0.28)]

  return (
    <div className="min-h-svh bg-neutral-200 print:min-h-0 print:bg-transparent">
      <style>{`@page { size: A4 portrait; margin: 0 } @media print { html, body { margin: 0; background: none } }`}</style>
      <div className="flex flex-col items-center gap-2 p-4 text-center text-neutral-900 print:hidden">
        <PrintButton />
        <p className="text-sm">Choose A4 paper, no margins, and turn on “Background graphics”.</p>
        {isLocalUrl(url) && <p role="alert" className="max-w-lg rounded-md bg-white p-3 text-sm font-semibold text-red-700">Don’t print this one. The code points to localhost, which only works on this computer. Print it from the live site.</p>}
      </div>
      <div className="overflow-x-auto print:overflow-visible">
        <div
          style={{
            position: "relative", width: 794, height: 1122, margin: "0 auto", boxSizing: "border-box", overflow: "hidden", padding: "56px 64px 48px",
            display: "flex", flexDirection: "column", background: sunday ? "#a2c93a" : "#2a1406", color: sunday ? "#2a2a2a" : "#fff",
            printColorAdjust: "exact", WebkitPrintColorAdjust: "exact",
          }}
        >
          {leaves.map((style, i) => <div key={i} aria-hidden style={style} />)}
          <div className="font-display relative flex items-center gap-3.5 text-[26px] font-bold">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/lifepointe-mark.png" alt="" style={{ width: 60, height: 60, padding: 7, background: "#fff", borderRadius: "18px 6px", objectFit: "contain" }} />
            LifePointe Yaba
          </div>
          <div style={{ position: "relative", marginTop: 44 }}>
            <h1 className="font-display font-bold" style={{ margin: 0, fontSize: size, lineHeight: 0.95, letterSpacing: -2 }}>
              {a}{b && <><br /><span style={{ color: sunday ? undefined : "#f5b83d" }}>{b}</span></>}
            </h1>
            <p style={{ margin: "18px 0 0", fontSize: 28, fontWeight: 700 }}>{sunday ? "Every Sunday, with your phone number" : dayName(event.date!, true)}</p>
          </div>
          <div style={{ position: "relative", margin: "40px auto 0", padding: 34, background: "#fff", borderRadius: "110px 28px" }}>
            <QrArt url={url} label="Check-in QR code" className="block size-[400px]" />
          </div>
          <ol style={{ position: "relative", listStyle: "none", margin: "auto 0 0", padding: 0, display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 24 }}>
            {["Scan with your camera", "Type your phone number", "You’re in!"].map((t, i) => (
              <li key={t} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 20, lineHeight: 1.25, fontWeight: 700 }}>
                <span className="font-display" style={{ flex: "none", width: 44, height: 44, display: "grid", placeItems: "center", borderRadius: "16px 5px", background: sunday ? "#5a2804" : "#f5b83d", color: sunday ? "#fff" : "#2a1406", fontSize: 22 }}>{i + 1}</span>
                {t}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  )
}
