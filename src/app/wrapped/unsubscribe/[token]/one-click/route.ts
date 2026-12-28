import { audit } from "@/lib/audit"
import { unsubscribe } from "@/lib/wrap"

/** The "Unsubscribe" button Gmail and other mail apps show next to the sender (RFC 8058). */
export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (await unsubscribe(token)) await audit("email_unsubscribe", "member", null, null, { via: "mail app" }, undefined, null)
  return new Response(null, { status: 200 })
}

/** Mail apps that open the address instead of posting to it get the page with the button. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return Response.redirect(new URL(`/wrapped/unsubscribe/${token}`, req.url))
}
