// The one source of truth for a student's admission estimate per college.
// The Colleges tab (routes/colleges.ts) and the AI chat both use these, so the
// AI always quotes exactly the number the Colleges tab shows.

import { prisma } from '../lib/prisma'
import { computeLikelihoodScore } from './collegeScoring'

/** The student's SAT and GPA as the Colleges tab scores them (unweighted GPA). */
export async function fetchStudentStats(userId: number): Promise<{ studentSAT: number | null; studentGPA: number | null }> {
  const profile = await prisma.profile.findUnique({ where: { userId } })
  return {
    studentSAT: profile?.satScore ?? null,
    studentGPA: profile?.unweightedGpa && profile.unweightedGpa > 0 ? profile.unweightedGpa : null,
  }
}

type StudentStats = { studentSAT: number | null; studentGPA: number | null }
type ScorecardNumbers = { admissionRate: number | null; sat25th: number | null; sat75th: number | null }

/**
 * The one scoring call. Every place that shows a college score (saved list,
 * search dropdown, add, insights panel, AI chat) goes through here, with
 * stats from fetchStudentStats and the college's cached Scorecard numbers.
 */
export function scoreCollege(stats: StudentStats, college: ScorecardNumbers | null): { score: number | null; label: string | null } {
  if (!college) return { score: null, label: null }
  return computeLikelihoodScore({
    studentSAT: stats.studentSAT,
    studentGPA: stats.studentGPA,
    college: { admissionRate: college.admissionRate, sat25th: college.sat25th, sat75th: college.sat75th },
  })
}

export interface CollegeChance {
  name: string
  /** Futurely's estimate, 1–98, or null when there isn't enough data. */
  score: number | null
  /** 'Likely' | 'Possible' | 'Reach' | 'Far Reach', or null. */
  label: string | null
}

/**
 * Every college on the student's list with the estimate the Colleges tab
 * shows: same inputs, same scorecard data (including the name-match fallback
 * for older list items), same scoring function. Read-only.
 */
export async function getCollegeChances(userId: number): Promise<CollegeChance[]> {
  const [items, stats] = await Promise.all([
    prisma.collegeListItem.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, include: { scorecardData: true } }),
    fetchStudentStats(userId),
  ])
  return Promise.all(items.map(async item => {
    const scorecard = item.scorecardData
      ?? await prisma.collegeScorecardCache.findFirst({ where: { name: { equals: item.name, mode: 'insensitive' } } })
    const { score, label } = scoreCollege(stats, scorecard)
    return { name: item.name, score, label }
  }))
}
