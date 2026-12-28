"use server"

import { audit } from "@/lib/audit"
import { markOpened, unsubscribe } from "@/lib/wrap"

export async function openedAction(token: string) {
  if (typeof token === "string") await markOpened(token)
}

export async function unsubscribeAction(token: string) {
  const ok = typeof token === "string" && await unsubscribe(token)
  if (ok) await audit("email_unsubscribe", "member", null, null, { via: "year wrap" }, undefined, null)
  return { ok }
}
