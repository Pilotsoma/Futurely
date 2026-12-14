// Math and saved inputs for the grade calculators on the school site
// (myfuturely.app), where Grades holds calculators instead of school portal
// data. The GPA scale is the app's own one, in gpa-math.ts.

import { isRecord, readSaved, strField } from '@/lib/savedState'
import { GRADE_POINTS, LEVELS, avgToLetter, type CourseLevel } from './gpa-math'

/** Highest score a single grade may have: extra credit can take it past 100. */
const MAX_PERCENT = 150

/** Grade letter for a percent, on the A at 90, B at 80 cutoffs the app uses. */
export const letterFor = avgToLetter

/** One decimal, dropping a trailing ".0". */
export function fmt1(n: number): string {
  const r = Math.round(n * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

/** A plain number in range, or null. */
export function numberIn(text: string, min: number, max: number): number | null {
  const t = text.trim().replace(/%$/, '')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n >= min && n <= max ? n : null
}

/** "92" or "42/50" as a percent, or null. */
function onePercent(token: string): number | null {
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(token)
  if (frac) {
    const total = Number(frac[2])
    if (total <= 0) return null
    const pct = (Number(frac[1]) / total) * 100
    return pct <= MAX_PERCENT ? pct : null
  }
  return numberIn(token, 0, MAX_PERCENT)
}

/**
 * The grades typed into one box, as percents: "92", "92, 85, 40/50" or
 * "92 85". Null when any of them can't be read, [] when the box is empty.
 */
export function parseGrades(text: string): number[] | null {
  // "42 / 50" is one grade: close up the spaces around a slash before splitting.
  const tokens = text.replace(/\s*\/\s*/g, '/').split(/[,;\s]+/).map(t => t.replace(/%$/, '')).filter(Boolean)
  const out: number[] = []
  for (const t of tokens) {
    const p = onePercent(t)
    if (p === null) return null
    out.push(p)
  }
  return out
}

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length

// ── Weighted average ─────────────────────────────────────────────────────────

export interface CategoryRow {
  name: string
  /** Percent of the class grade, as typed. */
  weight: string
  /** One grade or several, as typed. */
  grades: string
}

export interface WeightedResult {
  /** Null until at least one category has both a weight and a grade. */
  average: number | null
  /** Sum of the weights of the categories that count. */
  weightCounted: number
  /** Sum of every valid weight typed in. */
  weightTotal: number
  /** Index of each row whose weight or grades can't be read. */
  badRows: number[]
}

/**
 * Class average from category weights. Categories without grades yet sit out,
 * and the rest are scaled to fill 100%, the way most gradebooks do it.
 */
export function weightedAverage(rows: CategoryRow[]): WeightedResult {
  let num = 0
  let den = 0
  let total = 0
  const badRows: number[] = []
  rows.forEach((r, i) => {
    const weight = r.weight.trim() ? numberIn(r.weight, 0, 100) : null
    const grades = parseGrades(r.grades)
    if ((r.weight.trim() && weight === null) || grades === null) { badRows.push(i); return }
    if (weight === null) return
    total += weight
    if (grades.length === 0 || weight === 0) return
    num += weight * mean(grades)
    den += weight
  })
  return { average: den > 0 ? num / den : null, weightCounted: den, weightTotal: total, badRows }
}

export const DEFAULT_CATEGORIES: CategoryRow[] = [
  { name: 'Daily', weight: '10', grades: '' },
  { name: 'Minor', weight: '30', grades: '' },
  { name: 'Major', weight: '60', grades: '' },
]

export function parseCategoryRows(raw: unknown): CategoryRow[] | null {
  if (!Array.isArray(raw)) return null
  const rows = raw.filter(isRecord).map(r => ({ name: strField(r, 'name'), weight: strField(r, 'weight'), grades: strField(r, 'grades') }))
  return rows.length > 0 ? rows : null
}

// ── GPA ──────────────────────────────────────────────────────────────────────

export interface GpaRow {
  name: string
  level: CourseLevel
  /** A percent ("93") or a letter ("A", "B+"), as typed. */
  grade: string
}

export interface PastGpa {
  weighted: string
  unweighted: string
  /** How many classes the GPA so far covers. */
  classes: string
}

export const EMPTY_PAST: PastGpa = { weighted: '', unweighted: '', classes: '' }

export const DEFAULT_GPA_ROWS: GpaRow[] = Array.from({ length: 4 }, () => ({ name: '', level: 'Regular' as CourseLevel, grade: '' }))

/** The letter for a typed grade: "A-" and "b+" count as A and B. Null when it can't be read. */
export function gradeLetter(text: string): string | null {
  const t = text.trim().toUpperCase()
  if (!t) return null
  const letter = /^([ABCDF])[+-]?$/.exec(t)
  if (letter) return letter[1]
  const pct = numberIn(t, 0, MAX_PERCENT)
  return pct === null ? null : avgToLetter(pct)
}

export interface GpaResult {
  weighted: number | null
  unweighted: number | null
  /** Classes counted from the list (not the GPA so far). */
  counted: number
  badRows: number[]
  /** True when the GPA so far was typed in and used. */
  usedPast: boolean
  pastError: string | null
}

/**
 * Weighted and unweighted GPA: every class counts the same, at the app's scale
 * (gpa-math.ts). With a GPA so far, the classes are added on top of it:
 * (gpa so far x classes so far + points) / (classes so far + classes).
 */
export function gpaFromRows(rows: GpaRow[], past: PastGpa = EMPTY_PAST): GpaResult {
  let wSum = 0
  let uSum = 0
  let n = 0
  const badRows: number[] = []
  rows.forEach((r, i) => {
    if (!r.grade.trim()) return
    const letter = gradeLetter(r.grade)
    if (letter === null) { badRows.push(i); return }
    wSum += GRADE_POINTS[r.level][letter] ?? 0
    uSum += GRADE_POINTS.Regular[letter] ?? 0
    n++
  })

  const pastAny = past.weighted.trim() || past.unweighted.trim() || past.classes.trim()
  const pastW = numberIn(past.weighted, 0, 6)
  const pastU = numberIn(past.unweighted, 0, 4)
  const pastN = numberIn(past.classes, 1, 200)
  let pastError: string | null = null
  if (pastAny) {
    if (past.weighted.trim() && pastW === null) pastError = 'Weighted GPA so far should be from 0 to 6.'
    else if (past.unweighted.trim() && pastU === null) pastError = 'Unweighted GPA so far should be from 0 to 4.'
    else if (pastN === null || !Number.isInteger(pastN)) pastError = 'Add how many classes your GPA so far covers.'
    else if (pastW === null && pastU === null) pastError = 'Add your weighted or unweighted GPA so far.'
  }
  const usePast = pastAny && pastError === null && pastN !== null

  const combine = (sum: number, base: number | null): number | null => {
    if (usePast && base !== null && pastN !== null) return (base * pastN + sum) / (pastN + n)
    return n > 0 ? sum / n : null
  }
  return {
    weighted: combine(wSum, pastW),
    unweighted: combine(uSum, pastU),
    counted: n,
    badRows,
    usedPast: Boolean(usePast),
    pastError,
  }
}

export function parseGpaRows(raw: unknown): GpaRow[] | null {
  if (!Array.isArray(raw)) return null
  const rows = raw.filter(isRecord).map(r => {
    const level = strField(r, 'level')
    return {
      name: strField(r, 'name'),
      level: (LEVELS as string[]).includes(level) ? level as CourseLevel : 'Regular' as CourseLevel,
      grade: strField(r, 'grade'),
    }
  })
  return rows.length > 0 ? rows : null
}

export function parsePastGpa(raw: unknown): PastGpa | null {
  if (!isRecord(raw)) return null
  return { weighted: strField(raw, 'weighted'), unweighted: strField(raw, 'unweighted'), classes: strField(raw, 'classes') }
}

export const GPA_ROWS_KEY = 'gpa-calc-rows'

/** Class names typed into the GPA calculator, for Plan's class list on the school site. */
export function savedClassNames(): string[] {
  const rows = readSaved(GPA_ROWS_KEY, parseGpaRows) ?? []
  return rows.map(r => r.name.trim()).filter(Boolean)
}

// ── Final exam ───────────────────────────────────────────────────────────────

export interface FinalInputs {
  current: string
  /** Percent of the final grade the exam is worth. */
  weight: string
  target: string
}

export const DEFAULT_FINAL: FinalInputs = { current: '', weight: '20', target: '90' }

export function parseFinalInputs(raw: unknown): FinalInputs | null {
  if (!isRecord(raw)) return null
  return { current: strField(raw, 'current'), weight: strField(raw, 'weight'), target: strField(raw, 'target') }
}

/** Score needed on the final to finish at `target`. */
export function finalNeeded(current: number, weightPct: number, target: number): number {
  const w = weightPct / 100
  return (target - current * (1 - w)) / w
}

/** Final grade with `score` on the final. */
export function gradeWithFinal(current: number, weightPct: number, score: number): number {
  const w = weightPct / 100
  return current * (1 - w) + score * w
}
