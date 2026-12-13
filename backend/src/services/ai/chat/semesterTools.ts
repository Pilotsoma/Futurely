// Semester grades and the "what do I need on the final" calculator.
//
// The calculator is plain arithmetic in code: the model passes the numbers
// and the weights the student gave, and repeats the result. It never does
// grade math itself (it got it wrong when it tried).

import { demoClasswork, demoTranscript, DEMO_GRADING_PERIODS, DEMO_CURRENT_GRADING_PERIOD } from '../../../integrations/grades/demoGradesData'
import { getCurrentGrades, getGradesPeriod, getReportCardTool, type ToolContext } from './toolImplementations'
import { readHacCache, HAC_CACHE_TTL_MS } from '../../../lib/hacCache'
import { liveTranscript } from '../../../lib/hacLiveFetch'

// ── calculate_final_needed ───────────────────────────────────────────────────

export interface FinalNeededInput {
  sixWeeksGrades: number[]
  targetAverage: number
  examWeightPercent: number
  /** Weight of each six weeks, in percent. Default: the rest split equally. */
  sixWeeksWeightsPercent?: number[]
  maxExamScore?: number
}

export type FinalNeededResult =
  | { status: 'needed'; neededScore: number; formula: string; steps: string[] }
  | { status: 'impossible'; neededScore: number; bestPossibleAverage: number; formula: string; steps: string[] }
  | { status: 'guaranteed'; averageWithZeroOnFinal: number; formula: string; steps: string[] }
  | { status: 'invalid'; reason: string }

const round2 = (n: number) => Math.round(n * 100) / 100
const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th']

export function calculateFinalNeeded(input: FinalNeededInput): FinalNeededResult {
  const { sixWeeksGrades: grades, targetAverage: target, examWeightPercent: examW } = input
  const maxExam = input.maxExamScore ?? 100

  if (!Array.isArray(grades) || grades.length < 1 || grades.length > 6 || grades.some(g => typeof g !== 'number' || !Number.isFinite(g) || g < 0 || g > 120)) {
    return { status: 'invalid', reason: 'sixWeeksGrades must be 1–6 numbers between 0 and 120.' }
  }
  if (!Number.isFinite(target) || target < 0 || target > 100) return { status: 'invalid', reason: 'targetAverage must be between 0 and 100.' }
  if (!Number.isFinite(examW) || examW <= 0 || examW >= 100) return { status: 'invalid', reason: 'examWeightPercent must be between 0 and 100 (exclusive). Ask the student for it.' }

  let weights = input.sixWeeksWeightsPercent
  if (weights) {
    if (weights.length !== grades.length || weights.some(w => !Number.isFinite(w) || w < 0)) {
      return { status: 'invalid', reason: 'sixWeeksWeightsPercent must have one non-negative weight per six-weeks grade.' }
    }
    const total = weights.reduce((a, b) => a + b, 0) + examW
    if (Math.abs(total - 100) > 0.05) return { status: 'invalid', reason: `Weights add up to ${round2(total)}%, not 100%.` }
  } else {
    weights = grades.map(() => (100 - examW) / grades.length)
  }

  // Trim floating-point noise (68.00000000001) so rounding up can't turn an
  // exact 68 into 68.01.
  const clean = (n: number) => Math.round(n * 1e6) / 1e6
  const fromSixWeeks = clean(grades.reduce((sum, g, i) => sum + (weights![i] / 100) * g, 0))
  const needed = clean((target - fromSixWeeks) / (examW / 100))
  const formula =
    'Semester average = ' +
    grades.map((g, i) => `${round2(weights![i])}% × ${ORDINALS[i]} six weeks (${g})`).join(' + ') +
    ` + ${round2(examW)}% × final exam`

  // The working, in words a student can check on paper.
  const equalSplit = !input.sixWeeksWeightsPercent
  const steps = [
    equalSplit
      ? `Each six weeks counts (100% − ${round2(examW)}%) ÷ ${grades.length} = ${round2(weights[0])}%.`
      : `The six weeks count ${weights.map(w => `${round2(w)}%`).join(', ')}.`,
    equalSplit
      ? `Six weeks part: (${grades.join(' + ')}) × ${round2(100 - examW)}% ÷ ${grades.length} = ${round2(fromSixWeeks)}.`
      : `Six weeks part: ${grades.map((g, i) => `${round2(weights![i])}% × ${g}`).join(' + ')} = ${round2(fromSixWeeks)}.`,
    `Needed on the final: (${round2(target)} − ${round2(fromSixWeeks)}) ÷ ${round2(examW / 100)} = ${round2(needed)}.`,
  ]

  if (needed <= 0) {
    steps.push(`That is 0 or less, so even a 0 on the final gives ${round2(fromSixWeeks)}, which reaches ${round2(target)}.`)
    return { status: 'guaranteed', averageWithZeroOnFinal: round2(fromSixWeeks), formula, steps }
  }
  const neededScore = Math.ceil(needed * 100) / 100
  if (needed > maxExam) {
    const best = round2(fromSixWeeks + (examW / 100) * maxExam)
    steps.push(`That is more than ${maxExam}, so ${round2(target)} can't be reached. A ${maxExam} on the final gives ${best}.`)
    return { status: 'impossible', neededScore, bestPossibleAverage: best, formula, steps }
  }
  if (neededScore !== round2(needed)) steps[2] = steps[2].replace(/\.$/, `…, rounded up to ${neededScore}.`)
  return { status: 'needed', neededScore, formula, steps }
}

