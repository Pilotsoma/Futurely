// Grade point and class average math shared by the What-If tab and the What if card in the Grades tab.
//
// Official Katy ISD GPA scale
// Regular:     A=4.0  B=3.0  C=2.0  D=1.0  F=0.0
// Pre-AP/AP:   A=5.0  B=4.0  C=3.0  D=2.0  F=0.0 (weighted only)
// Dual credit: A=4.5  B=3.5  C=2.5  D=1.5  F=0.0 (weighted only)
// Unweighted:  every course uses the regular scale
// Grade cutoffs: A at 90, B at 80, C at 70, D at 60, F below

export type CourseLevel = 'Regular' | 'Pre-AP' | 'AP' | 'Dual Credit'
export type GpaType = 'weighted' | 'unweighted'

export const LEVELS: CourseLevel[] = ['Regular', 'Pre-AP', 'AP', 'Dual Credit']

export const GRADE_POINTS: Record<CourseLevel, Record<string, number>> = {
  'Regular':     { A: 4.0, B: 3.0, C: 2.0, D: 1.0, F: 0.0 },
  'Pre-AP':      { A: 5.0, B: 4.0, C: 3.0, D: 2.0, F: 0.0 },
  'AP':          { A: 5.0, B: 4.0, C: 3.0, D: 2.0, F: 0.0 },
  'Dual Credit': { A: 4.5, B: 3.5, C: 2.5, D: 1.5, F: 0.0 },
}

export function avgToLetter(avg: number): string {
  if (avg >= 90) return 'A'
  if (avg >= 80) return 'B'
  if (avg >= 70) return 'C'
  if (avg >= 60) return 'D'
  return 'F'
}

export function gradePoints(avg: number, level: CourseLevel, gpaType: GpaType): number {
  const letter = avgToLetter(avg)
  if (gpaType === 'unweighted') return GRADE_POINTS['Regular'][letter] ?? 0
  return GRADE_POINTS[level][letter] ?? 0
}

export function detectLevel(courseName: string): CourseLevel {
  const n = courseName.toUpperCase().trim()
  // Strip a leading course-code prefix so detection runs on the actual title:
  //  - Transcript rows: the code, then an em dash, then the description, e.g. "A3580300 - 1 [em dash] APCSPRIN"
  //  - Classwork rows: "CODE - SECTION DESCRIPTION" (plain hyphen), e.g. "0231B - 10 AP PRE CALC GT B"
  const desc = n.includes(' \u2014 ')
    ? n.slice(n.lastIndexOf(' \u2014 ') + 3)
    : n.replace(/^[A-Z0-9]+\s*-\s*\d+\s+/, '')

  // Match AP/KAP/Dual-Credit markers as a standalone token anywhere in the
  // title, as a prefix ("AP PRE CALC"), a suffix ("... (DUAL CR)"), etc.,
  // not just at the very start. Bounded by non-letters on both sides so
  // "APPLIED" or "MAP" don't false-match.
  const hasToken = (token: string) => new RegExp(`(?:^|[^A-Z])${token}(?:[^A-Z]|$)`).test(desc)

  if (hasToken('KAP')) return 'Pre-AP'
  if (hasToken('AP')) return 'AP'
  if (hasToken('DUAL') || hasToken('DC')) return 'Dual Credit'
  return 'Regular'
}

// ── Class average with hypothetical assignments ──────────────────────────────

export type AssignmentType = 'Daily' | 'Minor' | 'Major'
export const ASSIGNMENT_TYPES: AssignmentType[] = ['Daily', 'Minor', 'Major']
export const DEFAULT_WEIGHTS: Record<AssignmentType, number> = { Daily: 0.10, Minor: 0.30, Major: 0.60 }

export interface ExistingAssignment {
  score: number | null
  total: number | null
  category: string
  percentage?: string
}

export interface Hypothetical {
  grade: number
  type: AssignmentType
}

export function normalizeCat(raw: string): AssignmentType | null {
  const s = (raw ?? '').toLowerCase()
  if (s.includes('daily')) return 'Daily'
  if (s.includes('minor')) return 'Minor'
  if (s.includes('major')) return 'Major'
  return null
}

export function assignmentPercent(a: ExistingAssignment): number | null {
  if (a.score !== null && a.total !== null && a.total > 0) return (a.score / a.total) * 100
  if (a.percentage) {
    const parsed = parseFloat(a.percentage.replace('%', '').trim())
    if (!isNaN(parsed)) return parsed
  }
  return null
}

