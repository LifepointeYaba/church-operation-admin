"use client"

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { Download, Pause, Play, RotateCcw } from "lucide-react"
import { MONTHS, type WrapData } from "@/lib/wrap-shared"
import { cn } from "@/lib/utils"
import { saveWrapCard } from "./save-card"
import css from "./wrap-player.module.css"

const MOTION = "(prefers-reduced-motion: reduce)"
const useReducedMotion = () => useSyncExternalStore(
  (cb) => { const m = matchMedia(MOTION); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb) },
  () => matchMedia(MOTION).matches,
  () => false,
)

const delay = (d: number) => ({ "--d": d }) as React.CSSProperties

/** Counts up from 0; screen readers get the final number straight away. */
function Count({ to }: { to: number }) {
  const reduced = useReducedMotion()
  const [n, setN] = useState(0)
  useEffect(() => {
    if (reduced) return
    let id = 0
    const start = performance.now() + 250
    const tick = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - start) / 1200))
      setN(Math.round(to * (1 - (1 - k) ** 3)))
      if (k < 1) id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [to, reduced])
  return <div className={css.num}><span aria-hidden>{reduced ? to : n}</span><span className="sr-only">{to}</span></div>
}

// eslint-disable-next-line @next/next/no-img-element
const Logo = ({ className }: { className?: string }) => <img src="/brand/lifepointe-mark.png" alt="LifePointe" className={className} />

type Slide = { key: string; tone: "orange" | "sun" | "bark" | "leaf"; body: React.ReactNode; confetti?: boolean }

function slidesFor(w: WrapData): Slide[] {
  const slides: (Slide | false)[] = [
    { key: "hello", tone: "orange", body: <>
      <Logo className={css.logo} />
      <div className={cn(css.big, css.huge)}>{w.first ? `${w.first}, what a year.` : "What a year."}</div>
      <p>Here is your {w.year} at LifePointe Yaba.</p>
    </> },
    { key: "sundays", tone: "sun", body: <>
      <p>You worshipped with us on</p>
      <Count to={w.visits} />
      <div className={css.big}>Sundays</div>
      {w.often && w.cameBefore && <p>out of {w.weeks.length} this year</p>}
    </> },
    w.often && { key: "calendar", tone: "bark", body: <>
      <div className={css.big}>Every dot is a Sunday. The gold ones had you in them.</div>
      <div className={css.year} role="img" aria-label={`${w.visits} Sundays across the year`}>
        {MONTHS.map((m, j) => (
          <div key={m}>
            {w.months.map((x, i) => x === j && <span key={i} style={delay(i)} className={cn(css.dot, w.weeks[i] === "1" && css.dotOn)} />)}
            {m[0]}
          </div>
        ))}
      </div>
    </> },
    w.best >= 3 && { key: "streak", tone: "leaf", body: <>
      <p>Your longest streak</p>
      <Count to={w.best} />
      <div className={css.big}>Sundays in a row</div>
      <div className={css.run} aria-hidden>{Array.from({ length: w.best }, (_, i) => <span key={i} style={delay(i)} />)}</div>
    </> },
    !!w.twin && { key: "twin", tone: "orange", body: <>
      <p>Your church twin is</p>
      <div className={cn(css.big, (w.twin.name ?? w.twin.first).length < 14 && css.huge)}>
        <span className="sr-only">{(w.twin.name ?? w.twin.first)}</span>
        {/* Letters stay grouped by word, so a long name breaks at its spaces. */}
        <span aria-hidden>{(w.twin.name ?? w.twin.first).split(/\s+/).map((word, n, all) => (
          <span key={n}><span className={css.word}>{[...word].map((c, i) => <span key={i} className={css.letter} style={delay(i + n * 4)}>{c}</span>)}</span>{n < all.length - 1 && " "}</span>
        ))}</span>
      </div>
      {/* The gold ones come first, not in date order, so this never shows which Sundays the twin missed. */}
      <div className={css.match} aria-hidden>{Array.from({ length: w.weeks.length }, (_, i) => <span key={i} style={delay(i)} className={cn(i < w.twin!.same && css.matchOn)} />)}</div>
      <p>{w.twin.same === w.weeks.length
        ? `You matched on all ${w.weeks.length} Sundays. You came on exactly the same days.`
        : `You matched on ${w.twin.same} of ${w.weeks.length} Sundays: you both came, or you both missed.`}</p>
    </> },
    { key: "serving", tone: "sun", body: w.serving
      ? <><p>And you served with</p><div className={cn(css.big, w.serving.length < 28 && css.huge)}>{w.serving}</div><p>{w.servingMessage ?? "Sunday happens because of people like you."}</p></>
      : w.often
        ? <><p>In {w.year + 1}</p><div className={cn(css.big, css.huge)}>Come serve with us</div><p>Worship, media, ushering and more. There is a place for you on the team.</p></>
        : <><p>One thing to know</p><div className={cn(css.big, css.huge)}>You belong here</div><p>Come as you are. There is always a seat for you.</p></> },
    { key: "category", tone: "bark", confetti: true, body: <>
      <p>This year, your title is</p>
      <div className={css.badge}><div className={css.big}>{w.category}</div>{w.message && <p>{w.message}</p>}</div>
    </> },
    { key: "summary", tone: "leaf", confetti: true, body: <>
      <div className={css.badge}>
        <Logo />
        <div className={css.big}>{w.first ? `${w.first}’s ${w.year}` : `My ${w.year}`}</div>
        <dl className={css.facts}>
          <div><dt>Sundays</dt><dd>{w.visits}</dd></div>
          {w.best >= 3 && <div><dt>Streak</dt><dd>{w.best}</dd></div>}
          {w.twin && <div><dt>Twin match</dt><dd>{w.twin.same} of {w.weeks.length}</dd></div>}
          <div><dt>My title</dt><dd>{w.category}</dd></div>
        </dl>
      </div>
      <p>Thank you for being family. See you on Sunday!</p>
    </> },
  ]
  return slides.filter((s): s is Slide => !!s)
}

