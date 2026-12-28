"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requirePermission } from "@/lib/auth"
import { audit } from "@/lib/audit"
import { prisma } from "@/lib/db"
import { baseUrl, isLocalUrl } from "@/lib/base-url"
import { emailConfigured } from "@/lib/email"
import { looksLikeEmail } from "@/lib/wrap-shared"
import {
  approveCampaign, categoriesInput, resolveCheck, retryFailed, saveDraft, sendStep, sendTest, setWhatsappSent, teamMessagesInput, templateInput, unapproveCampaign,
} from "@/lib/wrap"

const NOT_SET_UP = "Email isn’t set up yet. Add GMAIL_USER and GMAIL_APP_PASSWORD first."
const yearInput = z.number().int().min(2000).max(2100)

/** Checks permission, turns thrown errors into a message and refreshes the page data. */
async function act<T extends object>(fn: (userId: string) => Promise<T | void>) {
  const user = await requirePermission("wrap.manage")
  try {
    const data = await fn(user.id)
    revalidatePath("/year-wrap")
    return { ok: true as const, ...(data ?? ({} as T)) }
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false as const, error: e.issues[0].message }
    return { ok: false as const, error: e instanceof Error ? e.message : "Something went wrong. Please try again." }
  }
}

export async function saveTemplateAction(year: number, input: { subject: string; body: string; whatsapp: string }) {
  return act(async () => {
    await saveDraft(yearInput.parse(year), templateInput.parse(input))
    await audit("year_wrap_template", "year_wrap", year, null, { subject: input.subject })
  })
}

export async function saveCategoriesAction(year: number, input: unknown) {
  return act(async () => {
    const categories = categoriesInput.parse(input)
    await saveDraft(yearInput.parse(year), { categories })
    await audit("year_wrap_categories", "year_wrap", year, null, categories)
  })
}

export async function saveTeamMessagesAction(year: number, input: unknown) {
  return act(async () => {
    const teamMessages = teamMessagesInput.parse(input)
    await saveDraft(yearInput.parse(year), { teamMessages })
    await audit("year_wrap_teams", "year_wrap", year, null, teamMessages)
  })
}

export async function saveBatchSizeAction(year: number, size: number) {
  return act(async () => {
    const batchSize = z.number({ error: "Enter a number" }).int().min(1, "Send at least 1 a day").max(400, "Gmail allows 500 a day. Keep this at 400 or less.").parse(size)
    await prisma.wrapCampaign.update({ where: { year: yearInput.parse(year) }, data: { batchSize } })
    await audit("year_wrap_batch_size", "year_wrap", year, null, { batchSize })
  })
}

export async function sendTestAction(year: number, memberId: number, to: string) {
  return act(async () => {
    if (!emailConfigured()) throw new Error(NOT_SET_UP)
    const address = String(to).trim()
    if (!looksLikeEmail(address)) throw new Error("Enter a full email address, like you@example.org")
    await sendTest(yearInput.parse(year), z.number().int().parse(memberId), address, await baseUrl())
    await audit("year_wrap_test", "year_wrap", year, null, { to: address, memberId })
  })
}

export async function approveAction(year: number) {
  return act(async (userId) => {
    const people = await approveCampaign(yearInput.parse(year), userId)
    await audit("year_wrap_approve", "year_wrap", year, null, { people })
    return { people }
  })
}

export async function unapproveAction(year: number) {
  return act(async () => {
    await unapproveCampaign(yearInput.parse(year))
    await audit("year_wrap_unapprove", "year_wrap", year)
  })
}

export async function sendStepAction(year: number) {
  return act(async () => {
    if (!emailConfigured()) throw new Error(NOT_SET_UP)
    const base = await baseUrl()
    if (isLocalUrl(base)) throw new Error("The links would point to this computer, so members couldn’t open them. Send from the live site.")
    const step = await sendStep(yearInput.parse(year), base)
    if (step.sent || step.failed || step.check) await audit("year_wrap_send", "year_wrap", year, null, step)
    return step
  })
}

export async function retryFailedAction(year: number, recipientId?: number) {
  return act(async () => {
    const count = await retryFailed(yearInput.parse(year), recipientId)
    await audit("year_wrap_retry", "year_wrap", year, null, { count })
    return { count }
  })
}

export async function resolveCheckAction(recipientId: number, wasSent: boolean) {
  return act(async () => {
    await resolveCheck(recipientId, wasSent)
    await audit("year_wrap_check", "year_wrap_recipient", recipientId, null, { wasSent })
  })
}

export async function whatsappSentAction(recipientId: number, sent: boolean) {
  return act(async () => {
    await setWhatsappSent(recipientId, sent)
    await audit("year_wrap_whatsapp", "year_wrap_recipient", recipientId, null, { sent })
  })
}
