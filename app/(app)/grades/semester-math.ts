// Semester averages for the GPA what-if: a class's semester grade is the mean of
// its grading periods (e.g. three six weeks), with the current one live.

export interface PeriodGrade {
  name: string
  /** The portal's grade for the period, or null when it has none (yet). */
  original: number | null
  /** The grade as shown in its field. Empty or unreadable means the portal's grade. */
  typed: string
  current: boolean
  /** After the current period: no grades yet. */
  future: boolean
}

const clamp = (v: number) => Math.max(0, Math.min(100, v))

/** The typed grade, or null when the field is empty or unreadable. */
export function typedGrade(p: PeriodGrade): number | null {
  if (p.typed.trim() === '') return null
  const v = parseFloat(p.typed)
  return Number.isFinite(v) ? clamp(v) : null
}

/**
 * A future period with no grade typed in, which is assumed to end where the
 * current period does: it moves with the current period.
 */
const follows = (p: PeriodGrade) => p.future && p.original === null && typedGrade(p) === null

/**
 * Each period's grade: typed, else the portal's. A future period with neither
 * counts at the current period's grade. Null leaves a period out (an earlier
 * period the portal has no grade for).
 */
export function periodValues(periods: PeriodGrade[], useTyped = true): Array<number | null> {
  const own = (p: PeriodGrade) => (useTyped ? typedGrade(p) : null) ?? p.original
  const cur = periods.find(p => p.current)
  const curVal = cur ? own(cur) : null
  return periods.map(p => {
    const v = own(p)
    if (v !== null) return v
    return p.future ? curVal : null
  })
}

/** The semester average: the mean of the periods that have a grade, or null. */
export function semesterAverage(periods: PeriodGrade[], useTyped = true): number | null {
  const vals = periodValues(periods, useTyped).filter((v): v is number => v !== null)
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null
}

/**
 * Set the semester average by changing only the current period (and the future
 * periods that move with it). The current grade is kept within 0 to 100, so a
 * target out of reach lands as close as it can.
 */
export function withSemesterAverage(periods: PeriodGrade[], target: number): PeriodGrade[] {
  const ci = periods.findIndex(p => p.current)
  if (ci < 0) return periods
  const vals = periodValues(periods)
  let fixed = 0
  let n = 1
  let k = 1
  periods.forEach((p, i) => {
    if (i === ci) return
    if (follows(p)) { k++; n++; return }
    const v = vals[i]
    if (v !== null) { fixed += v; n++ }
  })
  const x = Math.round(clamp((target * n - fixed) / k) * 100) / 100
  return periods.map((p, i) => (i === ci ? { ...p, typed: String(x) } : p))
}

/** True when any period's grade differs from the portal's. */
export function periodsEdited(periods: PeriodGrade[]): boolean {
  return periods.some(p => {
    const t = typedGrade(p)
    return t !== null ? t !== p.original : false
  })
}

/** The fields back at the portal's grades. */
export const resetPeriods = (periods: PeriodGrade[]): PeriodGrade[] =>
  periods.map(p => ({ ...p, typed: p.original !== null ? String(p.original) : '' }))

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

/** The course code at the front of a class name ("0231B - 10 AP PRE CALC" gives "0231B"). */
const codeOf = (name: string) => {
  const m = name.trim().match(/^([A-Z0-9]+)\s*-\s/i)
  return m ? m[1].toUpperCase() : null
}

/** The same class in another grading period's list: by name, else by course code. */
export function findSameClass<T extends { name: string }>(classes: T[], name: string): T | undefined {
  const exact = classes.find(c => c.name.trim() === name.trim())
  if (exact) return exact
  const code = codeOf(name)
  if (!code) return undefined
  const byCode = classes.filter(c => codeOf(c.name) === code)
  return byCode.length === 1 ? byCode[0] : undefined
}

/** A portal average as a number, or null when there is none. */
export function parseAvg(avg: string | null | undefined): number | null {
  const v = parseFloat(avg ?? '')
  return Number.isFinite(v) && v > 0 ? v : null
}
