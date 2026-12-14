import { prisma } from '../lib/prisma'

/**
 * Stored as the due date of an assignment that has none (Canvas gave no due_at), alongside
 * noDueDate = true. Being far in the future keeps it out of every "due soon", overdue and
 * reminder query without each of them needing to know about the flag.
 */
export const NO_DUE_DATE = new Date('2099-12-31T12:00:00.000Z')

/** Unfinished assignments more than this far past due are treated as done. */
export const STALE_OVERDUE_DAYS = 60
const STALE_OVERDUE_MS = STALE_OVERDUE_DAYS * 86_400_000

/** The moment before which an unfinished assignment counts as stale. */
export function staleOverdueCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - STALE_OVERDUE_MS)
}

/**
 * Marks the user's unfinished assignments that are more than 60 days overdue as completed,
 * so old work nobody will turn in stops cluttering the planner as "overdue".
 * Returns how many were marked.
 */
export async function completeStaleAssignments(userId: number, now: Date = new Date()): Promise<number> {
  const { count } = await prisma.assignment.updateMany({
    where: { userId, completed: false, noDueDate: false, dueDate: { lt: staleOverdueCutoff(now) } },
    data: { completed: true, completedAt: now },
  })
  return count
}