const LEAVES = [[-40, 60, 150], [230, 420, 170], [250, -30, 90]]
const CONFETTI = Array.from({ length: 26 }, (_, i) => ({
  left: `${(i * 37) % 100}%`, background: ["#f5b83d", "#a2c93a", "#e85228", "#ffffff"][i % 4], animationDelay: `${(0.6 + ((i * 7) % 26) * 0.07).toFixed(2)}s`,
}))
const TONE = { orange: "#c2410c", sun: "#f5b83d", bark: "#5a2804", leaf: "#a2c93a" }

/** Story-style player. Fills its parent, so the parent decides the size. */
export function WrapPlayer({ data, keyboard = false }: { data: WrapData; keyboard?: boolean }) {
  const slides = useMemo(() => slidesFor(data), [data])
  const reduced = useReducedMotion()
  // `run` changes on every move so the card is rebuilt and its entrance plays again.
  const [pos, setPos] = useState({ i: 0, prev: 0, dir: 1, run: 0 })
  const [paused, setPaused] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const i = Math.min(pos.i, slides.length - 1)
  const slide = slides[i]
  const last = i === slides.length - 1
  const playing = !paused && !reduced && !last

  const go = useCallback((d: number) => setPos((p) => {
    const to = p.i + d
    return to < 0 || to >= slides.length ? p : { i: to, prev: p.i, dir: d, run: p.run + 1 }
  }), [slides.length])
  const tap = (e: React.MouseEvent<HTMLButtonElement>, d: number) => {
    // A mouse click or touch shouldn't leave the focus mark behind; keyboard clicks have detail 0.
    if (e.detail) e.currentTarget.blur()
    go(d)
  }
  const restart = () => { setPaused(false); setPos((p) => ({ i: 0, prev: p.i, dir: -1, run: p.run + 1 })) }

  useEffect(() => {
    if (!keyboard) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1)
      if (e.key === "ArrowLeft") go(-1)
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [keyboard, go])

  return (
    <section className={css.stage} aria-label={`${data.first}’s ${data.year} wrap`} style={{ background: TONE[slides[Math.min(pos.prev, slides.length - 1)].tone] }}>
      <div className={css.bars} aria-hidden>
        {slides.map((s, n) => (
          <span key={s.key}>
            {n < i && <i className={css.done} />}
            {n === i && <i key={pos.run} className={cn(css.now, !reduced && !last && css.timed, paused && css.held)} onAnimationEnd={() => go(1)} />}
          </span>
        ))}
      </div>
      <div key={pos.run} className={cn(css.card, css[slide.tone], css.enter, pos.dir < 0 && css.enterBack)} aria-live={playing ? "off" : "polite"}>
        {slide.body}
        <div className={css.leaves} aria-hidden>
          {LEAVES.map(([left, top, size], n) => <i key={n} style={{ left, top, width: size, height: size, animationDelay: `-${n * 2}s` }} />)}
          {slide.confetti && CONFETTI.map((style, n) => <i key={`c${n}`} className={css.drop} style={style} />)}
        </div>
      </div>
      <button type="button" className={cn(css.tap, css.back)} aria-label="Previous card" onClick={(e) => tap(e, -1)} />
      <button type="button" className={cn(css.tap, css.next)} aria-label="Next card" onClick={(e) => tap(e, 1)} />
      <div className={css.controls}>
        {last ? (<>
          <button type="button" className={css.quiet} onClick={restart}><RotateCcw className="size-4" /> Replay</button>
          <button type="button" disabled={saving} onClick={async () => {
            setSaving(true)
            setSaveError(false)
            try { await saveWrapCard(data) } catch { setSaveError(true) } finally { setSaving(false) }
          }}><Download className="size-4" /> {saving ? "Saving…" : saveError ? "Couldn’t save. Try again" : "Save my card"}</button>
        </>) : !reduced && (
          <button type="button" className={css.quiet} aria-label={paused ? "Play" : "Pause"} onClick={() => setPaused(!paused)}>
            {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
          </button>
        )}
      </div>
    </section>
  )
}
