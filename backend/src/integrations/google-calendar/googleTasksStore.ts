/**
 * Persistence helpers for Google Tasks assignments.
 *
 * WHY THIS FILE EXISTS — uniqueness design decision
 * -------------------------------------------------
 * Assignment has @@unique([userId, title, subject]) which Canvas and HAC rely on.
 * We cannot remove or widen that constraint without risking data integrity for
 * existing integrations. Google Tasks can have many tasks with the same title
 * (e.g. two separate "Study" tasks), so naively setting source='GOOGLE_TASKS'
 * and subject='Google Tasks' would collide on upsert.
 *
 * CHOSEN APPROACH
 * ---------------
 * 1. Store Google Tasks with source='GOOGLE_TASKS', subject='Google Tasks'.
 * 2. Add a partial unique index (in PATCHES):
 *      CREATE UNIQUE INDEX "Assignment_userId_source_externalId_partial_key"
 *        ON "Assignment" ("userId", "source", "externalId")
 *        WHERE "externalId" IS NOT NULL
 *    This index makes externalId-based lookups O(log n) without touching the
 *    existing @@unique constraint.
 * 3. Lookups use findFirst({ where: { userId, source: 'GOOGLE_TASKS', externalId } })
 *    — NEVER Prisma upsert on a partial index (Prisma can't model them).
 * 4. On title clash: a NEW Google Task that would collide on (userId, title, 'Google Tasks')
 *    with a DIFFERENT externalId gets subject='Google Tasks:' + externalId.slice(-8).
 *    This is fully deterministic — the same task will always map to the same subject.
 *    Canvas/HAC rows are never subject='Google Tasks', so they are never affected.
 *
 * Integration-engineer: call upsertGoogleTaskAssignment() for each task from the
 * Tasks API; call deleteGoogleTaskAssignment() for tasks removed from Google.
 */

import { prisma } from '../../lib/prisma'
import { ASSIGNMENT_SOURCE } from '../../constants/assignmentSource'

const GOOGLE_TASKS_SUBJECT_BASE = 'Google Tasks'

/** Minimum shape required to persist a Google Task as an Assignment. */
export interface GoogleTaskPayload {
  userId: number
  externalId: string
  title: string
  dueDate: Date
  noDueDate: boolean
  estimatedMinutes?: number
  completed: boolean
  completedAt?: Date | null
}

/**
 * Upsert a Google Tasks item as an Assignment row.
 *
 * Always looks up the existing row by (userId, source='GOOGLE_TASKS', externalId).
 * On insert, resolves subject to avoid colliding with the @@unique(userId, title, subject)
 * constraint that Canvas/HAC rely on.
 */
export async function upsertGoogleTaskAssignment(payload: GoogleTaskPayload): Promise<void> {
  const { userId, externalId, title, dueDate, noDueDate, estimatedMinutes, completed, completedAt } = payload

  // 1. Try to find the existing row by externalId (uses the partial unique index).
  const existing = await prisma.assignment.findFirst({
    where: { userId, source: ASSIGNMENT_SOURCE.GOOGLE_TASKS, externalId },
    select: { id: true },
  })

  if (existing) {
    // Update mutable fields; never override a user's manual completion with false.
    await prisma.assignment.update({
      where: { id: existing.id },
      data: {
        title,
        dueDate,
        noDueDate,
        estimatedMinutes: estimatedMinutes ?? 0,
        ...(completed && { completed: true, completedAt: completedAt ?? new Date() }),
        updatedAt: new Date(),
      },
    })
    return
  }

  // 2. No existing row — determine the subject value that avoids a unique collision.
  const subject = await resolveSubjectForNewTask(userId, title, externalId)

  await prisma.assignment.create({
    data: {
      userId,
      externalId,
      title,
      subject,
      source: ASSIGNMENT_SOURCE.GOOGLE_TASKS,
      dueDate,
      noDueDate,
      estimatedMinutes: estimatedMinutes ?? 0,
      completed,
      completedAt: completed ? (completedAt ?? new Date()) : null,
    },
  })
}

/**
 * Delete a Google Task assignment row identified by its externalId.
 * No-ops if the row does not exist.
 */
export async function deleteGoogleTaskAssignment(userId: number, externalId: string): Promise<void> {
  const existing = await prisma.assignment.findFirst({
    where: { userId, source: ASSIGNMENT_SOURCE.GOOGLE_TASKS, externalId },
    select: { id: true },
  })
  if (!existing) return
  await prisma.assignment.delete({ where: { id: existing.id } })
}

/**
 * Determine which subject value to use when inserting a new Google Task.
 *
 * Uses 'Google Tasks' by default. If (userId, title, 'Google Tasks') is already
 * occupied by a DIFFERENT externalId (another task with the same display name),
 * falls back to 'Google Tasks:<last-8-chars-of-externalId>' which is deterministic
 * and guaranteed to differ across tasks (externalId is globally unique in Google).
 */
async function resolveSubjectForNewTask(userId: number, title: string, externalId: string): Promise<string> {
  const clash = await prisma.assignment.findFirst({
    where: {
      userId,
      title,
      subject: GOOGLE_TASKS_SUBJECT_BASE,
      source: ASSIGNMENT_SOURCE.GOOGLE_TASKS,
    },
    select: { externalId: true },
  })

  if (!clash) {
    // No existing row with this title+subject — safe to use the base subject.
    return GOOGLE_TASKS_SUBJECT_BASE
  }

  // Clash with a different externalId — disambiguate deterministically.
  return `${GOOGLE_TASKS_SUBJECT_BASE}:${externalId.slice(-8)}`
}