// ── get_semester_grades ──────────────────────────────────────────────────────

interface SemesterClass {
  name: string
  sixWeeks: Array<{ period: string; grade: number | null; status: 'posted' | 'classworkAverage' | 'inProgress' | 'notStarted' | 'missing' }>
  exam: number | null
  semesterAverage: number | null
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : null
}
const periodNumber = (name: string | undefined): number | null => {
  const m = /^(\d)/.exec((name ?? '').trim())
  return m ? Number(m[1]) : null
}

export async function getSemesterGrades(ctx: ToolContext, semester: number): Promise<unknown> {
  if (semester !== 1 && semester !== 2) return { available: false, reason: 'semester must be 1 or 2' }
  const periodNames = ORDINALS.slice((semester - 1) * 3, semester * 3).map(o => `${o} Six Weeks`)

  if (ctx.isDemoAccount) {
    const currentIdx = DEMO_GRADING_PERIODS.indexOf(DEMO_CURRENT_GRADING_PERIOD)
    const byPeriod = periodNames.map(p => demoClasswork(p))
    const classes: SemesterClass[] = byPeriod[0].classes.map((c, ci) => ({
      name: c.name,
      sixWeeks: periodNames.map((p, pi) => {
        const future = DEMO_GRADING_PERIODS.indexOf(p) > currentIdx
        const status = future ? 'notStarted' as const : p === DEMO_CURRENT_GRADING_PERIOD ? 'inProgress' as const : 'posted' as const
        return { period: p, grade: future ? null : num(byPeriod[pi].classes[ci]?.average), status }
      }),
      exam: null,
      semesterAverage: null,
    }))
    return { semester, currentPeriod: DEMO_CURRENT_GRADING_PERIOD, classes, note: 'Exam and semester average are blank until posted.' }
  }

  const report = await getReportCardTool(ctx) as { courses?: Array<Record<string, string>>; available?: false } | null
  if (!report || !Array.isArray(report.courses)) return report ?? { available: false, reason: 'no_report_card' }

  const current = await getCurrentGrades(ctx) as { classes?: Array<{ name?: string; average?: unknown }>; currentPeriod?: string; availablePeriods?: string[] } | null
  const currentNo = periodNumber(current?.currentPeriod)
  const base = (semester - 1) * 3

  // A six weeks that has ended but isn't on the report card yet (HAC posts
  // report cards late) is filled from that period's classwork average. The
  // current six weeks is filled from the running average, marked in progress.
  const averagesFor = async (n: number): Promise<Map<string, number | null> | null> => {
    if (n === currentNo) return byClass(current?.classes)
    const name = (current?.availablePeriods ?? []).find(p => periodNumber(p) === n && /^\d/.test(p.trim()))
    if (!name) return null
    const data = await getGradesPeriod(ctx, name) as { classes?: Array<{ name?: string; average?: unknown }> } | null
    return data && Array.isArray(data.classes) ? byClass(data.classes) : null
  }
  const needed = [1, 2, 3].map(i => base + i).filter(n => currentNo !== null && n <= currentNo)
  const fills = new Map(await Promise.all(needed.map(async n => [n, await averagesFor(n)] as const)))

  const classes: SemesterClass[] = report.courses.map(c => ({
    name: c.name,
    sixWeeks: [1, 2, 3].map(i => {
      const n = base + i
      const posted = num(c[`sixWeeks${n}`])
      if (posted !== null) return { period: periodNames[i - 1], grade: posted, status: 'posted' as const }
      if (currentNo !== null && n > currentNo) return { period: periodNames[i - 1], grade: null, status: 'notStarted' as const }
      const fromClasswork = fills.get(n)?.get(classKey(c.name)) ?? null
      if (fromClasswork === null) return { period: periodNames[i - 1], grade: null, status: 'missing' as const }
      return { period: periodNames[i - 1], grade: fromClasswork, status: n === currentNo ? 'inProgress' as const : 'classworkAverage' as const }
    }),
    exam: num(c[`exam${semester}`]),
    semesterAverage: num(c[`semester${semester}`]),
  }))
  return {
    semester,
    currentPeriod: current?.currentPeriod ?? null,
    classes,
    note:
      'status: posted = on the report card; classworkAverage = the period average from the classwork page (not posted to the report card yet); ' +
      'inProgress = the current six weeks so far; notStarted = in the future; missing = could not be found. ' +
      'Pass every grade that is not notStarted to calculate_final_needed. If any six weeks is missing, say which one and do not calculate.',
  }
}

