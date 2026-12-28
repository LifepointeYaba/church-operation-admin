"use client"

import { useMemo, useRef, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { SelectField } from "@/components/select-field"
import { useActionMutation } from "@/hooks/use-action-mutation"
import { defaultTemplate, EMAIL_TAGS, renderEmail, unknownTags, WHATSAPP_TAGS, whatsappText } from "@/lib/wrap-shared"
import { saveTemplateAction } from "./actions"
import type { CampaignView, Entry } from "./year-wrap-client"

type Field = "subject" | "body" | "whatsapp"

/** One example per category to preview, then everyone else by search on the People tab. */
export function examples(getting: Entry[]) {
  const seen = new Set<string>()
  return getting.filter((e) => !seen.has(e.category) && seen.add(e.category))
}

export function EmailTab({ year, campaign, getting, from }: { year: number; campaign: CampaignView; getting: Entry[]; from: string | null }) {
  const saved = { subject: campaign.subject, body: campaign.body, whatsapp: campaign.whatsapp }
  const [t, setT] = useState(saved)
  const [who, setWho] = useState("")
  const last = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const wa = useRef<HTMLTextAreaElement>(null)
  const save = useActionMutation((v: typeof t) => saveTemplateAction(year, v), {
    success: { title: "Message saved", description: "Send yourself a test to see it in your inbox." },
  })
  const changed = (Object.keys(saved) as Field[]).some((k) => t[k] !== saved[k])
  const options = useMemo(() => examples(getting), [getting])
  const person = options.find((e) => String(e.id) === who) ?? options[0]
  const mail = useMemo(() => person && renderEmail(t, person.data, { link: "#", unsubscribe: "#", logo: "/brand/lifepointe-mark.png" }), [t, person])
  const typos = unknownTags(t.subject + t.body, EMAIL_TAGS)
  const waTypos = unknownTags(t.whatsapp, WHATSAPP_TAGS)

  const insert = (tag: string, el: HTMLInputElement | HTMLTextAreaElement | null, fallback: Field) => {
    const field = (el?.name as Field) || fallback
    const [a, b] = el ? [el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length] : [t[field].length, t[field].length]
    setT({ ...t, [field]: t[field].slice(0, a) + tag + t[field].slice(b) })
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + tag.length, a + tag.length) })
  }
  const set = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setT({ ...t, [e.target.name]: e.target.value })
  const tagButtons = (tags: string[], onPick: (tag: string) => void) => (
    <div className="flex flex-wrap gap-1.5">{tags.map((tag) => <Button key={tag} type="button" size="sm" variant="outline" disabled={campaign.approved} onClick={() => onPick(tag)}>{tag}</Button>)}</div>
  )

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Write the message</CardTitle>
          <CardDescription>{campaign.approved ? "Locked, because the wrap is approved. Everyone gets the same message." : "Pick a tag to add it where your cursor is. Each person’s own details fill in."}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(t) }}>
            <div className="space-y-1.5">
              <Label htmlFor="wrap-subject">Email subject</Label>
              <Input id="wrap-subject" name="subject" maxLength={150} required disabled={campaign.approved} value={t.subject} onChange={set} onFocus={(e) => { last.current = e.target }} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wrap-body">Email message</Label>
              <Textarea id="wrap-body" name="body" rows={18} required disabled={campaign.approved} value={t.body} onChange={set} onFocus={(e) => { last.current = e.target }} />
              {tagButtons(EMAIL_TAGS, (tag) => insert(tag, tag === "[Button]" && last.current?.name === "subject" ? null : last.current, "body"))}
              {typos.length > 0 && <p role="alert" className="text-sm text-destructive">Check this tag, it won’t fill in: {typos.join(", ")}</p>}
              {!/\[button\]/i.test(t.body) && <p className="text-sm text-muted-foreground">The button tag is missing, so the button is added at the end.</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wrap-wa">WhatsApp message, for people without an email</Label>
              <Textarea id="wrap-wa" ref={wa} name="whatsapp" rows={4} required disabled={campaign.approved} value={t.whatsapp} onChange={set} />
              {tagButtons(WHATSAPP_TAGS, (tag) => insert(tag, wa.current, "whatsapp"))}
              {waTypos.length > 0 && <p role="alert" className="text-sm text-destructive">Check this tag, it won’t fill in: {waTypos.join(", ")}</p>}
            </div>
            {!campaign.approved && (
              <div className="flex flex-wrap items-center gap-2">
                <Button loading={save.isPending} disabled={!changed}>Save message</Button>
                {changed && <Button type="button" variant="outline" onClick={() => setT(saved)}>Undo changes</Button>}
                <Button type="button" variant="ghost" onClick={() => setT(defaultTemplate(year))}>Use the original</Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Preview</CardTitle>
          <CardDescription>Exactly what goes out, for the person you pick.</CardDescription>
        </CardHeader>
        <CardContent><div className="space-y-4">
          {!person || !mail ? <p className="text-sm text-muted-foreground">Nobody gets a wrap yet, so there’s nothing to preview.</p> : (<>
            <SelectField aria-label="Preview as" className="w-full" value={String(person.id)} onValueChange={setWho} options={options.map((e) => ({ value: String(e.id), label: `${e.name} (${e.category})` }))} />
            <div className="overflow-hidden rounded-xl border">
              <div className="space-y-0.5 border-b bg-muted/50 px-4 py-3 text-sm">
                <p className="text-muted-foreground">From: LifePointe Yaba{from && ` <${from}>`}</p>
                <p>Subject: <b>{mail.subject}</b></p>
              </div>
              {/* sandbox: the preview can't run scripts or leave the page */}
              <iframe title="Email preview" sandbox="" srcDoc={mail.html} className="h-[720px] w-full bg-white" />
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">WhatsApp</p>
              <p className="rounded-xl rounded-tl-sm bg-status-good-soft px-4 py-3 text-sm break-words whitespace-pre-wrap">{whatsappText(t.whatsapp, person.data, "(their private link)")}</p>
            </div>
          </>)}
        </div></CardContent>
      </Card>
    </div>
  )
}
