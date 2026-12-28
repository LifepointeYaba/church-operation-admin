import nodemailer from "nodemailer"

const FROM_NAME = "LifePointe Yaba"

export const senderAddress = () => process.env.GMAIL_USER?.trim() || null
export const emailConfigured = () => !!(senderAddress() && (process.env.GMAIL_APP_PASSWORD || process.env.SMTP_URL))

const LIMITS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 }
// One connection for the whole run, and never resend by itself if the connection drops mid-email.
const POOL = { pool: true as const, maxConnections: 1, maxMessages: Infinity, maxRequeues: 0 }

function transport() {
  if (process.env.SMTP_URL) {
    const u = new URL(process.env.SMTP_URL)
    const secure = u.protocol === "smtps:"
    return nodemailer.createTransport({
      ...POOL, ...LIMITS, host: u.hostname, port: Number(u.port) || (secure ? 465 : 587), secure,
      auth: u.username ? { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) } : undefined,
    })
  }
  return nodemailer.createTransport({
    ...POOL, ...LIMITS, host: "smtp.gmail.com", port: 465, secure: true,
    // Google shows app passwords in groups of four; the spaces aren't part of it.
    auth: { user: senderAddress()!, pass: process.env.GMAIL_APP_PASSWORD!.replace(/\s/g, "") },
  })
}

export type Mail = { to: string; subject: string; html: string; text?: string; unsubscribeUrl?: string }

/** Open the mailbox for one or more emails. Always `close()` it. */
export function openMailer() {
  const t = transport()
  return {
    /** Throws if we can't connect or sign in, before anything is sent. */
    verify: () => t.verify(),
    send: (m: Mail) => t.sendMail({
      from: { name: FROM_NAME, address: senderAddress()! },
      to: m.to, subject: m.subject, html: m.html, text: m.text,
      headers: m.unsubscribeUrl
        ? { "List-Unsubscribe": `<${m.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
        : undefined,
    }),
    close: () => t.close(),
  }
}

export async function sendEmail(to: string, subject: string, html: string) {
  if (!emailConfigured()) return false
  const mailer = openMailer()
  try {
    await mailer.send({ to, subject, html })
  } finally {
    mailer.close()
  }
  return true
}

/**
 * What a failed send means for the person it was going to:
 * - `stop`: it was definitely not sent and the mailbox can't send right now (sign-in, daily limit, busy). Try them again later.
 * - `failed`: the mail server refused this email for good (e.g. the address doesn't exist).
 * - `check`: the connection broke part-way, so it may or may not have gone out. Never resend these automatically.
 */
export function classifySendError(e: unknown): { kind: "stop" | "failed" | "check"; message: string } {
  const err = (e ?? {}) as { code?: string; responseCode?: number; response?: string; message?: string }
  const reply = `${err.response ?? ""} ${err.message ?? ""}`
  if (err.code === "EAUTH") return { kind: "stop", message: "Gmail didn’t accept the sign-in. Check GMAIL_USER and GMAIL_APP_PASSWORD." }
  if (/5\.4\.5|sending limit|limit exceeded|too many/i.test(reply)) return { kind: "stop", message: "Gmail’s sending limit was reached. Carry on tomorrow." }
  if (err.responseCode && err.responseCode >= 500) return { kind: "failed", message: `The address was refused: ${(err.response ?? err.message ?? "").slice(0, 200)}` }
  if (err.responseCode && err.responseCode >= 400) return { kind: "stop", message: `The mail server asked us to wait: ${(err.response ?? "").slice(0, 200)}` }
  if (err.code === "EDNS") return { kind: "stop", message: "Couldn’t reach the mail server. Check the connection and try again." }
  if (err.code === "EENVELOPE") return { kind: "failed", message: "The email address isn’t valid." }
  return { kind: "check", message: "The connection dropped, so we can’t tell if this one was sent." }
}
