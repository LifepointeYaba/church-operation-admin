import type { CSSProperties, ReactNode } from "react"
import { recordView, type MemberRecord } from "@/lib/checkin-shared"
import { cn } from "@/lib/utils"
import s from "./checkin.module.css"

export type Theme = "dark" | "sunday" | "peach" | "gold" | "cream"

/** Big background leaves: left, top, size, colour, opacity. */
const LEAVES: Record<Theme, [number, string, number, string, number][]> = {
  dark: [[-70, "14%", 190, "#c2410c", 0.55], [250, "-50px", 200, "#f5b83d", 0.22], [270, "42%", 150, "#a2c93a", 0.2]],
  sunday: [[-70, "14%", 190, "#5a2804", 0.14], [250, "-50px", 200, "#f5b83d", 0.6], [270, "42%", 150, "#5a2804", 0.12]],
  peach: [[260, "-40px", 180, "#c2410c", 0.16], [-60, "66%", 190, "#a2c93a", 0.35]],
  gold: [[-50, "10%", 190, "#2a2a2a", 0.13], [240, "62%", 230, "#2a2a2a", 0.13]],
  cream: [[-110, "70%", 240, "#a2c93a", 0.3], [290, "-60px", 180, "#f5b83d", 0.35]],
}

export function Screen({ theme, falling, children }: { theme: Theme; falling?: string[]; children: ReactNode }) {
  return (
    <main className={cn(s.screen, s[theme])}>
      {falling && <Falling colors={falling} />}
      <div className={s.stage}>
        {LEAVES[theme].map(([left, top, size, background, opacity], i) => (
          <div key={i} aria-hidden className={s.leaf} style={{ left, top, width: size, height: size, background, opacity }} />
        ))}
        {children}
      </div>
    </main>
  )
}

function Falling({ colors }: { colors: string[] }) {
  return (
    <div aria-hidden className={s.falling}>
      {Array.from({ length: 14 }, (_, i) => {
        const size = 14 + ((i * 5) % 13)
        return <span key={i} style={{ left: `${(i * 37 + 6) % 96}%`, width: size, height: size, background: colors[i % colors.length], animationDelay: `${((i * 7) % 11) * 0.13}s`, animationDuration: `${2.8 + ((i * 5) % 7) * 0.25}s` }} />
      })}
    </div>
  )
}

export function Brand() {
  return (
    <div className={cn(s.brand, s.rise)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/lifepointe-mark.png" alt="" className={s.mark} />
      LifePointe Yaba
    </div>
  )
}

export function Tick({ size = 30 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path className={s.draw} pathLength={1} d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}

/** Closed, not open yet, or a code that isn't valid. */
export function MessageScreen({ over, title, text }: { over?: string; title: string; text: string }) {
  return (
    <Screen theme="dark">
      <Brand />
      <div className={cn(s.block, s.middle, s.rise)} style={{ "--d": ".15s" } as CSSProperties}>
        {over && <p className={cn(s.text, s.bold, s.accent)}>{over}</p>}
        <h1 className={s.display} style={{ fontSize: 48 }}>{title}</h1>
        <p className={s.text}>{text}</p>
      </div>
    </Screen>
  )
}

const LEAF = "M0 0C8 -8 8 -22 0 -31C-8 -22 -8 -8 0 0Z"
const COLORS = {
  dark: { came: "#e0632b", now: "#f5b83d", missed: "#4d2f1c", flower: "#a2c93a" },
  cream: { came: "#a2c93a", now: "#c2410c", missed: "#eeddd0", flower: "#a2c93a" },
}

function Wreath({ record, theme }: { record: MemberRecord; theme: "dark" | "cream" }) {
  const { wreath } = recordView(record)
  const c = COLORS[theme]
  const ring = wreath.kind === "ring"
  const n = ring ? wreath.ring.length : wreath.leaves
  const fill = (i: number) => {
    if (!ring) return i === n - 1 ? c.now : c.flower
    if (!wreath.ring[i]) return c.missed
    return i >= n - wreath.streak ? c.now : c.came
  }
  const label = ring
    ? `Your last ${n} Sundays: you came to ${record.came}`
    : `${n} ${n === 1 ? "leaf" : "leaves"}, one for each time you came`
  const [r, tilt, scale] = ring ? [112, 30, 1] : [92, 0, n > 8 ? 1.4 : 1.75]
  return (
    <svg className={s.wreath} role="img" aria-label={label} viewBox="-150 -150 300 300">
      {Array.from({ length: n }, (_, i) => (
        <g key={i} transform={`rotate(${((i * 360) / n).toFixed(2)}) translate(0 ${-r}) rotate(${tilt}) scale(${scale})`}>
          <path d={LEAF} fill={fill(i)} className={cn(s.lf, i === n - 1 && s.now)} style={{ "--d": `${(0.25 + (i * 1.1) / n).toFixed(2)}s` } as CSSProperties} />
        </g>
      ))}
    </svg>
  )
}

export function RecordScreen({ record, sunday, foot, heading }: { record: MemberRecord; sunday: boolean; foot: string; heading: React.Ref<HTMLHeadingElement> }) {
  const theme = sunday ? "cream" : "dark"
  const view = recordView(record)
  return (
    <Screen theme={theme} falling={["#a2c93a", "#f5b83d", "#c2410c"]}>
      <div className={cn(s.brand, s.rise)} style={{ justifyContent: "space-between" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/lifepointe-mark.png" alt="LifePointe Yaba" className={s.mark} />
        <span className={cn(s.pill, s.pop)} style={{ fontFamily: "var(--font-nunito), sans-serif" }}><Tick size={20} />Checked in, {record.time}</span>
      </div>
      <div className={cn(s.block, s.center, s.rise)} style={{ marginTop: 24, gap: 6, "--d": ".06s" } as CSSProperties}>
        <h1 ref={heading} tabIndex={-1} className={s.display} style={{ fontSize: record.name.length > 24 ? 30 : 38 }}>{record.name}</h1>
        <p style={{ margin: 0, fontSize: 17, fontWeight: 600, color: "var(--soft)" }}>{record.since ? `With us since ${record.since}` : "Good to see you again"}</p>
      </div>
      <div className={cn(s.wreathBox, s.rise)} style={{ "--d": ".06s" } as CSSProperties}>
        <Wreath record={record} theme={theme} />
        <div className={s.centre}>
          <span className={s.big} role="img" aria-label={String(view.big)} style={{ "--count": view.big } as CSSProperties} />
          <span className={s.unit}>{view.unit[0]}<br />{view.unit[1]}</span>
        </div>
      </div>
      {view.facts.length > 0 && (
        <dl className={cn(s.facts, s.rise)} style={{ "--d": "1.5s" } as CSSProperties}>
          {view.facts.map((f) => <div key={f.label} className={s.fact}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
        </dl>
      )}
      <p className={cn(s.foot, s.rise)} style={{ "--d": "1.8s" } as CSSProperties}>{foot}</p>
    </Screen>
  )
}