/** Class names differ between HAC pages ("0277A - 13 — APCALCAB A" vs "0277A - 13   APCALCAB A"). */
export function classKey(name: string | undefined): string {
  return (name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}
function byClass(classes: Array<{ name?: string; average?: unknown }> | undefined): Map<string, number | null> {
  return new Map((classes ?? []).map(c => [classKey(c.name), num(c.average)]))
}

// ── get_gpa_by_year ──────────────────────────────────────────────────────────
//
// The school portal reports one cumulative GPA, not a GPA per year, so this
// gives the cumulative GPA as reported plus each year's credit-weighted
// average course grade (numeric grades only). It does not invent per-year GPAs.

type TranscriptData = {
  semesters?: Array<{ year: string; semester?: string; courses?: Array<{ grade?: string; credits?: string }> }>
  weightedGPA?: string
  unweightedGPA?: string
  cumulativeGPA?: string
}

export function summarizeGpaByYear(t: TranscriptData) {
  const byYear = new Map<string, { points: number; credits: number; courses: number; notNumeric: number }>()
  for (const sem of t.semesters ?? []) {
    const y = byYear.get(sem.year) ?? { points: 0, credits: 0, courses: 0, notNumeric: 0 }
    for (const c of sem.courses ?? []) {
      y.courses++
      const g = num(c.grade)
      const cr = num(c.credits) ?? 0
      if (g === null || cr <= 0) { y.notNumeric++; continue }
      y.points += g * cr
      y.credits += cr
    }
    byYear.set(sem.year, y)
  }
  const years = [...byYear.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year, y]) => ({
      year,
      averageCourseGrade: y.credits > 0 ? round2(y.points / y.credits) : null,
      courses: y.courses,
      ...(y.notNumeric ? { coursesWithoutNumericGrade: y.notNumeric } : {}),
    }))
  return {
    cumulative: {
      weightedGpa: num(t.weightedGPA),
      unweightedGpa: num(t.unweightedGPA),
      gpa: num(t.cumulativeGPA),
    },
    years,
    note:
      'The school portal reports only a cumulative GPA, not a GPA for each year. ' +
      'averageCourseGrade is the credit-weighted average of that year\'s numeric course grades, not a GPA. ' +
      'Only describe a change between years if these numbers show it.',
  }
}

export async function getGpaByYear(ctx: ToolContext): Promise<unknown> {
  if (ctx.isDemoAccount) return summarizeGpaByYear(demoTranscript())
  const cached = await readHacCache(ctx.userId, 'transcript', HAC_CACHE_TTL_MS['transcript'] ?? 24 * 60 * 60 * 1000)
  if (cached !== null) return summarizeGpaByYear(cached as TranscriptData)
  const live = await liveTranscript(ctx.userId)
  if (!live.ok) return { available: false, reason: live.reason }
  return summarizeGpaByYear(live.data as TranscriptData)
}
