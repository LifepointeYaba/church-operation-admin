"use client"

import { useEffect, useRef, useState, useTransition, type CSSProperties, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import type { MemberRecord } from "@/lib/checkin-shared"
import { PHONE_ERROR } from "@/lib/checkin-shared"
import { displayPhone, isNigerianMobile, normalizePhone } from "@/lib/phone"
import { cn } from "@/lib/utils"
import { checkInAction, joinAction, lookupAction } from "../actions"
import { Brand, RecordScreen, Screen, Tick } from "./parts"
import s from "./checkin.module.css"

type Person = { id: number; name: string }
type Step =
  | { at: "phone" }
  | { at: "confirm"; people: Person[] }
  | { at: "new"; shared: boolean }
  | { at: "record"; record: MemberRecord }
  | { at: "welcome"; name: string }

/** Texts are worked out on the server, so every phone shows the church's date whatever its own clock says. */
export type FlowEvent = {
  token: string; sunday: boolean; name: string; day: string
  recordFoot: string; welcomeText: string; nextTitle: string; nextText: string
}

const OFFLINE = "We couldn’t reach the church. Check your connection and try again."
const delay = (d: string) => ({ "--d": d }) as CSSProperties

export function CheckinFlow({ event }: { event: FlowEvent }) {
  const router = useRouter()
  const [step, setStep] = useState<Step>({ at: "phone" })
  const [phone, setPhone] = useState("")
  const [f, setF] = useState({ firstName: "", lastName: "", gender: "" as "" | "Male" | "Female", email: "", website: "" })
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const heading = useRef<HTMLHeadingElement>(null)

  // Each new screen starts at the top, and screen readers are told about it.
  useEffect(() => {
    if (step.at === "phone") return
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [step])

  const go = (next: Step) => { setError(null); setStep(next) }
  const back = () => go({ at: "phone" })

  function call<R extends { ok: true } | { ok: false; error: string; closed?: boolean }>(fn: () => Promise<R>, done: (r: Extract<R, { ok: true }>) => void) {
    setError(null)
    start(async () => {
      try {
        const r = await fn()
        if (r.ok) return done(r as Extract<R, { ok: true }>)
        const failed = r as { error: string; closed?: boolean }
        setError(failed.error)
        if (failed.closed) router.refresh() // shows the "closed" screen
      } catch {
        setError(OFFLINE)
      }
    })
  }

  const find = (e: FormEvent) => {
    e.preventDefault()
    if (!normalizePhone(phone).phoneKey) return setError(PHONE_ERROR)
    call(() => lookupAction(event.token, phone), (r) => go(r.people.length ? { at: "confirm", people: r.people } : { at: "new", shared: false }))
  }
  const checkIn = (id: number) => call(() => checkInAction(event.token, phone, id), (r) => go({ at: "record", record: r.record }))
  const join = (e: FormEvent) => {
    e.preventDefault()
    if (!f.firstName.trim() || !f.lastName.trim()) return setError("Enter your first and last name.")
    if (!normalizePhone(phone).phoneKey || (step.at === "new" && !step.shared && !isNigerianMobile(normalizePhone(phone).phoneKey))) return setError(PHONE_ERROR)
    if (!f.gender) return setError("Choose male or female.")
    const gender = f.gender
    call(() => joinAction(event.token, { ...f, gender, phone }), (r) => go({ at: "welcome", name: r.name }))
  }

  const problem = error && <p role="alert" key={error} className={s.error}>{error}</p>
  const busy = pending && <Loader2 aria-hidden className="size-5 animate-spin" />
  const shown = displayPhone(normalizePhone(phone).phoneKey) || phone

  if (step.at === "record") return <RecordScreen record={step.record} sunday={event.sunday} foot={event.recordFoot} heading={heading} />

  if (step.at === "welcome") {
    return (
      <Screen theme="gold" falling={["#ffffff", "#c2410c", "#5a2804"]}>
        <div className={cn(s.block, s.middle, s.rise)}>
          <div className={cn(s.tick, s.pop)}><Tick /></div>
          <h1 ref={heading} tabIndex={-1} className={s.display} style={{ fontSize: step.name.length > 22 ? 38 : 46, marginTop: 6 }}>Welcome home, {step.name}!</h1>
          <p className={s.text} style={{ fontSize: 19, fontWeight: 600 }}>{event.welcomeText}</p>
        </div>
        <div className={cn(s.next, s.rise)} style={delay(".3s")}><b>{event.nextTitle}</b><br />{event.nextText}</div>
      </Screen>
    )
  }

  if (step.at === "confirm") {
    const one = step.people.length === 1 ? step.people[0] : null
    return (
      <Screen theme="peach" key="confirm">
        <Brand />
        <div className={cn(s.block, s.middle, s.rise)} style={{ ...delay(".12s"), gap: 18 }}>
          <h1 ref={heading} tabIndex={-1} className={s.display} style={{ fontSize: 22 }}>{one ? "Is this you?" : "Who is checking in?"}</h1>
          {one ? (
            <div className={s.whiteCard}>
              <p className={s.display} style={{ fontSize: one.name.length > 22 ? 34 : 44, color: "#c2410c" }}>{one.name}</p>
              <p style={{ margin: 0, fontSize: 17 }}>Phone ending {shown.replace(/\D/g, "").slice(-4)}</p>
            </div>
          ) : step.people.map((p) => (
            <button key={p.id} type="button" disabled={pending} onClick={() => checkIn(p.id)} className={cn(s.button, s.person)}>{p.name}</button>
          ))}
        </div>
        <div className={cn(s.bottom, s.rise)} style={delay(".25s")}>
          {problem}
          {one && <button type="button" disabled={pending} onClick={() => checkIn(one.id)} className={s.button}>{busy}Yes, check me in</button>}
          <button type="button" disabled={pending} onClick={back} className={cn(s.button, s.outline)}>{one ? "No, change the number" : "Change the number"}</button>
          <button type="button" disabled={pending} onClick={() => go({ at: "new", shared: true })} className={cn(s.button, s.plain)}>I’m someone else using this number</button>
        </div>
      </Screen>
    )
  }

  if (step.at === "new") {
    return (
      <Screen theme="peach" key="new">
        <Brand />
        <div className={cn(s.block, s.rise)} style={{ ...delay(".1s"), marginTop: 26, gap: 6 }}>
          <h1 ref={heading} tabIndex={-1} className={s.display} style={{ fontSize: 38, color: "#c2410c" }}>Good to meet you</h1>
          <p className={s.text} style={{ fontSize: 17 }}>{step.shared ? "Tell us who you are and you’re in." : "We don’t have this number yet. Tell us who you are and you’re in."}</p>
        </div>
        <form onSubmit={join} noValidate className={cn(s.bottom, s.rise)} style={{ ...delay(".2s"), marginTop: 20, flexGrow: 1, gap: 14 }}>
          <label className={s.label}>Phone number
            <input className={s.field} type="tel" inputMode="tel" autoComplete="tel" value={phone} readOnly={step.shared} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <div className={s.two}>
            <label className={s.label}>First name<input className={s.field} autoComplete="given-name" maxLength={60} value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></label>
            <label className={s.label}>Last name<input className={s.field} autoComplete="family-name" maxLength={60} value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></label>
          </div>
          <div role="group" aria-label="Gender" className={s.label}>Gender
            <div className={s.two}>
              {(["Male", "Female"] as const).map((g) => (
                <button key={g} type="button" aria-pressed={f.gender === g} onClick={() => setF({ ...f, gender: g })} className={cn(s.field, s.choice)}>{g}</button>
              ))}
            </div>
          </div>
          <label className={s.label}>Email (you can skip this)<input className={s.field} type="email" autoComplete="email" maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className={s.trap} aria-hidden>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></label>
          <div className={s.bottom} style={{ gap: 6, paddingTop: 8 }}>
            {problem}
            <button type="submit" disabled={pending} className={s.button}>{busy}Check me in</button>
            <button type="button" disabled={pending} onClick={back} className={cn(s.button, s.plain)}>Back</button>
          </div>
        </form>
      </Screen>
    )
  }

  const button = event.sunday ? { "--btn": "#5a2804" } : { "--btn": "#f5b83d", "--btn-fg": "#2a1406" }
  return (
    <Screen theme={event.sunday ? "sunday" : "dark"} key="phone">
      <Brand />
      <div className={cn(s.block, s.top, s.rise)} style={delay(".12s")}>
        <p className={cn(s.text, s.bold, s.accent)}>{event.day}</p>
        <h1 className={s.display} style={{ fontSize: event.name.length > 26 ? 40 : 52, lineHeight: 1 }}>{event.sunday ? "Welcome to church" : event.name}</h1>
        <p className={s.text}>{event.sunday ? "Type your phone number to check in." : "Welcome! Check in with your phone number."}</p>
      </div>
      <form onSubmit={find} noValidate className={cn(s.bottom, s.rise)} style={{ ...delay(".25s"), gap: 14 }}>
        <label className={s.label}>Phone number
          <input className={s.phone} type="tel" inputMode="tel" autoComplete="tel" placeholder="0803 123 4567" value={phone} onChange={(e) => { setPhone(e.target.value); setError(null) }} />
        </label>
        {problem}
        <button type="submit" disabled={pending} className={s.button} style={button as CSSProperties}>{busy}Check in</button>
        <p className={s.center} style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>First time here? Use the same box.</p>
      </form>
    </Screen>
  )
}
