// The grading periods of a semester, as the GPA what-if groups them
// (mirrors app/(app)/grades/semester-math.ts semesterPeriods).

/**
 * The grading periods of the semester the current period is in. Grading
 * periods split evenly into two semesters (six weeks 1-3 and 4-6, quarters 1-2
 * and 3-4). Semester, exam and "all" entries are not grading periods. When the
 * periods can't be split that way, only the current period is used.
 */
export function semesterPeriods(available: string[], current: string): string[] {
  if (!current) return []
  const terms = available.filter(p => !/sem|exam|final|year|\(|^s\d$/i.test(p.trim()))
  const i = terms.indexOf(current)
  if (i < 0 || terms.length < 2 || terms.length % 2 !== 0) return [current]
  const half = terms.length / 2
  return i < half ? terms.slice(0, half) : terms.slice(half)
}

/** The periods of the current semester before the current one: finished, so their grades are final. */
export function earlierSemesterPeriods(available: string[], current: string): string[] {
  const sem = semesterPeriods(available, current)
  const i = sem.indexOf(current)
  return i > 0 ? sem.slice(0, i) : []
}

/** True when `period` comes before the current one in the portal's list of grading periods. */
export function isPastPeriod(available: string[], current: string, period: string): boolean {
  const i = available.indexOf(period)
  const c = available.indexOf(current)
  return i >= 0 && c >= 0 && i < c
}
