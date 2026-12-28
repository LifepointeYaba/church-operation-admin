import { headers } from "next/headers"

/** Public address of the app, for links that people open outside it (QR codes, emails). */
export async function baseUrl() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "")
  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000"
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")
  return `${proto}://${host}`
}

/** Phones can't open a link that points at the computer the app runs on. */
export const isLocalUrl = (url: string) => /\/\/(localhost|127\.0\.0\.1)/.test(url)
