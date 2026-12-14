import type { SiteMode } from '../lib/siteMode'

export const ASSIGNMENT_SOURCE = {
  SEED: 'SEED',
  HAC: 'HAC',
  MANUAL: 'MANUAL',
  CANVAS: 'CANVAS',
  GOOGLE_CLASSROOM: 'GOOGLE_CLASSROOM',
  GOOGLE_TASKS: 'GOOGLE_TASKS',
} as const

export type AssignmentSource = (typeof ASSIGNMENT_SOURCE)[keyof typeof ASSIGNMENT_SOURCE]

/**
 * Prisma `source` filter for the assignments a student sees in Plan and on Today.
 * Seed rows and legacy HAC rows are never shown. The school site (myfuturely.app)
 * connects to no outside system, so there it shows only the tasks the student
 * added, not work synced from Canvas on myfuturely.ai.
 */
export function visibleSourceFilter(mode: SiteMode): { in: AssignmentSource[] } | { notIn: AssignmentSource[] } {
  return mode === 'school'
    ? { in: [ASSIGNMENT_SOURCE.MANUAL] }
    : { notIn: [ASSIGNMENT_SOURCE.SEED, ASSIGNMENT_SOURCE.HAC] }
}