function mean(grades: number[]): number {
  return grades.reduce((s, g) => s + g, 0) / grades.length
}

/**
 * Projected class average. The portal's weights apply to the categories that have
 * grades, so a category with no grades yet sits out of the average until it gets one.
 * The change is worked out on the assignments and added to the portal's own average.
 * A category with no grades yet counts the hypothetical as its first.
 */
export function classAverageWith(
  existing: ExistingAssignment[],
  hyps: Hypothetical[],
  categoryWeights: Record<string, number> | undefined,
  currentAverage: number,
  /** New percent for graded assignments, keyed by their index in `existing`. */
  overrides?: ReadonlyMap<number, number>,
): { simAvg: number; firstInCat: AssignmentType[] } {
  const weights = { ...DEFAULT_WEIGHTS, ...categoryWeights }

  const existingByCat: Partial<Record<AssignmentType, number[]>> = {}
  const simByCat: Partial<Record<AssignmentType, number[]>> = {}
  for (const cat of ASSIGNMENT_TYPES) simByCat[cat] = []
  existing.forEach((a, i) => {
    const pct = assignmentPercent(a)
    if (pct === null) return
    const cat = normalizeCat(a.category)
    if (!cat) return
    ;(existingByCat[cat] ??= []).push(pct)
    simByCat[cat]!.push(overrides?.get(i) ?? pct)
  })
  const firstInCat: AssignmentType[] = []
  for (const h of hyps) {
    if ((existingByCat[h.type] ?? []).length === 0 && !firstInCat.includes(h.type)) firstInCat.push(h.type)
    simByCat[h.type]!.push(h.grade)
  }

  const weighted = (byCat: Partial<Record<AssignmentType, number[]>>): number | null => {
    let num = 0
    let den = 0
    for (const cat of ASSIGNMENT_TYPES) {
      const g = byCat[cat]
      if (!g || g.length === 0) continue
      const w = weights[cat] ?? 0
      num += w * mean(g)
      den += w
    }
    return den > 0 ? num / den : null
  }

  const before = weighted(existingByCat)
  const after = weighted(simByCat)
  if (after === null) return { simAvg: currentAverage, firstInCat }
  return { simAvg: before === null ? after : currentAverage + (after - before), firstInCat }
}

/** A class this semester: its average now, and the average being tried. */
export interface SemesterCourse {
  level: CourseLevel
  from: number
  to: number
  /** A class the student made up in the what-if, not on the portal: always added, never swapped. */
  added?: boolean
}

/**
 * Cumulative GPA with this semester's classes counted at their `to` averages.
 *
 * HAC's portal GPA comes from the transcript, which covers finished semesters
 * only, so the in-progress classes are ADDED on top of it:
 *   (base x courseCount + points of each class) / (courseCount + classes).
 * Other portals (PowerSchool) work their GPA out from the current grades, so
 * there the classes are already inside it and each one is swapped instead.
 * A class with no average (0) is left out.
 */
export function gpaWithSemester(
  base: number,
  courseCount: number,
  courses: SemesterCourse[],
  type: GpaType,
  portalHasSemester: boolean,
): number {
  const at = (c: SemesterCourse, avg: number) => (avg > 0 ? gradePoints(avg, c.level, type) : 0)
  if (portalHasSemester) {
    const real = courses.filter(c => !c.added)
    const extra = courses.filter(c => c.added && c.to > 0)
    const n = Math.max(courseCount, 0) + extra.length
    if (n <= 0) return base
    const delta = real.reduce((sum, c) => sum - at(c, c.from) + at(c, c.to), 0)
      + extra.reduce((sum, c) => sum + at(c, c.to), 0)
    return (base * Math.max(courseCount, 0) + delta) / n
  }
  const counted = courses.filter(c => c.to > 0)
  const total = base * Math.max(courseCount, 0) + counted.reduce((sum, c) => sum + at(c, c.to), 0)
  const n = Math.max(courseCount, 0) + counted.length
  return n > 0 ? total / n : base
}

/** True when the portal's GPA already counts the classes in progress (see gpaWithSemester). */
export const portalGpaHasSemester = (systemType: string | null | undefined): boolean => systemType !== 'HAC'

/** Two decimals, matching how the GPA is shown everywhere in Classes. */
export const fmt2 = (n: number): string => n.toFixed(2)
