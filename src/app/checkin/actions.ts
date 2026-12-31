"use server"

import { after } from "next/server"
import { revalidateTag } from "next/cache"
import { ZodError } from "zod"
import { CheckinClosed, checkInMember, joinAndCheckIn, lookup, refreshSundayHeadcount, type JoinInput } from "@/lib/checkin"
import { METRICS_TAG } from "@/lib/metrics"

/** Public (no sign-in). Only messages written for the person reach the phone; anything unexpected is logged. */
async function run<T>(fn: () => Promise<T>) {
  try {
    return { ok: true as const, ...(await fn()) }
  } catch (e) {
    if (e instanceof CheckinClosed) return { ok: false as const, error: e.message, closed: true }
    if (e instanceof ZodError) return { ok: false as const, error: e.issues[0]?.message ?? "Check the form and try again." }
    if (e instanceof Error && e.constructor === Error) return { ok: false as const, error: e.message }
    console.error("check-in failed", e)
    return { ok: false as const, error: "Something went wrong. Please try again." }
  }
}

/** The headcount is updated after the phone has its answer, so nobody waits for it at the door. */
function afterSunday(sundayDate: string | null) {
  if (!sundayDate) return
  after(async () => {
    try {
      await refreshSundayHeadcount(sundayDate)
    } catch (e) {
      console.error("headcount refresh after check-in failed; the next check-in repeats it", e)
    }
    revalidateTag(METRICS_TAG)
  })
}

export async function lookupAction(token: string, phone: string) {
  return run(() => lookup(token, phone))
}

export async function checkInAction(token: string, phone: string, memberId: number) {
  return run(async () => {
    const { record, sundayDate } = await checkInMember(token, phone, memberId)
    afterSunday(sundayDate)
    return { record }
  })
}

export async function joinAction(token: string, input: JoinInput) {
  return run(async () => {
    const { name, sundayDate } = await joinAndCheckIn(token, input)
    afterSunday(sundayDate)
    revalidateTag(METRICS_TAG)
    return { name }
  })
}
