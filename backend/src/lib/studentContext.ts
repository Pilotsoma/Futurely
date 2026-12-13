// Shared helpers for pulling a student's real academic context (courses,
// grades, class rank, attendance) out of the HAC/PowerSchool portal cache.
// Used by both the AI chat's personalized handler and the college insights
// generator, so both features draw on the same real data instead of the
// chat alone having "deep" context.

import { prisma } from './prisma'

export interface PortalData {
  weightedGpa: number | null
  unweightedGpa: number | null
  classRank: string | null
  courseList: string[]
  // Name of the grading period courseList comes from (e.g. "2nd Six Weeks"),
  // as HAC labels it; null when unknown.
  currentGradingPeriod: string | null
  transcriptSummary: string
  attendanceSummary: string
  // One entry per semester-course from the full HAC transcript history (not
  // just the most recent semester) — a year-long course naturally appears
  // twice, once per semester, each earning its own credit value. Used to
  // compute real graduation-credit progress instead of the separate, often-
  // empty Course/Grade tables.
  courseCredits: Array<{ name: string; credits: number; passed: boolean }>
}

// The cache holds one classwork entry per grading period the student has
// opened: `classwork:<period>` when a period was picked on the Grades page,
// and `classwork:__default__` for the portal's default view, which is the
// current period (background sync rewrites it on every run). Only the
// default entry is the current period: a `classwork:<period>` entry's own
// currentPeriod field is just the period that was requested. So the current
// grades come from this key alone; if it is missing, there are none, rather
// than grades from some other period.
export const CURRENT_CLASSWORK_KEY = 'classwork:__default__'

// Read all available portal data from the HAC/PowerSchool cache
export async function getPortalData(userId: number): Promise<PortalData | null> {
  try {
    const conn = await prisma.schoolConnection.findUnique({
      where: { userId },
      select: { hacDataCache: true, systemType: true },
    })
    if (!conn?.hacDataCache) return null

    const cache = conn.hacDataCache as Record<string, { data: unknown; cachedAt: number }>

    // GPA + transcript history
    let weightedGpa: number | null = null
    let unweightedGpa: number | null = null
    let classRank: string | null = null
    let transcriptSummary = ''

    const transcript = cache['transcript']?.data as {
      weightedGPA?: string; unweightedGPA?: string; classRank?: string; quartile?: string; cumulativeGPA?: string
      semesters?: Array<{ year: string; semester: string; courses: Array<{ name: string; grade: string; credits: string }> }>
    } | undefined
    if (transcript) {
      const w = parseFloat(transcript.weightedGPA ?? '')
      const u = parseFloat(transcript.unweightedGPA ?? '')
      if (!isNaN(w)) weightedGpa = Math.round(w * 1000) / 1000
      if (!isNaN(u)) unweightedGpa = Math.round(u * 1000) / 1000
      if (transcript.classRank) classRank = `${transcript.classRank}${transcript.quartile ? ` (${transcript.quartile} quartile)` : ''}`
      // Only include the most recent semester from transcript to avoid overwhelming the model
      if (transcript.semesters?.length) {
        const recent = transcript.semesters[transcript.semesters.length - 1]
        transcriptSummary = `Most recent semester (${recent.year} ${recent.semester}): ${recent.courses.map(c => `${c.name} ${c.grade}`).join(', ')}`
      }
    }

    // Credit history — every semester-course entry across the full transcript,
    // not just the most recent one. A year-long course earns credit once per
    // semester, so summing every entry gives real total credits earned.
    const courseCredits: PortalData['courseCredits'] = (transcript?.semesters ?? []).flatMap(sem =>
      sem.courses.map(c => ({
        name: c.name,
        credits: parseFloat(c.credits) || 0,
        passed: c.grade?.trim().toUpperCase() !== 'F',
      }))
    )

    // Current course grades — always the current grading period. See
    // CURRENT_CLASSWORK_KEY for why no other classwork: entry is used.
    let courseList: string[] = []
    let currentGradingPeriod: string | null = null
    const classwork = cache[CURRENT_CLASSWORK_KEY]?.data as {
      classes?: Array<{ name?: string; average?: string | null; letterGrade?: string | null }>
      currentPeriod?: string
    } | undefined
    if (classwork?.classes) {
      courseList = classwork.classes
        .filter(c => c.name && (c.average != null || c.letterGrade != null))
        .map(c => {
          const grade = c.letterGrade ? `${c.letterGrade} (${c.average ?? '?'}%)` : `${c.average}%`
          return `${c.name}: ${grade}`
        })
      currentGradingPeriod = classwork.currentPeriod?.trim() || null
    }

    // Attendance summary (month 0 = current month)
    let attendanceSummary = ''
    const attendance = cache['attendance:0']?.data as {
      month?: string; year?: number
      summary?: { absences: number; excused: number; tardies: number }
    } | undefined
    if (attendance?.summary) {
      const s = attendance.summary
      const month = attendance.month && attendance.year ? `${attendance.month} ${attendance.year}` : 'This month'
      attendanceSummary = `${month}: ${s.absences} absence(s), ${s.excused} excused, ${s.tardies} tardy(ies)`
    }

    return { weightedGpa, unweightedGpa, classRank, courseList, currentGradingPeriod, transcriptSummary, attendanceSummary, courseCredits }
  } catch { return null }
}

export function deriveGradeLevel(graduationYear: number | null, stored: number | null): number | null {
  if (graduationYear) {
    const now = new Date()
    const effectiveYear = now.getMonth() >= 7 ? now.getFullYear() + 1 : now.getFullYear()
    const derived = 12 - (graduationYear - effectiveYear)
    if (derived >= 9 && derived <= 12) return derived
  }
  return stored ?? null
}

// Rough proxy for course rigor when no dedicated "AP/Honors/IB" flag exists
// in the data model — counts course names that self-identify as advanced.
const RIGOR_MARKERS = /\b(ap|ib|ap\/ib|honors|ap-|dual\s?enrollment|college\s?credit)\b/i

export function countRigorousCourses(courseList: string[]): number {
  return courseList.filter(c => RIGOR_MARKERS.test(c)).length
}
