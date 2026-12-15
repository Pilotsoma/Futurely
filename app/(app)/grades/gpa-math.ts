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

  // "PRE-AP", "PRE AP" and "PREAP" before plain AP: the AP in "PRE-AP" is a token of its own.
  // "AP PRE CALC" stays AP: there PRE is followed by CALC, not AP.
  if (hasToken('KAP') || /(?:^|[^A-Z])PRE[\s-]?AP(?:[^A-Z]|$)/.test(desc)) return 'Pre-AP'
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
  /** The category it counts in: Daily, Minor, Major, or any other category the class has (see catKey). */
  type: string
}

export function normalizeCat(raw: string): AssignmentType | null {
  const s = (raw ?? '').toLowerCase()
  if (s.includes('daily')) return 'Daily'
  if (s.includes('minor')) return 'Minor'
  if (s.includes('major')) return 'Major'
  return null
}

/**
 * The category an assignment counts in: Daily, Minor or Major when its name says
 * so ("Major Grades" is Major), else the class's own category name as it came.
 */
export function catKey(raw: string): string {
  return normalizeCat(raw) ?? ((raw ?? '').trim() || 'Uncategorized')
}

export function assignmentPercent(a: ExistingAssignment): number | null {
  if (a.score !== null && a.total !== null && a.total > 0) return (a.score / a.total) * 100
  if (a.percentage) {
    const parsed = parseFloat(a.percentage.replace('%', '').trim())
    if (!isNaN(parsed)) return parsed
  }
  // A score with no points possible is already a percent, as the Grades tab shows it.
  if (a.score !== null && Number.isFinite(a.score)) return a.score
  return null
}

/**
 * A category's weight: the portal's, matched by name or by Daily/Minor/Major;
 * else the usual split for those three; else null when nothing is known.
 */
export function weightFor(key: string, categoryWeights: Record<string, number> | undefined): number | null {
  const w = categoryWeights ?? {}
  if (key in w) return w[key]
  const std = normalizeCat(key)
  if (std) {
    const k = Object.keys(w).find(name => normalizeCat(name) === std)
    if (k) return w[k]
    return DEFAULT_WEIGHTS[std]
  }
  const k = Object.keys(w).find(name => name.trim().toLowerCase() === key.toLowerCase())
  return k ? w[k] : null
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
  /** Category weights (0 to 1) being tried, keyed by catKey, for the projected side only. */
  simWeights?: Readonly<Record<string, number>>,
): { simAvg: number; firstInCat: string[] } {
  const existingByCat = new Map<string, number[]>()
  const simByCat = new Map<string, number[]>()
  const push = (m: Map<string, number[]>, k: string, v: number) => { const g = m.get(k); if (g) g.push(v); else m.set(k, [v]) }
  existing.forEach((a, i) => {
    const pct = assignmentPercent(a)
    if (pct === null) return
    const cat = catKey(a.category)
    push(existingByCat, cat, pct)
    push(simByCat, cat, overrides?.get(i) ?? pct)
  })
  const firstInCat: string[] = []
  for (const h of hyps) {
    if (!existingByCat.has(h.type) && !firstInCat.includes(h.type)) firstInCat.push(h.type)
    push(simByCat, h.type, h.grade)
  }

  // A category with no known weight counts as much as the others do on average.
  const cats = [...simByCat.keys()]
  const known = cats.map(c => weightFor(c, categoryWeights)).filter((w): w is number => w !== null)
  const fallback = known.length ? known.reduce((s, w) => s + w, 0) / known.length : 1
  const weightOf = (c: string) => weightFor(c, categoryWeights) ?? fallback

  const simWeightOf = (c: string) => simWeights?.[c] ?? weightOf(c)

  const weighted = (byCat: Map<string, number[]>, wOf: (c: string) => number): number | null => {
    let num = 0
    let den = 0
    for (const [cat, g] of byCat) {
      if (g.length === 0) continue
      const w = wOf(cat)
      num += w * mean(g)
      den += w
    }
    return den > 0 ? num / den : null
  }

  const before = weighted(existingByCat, weightOf)
  const after = weighted(simByCat, simWeightOf)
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
