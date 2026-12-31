"use server"

import { ZodError } from "zod"
import { requirePermission } from "@/lib/auth"
import { prisma } from "@/lib/db"
import { audit } from "@/lib/audit"
import { refreshData } from "@/lib/revalidate"
import { createEvent, deleteEvent, ensureEventFirstTimerLink, removeCheckin, updateEvent, type EventInput } from "@/lib/checkin"

const problem = (e: unknown, fallback: string) => ({
  ok: false as const,
  error: e instanceof ZodError ? e.issues[0]?.message ?? fallback : e instanceof Error && e.constructor === Error ? e.message : fallback,
})

export async function saveEventAction(id: number | null, input: EventInput) {
  const user = await requirePermission("attendance.mark")
  try {
    const eventId = id ?? (await createEvent(input, user.id)).id
    if (id) await updateEvent(id, input)
    refreshData()
    return { ok: true as const, id: eventId, created: !id }
  } catch (e) {
    return problem(e, "Could not save the event")
  }
}

export async function setEventActiveAction(id: number, active: boolean) {
  await requirePermission("attendance.mark")
  const event = await prisma.checkinEvent.update({ where: { id }, data: { active } })
  await audit(active ? "checkin_event_open" : "checkin_event_close", "checkin_event", id, null, { name: event.name })
  refreshData()
  return { ok: true as const }
}

export async function deleteEventAction(id: number) {
  await requirePermission("attendance.mark")
  try {
    const r = await deleteEvent(id)
    refreshData()
    return { ok: true as const, ...r }
  } catch (e) {
    return problem(e, "Could not delete the event")
  }
}

export async function removeCheckinAction(id: number) {
  await requirePermission("attendance.mark")
  try {
    const r = await removeCheckin(id)
    refreshData()
    return { ok: true as const, ...r }
  } catch (e) {
    return problem(e, "Could not remove the check-in")
  }
}

export async function addFirstTimerLinkAction(eventId: number) {
  const user = await requirePermission("attendance.mark")
  try {
    const link = await ensureEventFirstTimerLink(eventId, user.id)
    if (!link) return { ok: false as const, error: "This day already has a first timer link. Use that one." }
    refreshData()
    return { ok: true as const }
  } catch (e) {
    return problem(e, "Could not create the link")
  }
}
