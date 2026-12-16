import type { StudentData } from '@/lib/api'
import { isEvening, NIGHT_START_HOUR } from '@/lib/theme'

/** Pure helpers for the Today screen: class colours, short names, date and minute labels. */

export type Assignment = StudentData['assignments'][number]
export type ClassKey = 'eng' | 'calc' | 'hist' | 'span' | 'chem' | 'pe'

const CLASS_KEYS: ClassKey[] = ['eng', 'calc', 'hist', 'span', 'chem', 'pe']

// The mock gives six class colours. Real schedules have arbitrary names, so map by
// subject keyword and fall back to a stable hash of the name (same class, same colour).
const RULES: Array<[ClassKey, RegExp]> = [
  ['eng', /engl|literat|writing|composition|journalis|rhetoric|language arts|\bela\b/i],
  ['calc', /math|calc|algebra|geometr|trig|statist/i],
  ['hist', /histor|social|govern|econom|geograph|civics|psycholog|sociolog/i],
  ['span', /spanish|french|german|latin|chinese|mandarin|japanese|italian|arabic|korean|russian|\basl\b|world lang/i],
  ['chem', /chem|biolog|physics|scien|anatom|environment|geolog|astronom|computer/i],
  ['pe', /physical ed|\bpe\b|health|athlet|\bart\b|music|band|choir|orchestra|drama|theat/i],
]

export function classKey(name: string): ClassKey {
  for (const [key, re] of RULES) if (re.test(name)) return key
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return CLASS_KEYS[h % CLASS_KEYS.length]
}

export const classVar = (name: string): string => `var(--c-${classKey(name)})`

/** "AP English Language" to "English", "Physical Education" to "PE". */
export function shortClass(name: string): string {
  const n = name.replace(/^(ap|ib|pre-ap|honors?|dual|advanced|regular|college prep)\s+/i, '').trim()
  if (/^physical ed/i.test(n)) return 'PE'
  const words = n.split(/\s+/)
  if (words.length > 1 && (words[0].includes('.') || words[0].length <= 2)) return `${words[0]} ${words[1]}`
  return words[0] || name
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
}

/** "11:59 PM", or '' for an all-day (midnight) due time. */
export function timeLabel(d: Date): string {
  if (d.getHours() === 0 && d.getMinutes() === 0) return ''
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function dayHeading(d: Date): string {
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
}

/** Short relative label: tonight, today, tomorrow, Fri, Dec 14. */
export function dueWord(d: Date, now: Date): string {
  const diff = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / 86_400_000)
  if (diff === 0) return d.getHours() >= 17 ? 'tonight' : 'today'
  if (diff === 1) return 'tomorrow'
  if (diff > 1 && diff < 7) return d.toLocaleDateString('en-US', { weekday: 'short' })
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function minutesLabel(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }
export const priorityRank = (p?: string | null): number => PRIORITY_RANK[(p ?? '').toUpperCase()] ?? 3

/**
 * The dashboard's greeting: "Good morning", "Good afternoon", "Good evening" (5–9 PM), then "Rest well"
 * (9 PM–6 AM). Evening and night together cover exactly the hours the Auto theme is Navy (5 PM to
 * 6 AM), so the greeting and the theme always agree.
 */
export function greeting(now: Date): string {
  if (isEvening(now)) {
    const h = now.getHours()
    return h >= NIGHT_START_HOUR || h < 12 ? 'Rest well' : 'Good evening'
  }
  return now.getHours() < 12 ? 'Good morning' : 'Good afternoon'
}

export function firstNameOf(name: string | null | undefined): string {
  if (!name) return 'Student'
  const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '')
  if (name.includes(',')) {
    const rest = name.split(',')[1]?.trim() ?? ''
    return cap(rest.split(' ')[0]) || 'Student'
  }
  return cap(name.split(' ')[0]) || 'Student'
}

export const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

export function sameClass(a: string, b: string): boolean {
  const x = normName(a)
  const y = normName(b)
  return x.length > 0 && y.length > 0 && (x === y || x.includes(y) || y.includes(x))
}

export const STREAK_MILESTONES: Array<{ days: number; tag: string }> = [
  { days: 3, tag: 'Early Bird' },
  { days: 7, tag: 'Novice' },
  { days: 14, tag: 'Pro' },
  { days: 30, tag: 'Veteran' },
  { days: 50, tag: 'Legend' },
  { days: 100, tag: 'GOAT' },
]

export function streakEncouragement(days: number): string {
  if (days <= 0) return 'Start your streak today.'
  if (days === 1) return 'Nice start. Come back tomorrow to keep it going.'
  if (days < 7) return 'Way to go. Keep logging in to build your streak.'
  if (days < 14) return "You're on a roll. Keep it up."
  if (days < 30) return "Great consistency. Don't break the chain now."
  if (days < 100) return 'Impressive dedication. Keep showing up.'
  return "Legendary streak. You're unstoppable."
}

export const STREAK_SEGMENTS = 14

export interface StreakBar {
  segments: number
  filled: number
  /** 1-based segments drawn taller: the milestone ticks. */
  marks: Set<number>
  left: string
  right: string
  target: { days: number; tag: string }
}

/**
 * The bar always runs from zero to a target milestone in 14 segments (7 and 14 are the
 * ticks when the target is Pro, as in the mock). `target` defaults to the next milestone,
 * or the last one once every milestone is reached.
 */
export function streakBar(streak: number, target?: { days: number; tag: string }): StreakBar {
  const next = STREAK_MILESTONES.find(m => m.days > streak)
  const t = target ?? next ?? STREAK_MILESTONES[STREAK_MILESTONES.length - 1]
  const prev = [...STREAK_MILESTONES].reverse().find(m => m.days < t.days) ?? null
  const filled = Math.min(STREAK_SEGMENTS, Math.max(streak > 0 ? 1 : 0, Math.round((streak / t.days) * STREAK_SEGMENTS)))
  const marks = new Set<number>([STREAK_SEGMENTS])
  if (prev) marks.add(Math.max(1, Math.round((prev.days / t.days) * STREAK_SEGMENTS)))
  return {
    segments: STREAK_SEGMENTS,
    filled,
    marks,
    left: prev ? `${prev.tag}, ${prev.days}` : '',
    right: `${t.tag}, ${t.days}`,
    target: t,
  }
}

export interface BriefingInput {
  /** Open tasks due today, in "do this first" order (the first one leads the sentence). */
  dueToday: Assignment[]
  /** Open tasks past due. */
  overdue: Assignment[]
  /** Open tasks due in the next six days, not counting today. */
  restOfWeek: number
  /** Days until the semester ends (getSemester().daysLeft). */
  semesterDaysLeft: number
  now: Date
}

/** Within this many days the briefing mentions the end of the semester. */
export const SEMESTER_END_NOTICE_DAYS = 14

const things = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'}`

/**
 * Today's one-line briefing, from simple rules (no AI). A short lead, then at most two clauses:
 *   "3 things due today, starting with Essay 3 outline."
 *   "Essay 3 outline is due today at 3:30 PM."
 *   "Nothing due today. 2 things from yesterday are still open, and the semester ends in 5 days."
 *   "Nothing due today. 3 things are due later this week."
 *   "All clear this week. The semester ends in 5 days."
 */
export function briefing({ dueToday, overdue, restOfWeek, semesterDaysLeft, now }: BriefingInput): string {
  const d = semesterDaysLeft
  const semEnd = d > 0 && d <= SEMESTER_END_NOTICE_DAYS
    ? `the semester ends ${d === 1 ? 'tomorrow' : `in ${d} days`}`
    : ''

  if (dueToday.length === 1) {
    const t = timeLabel(new Date(dueToday[0].dueDate))
    return `${dueToday[0].title} is due today${t ? ` at ${t}` : ''}.`
  }
  if (dueToday.length > 1) return `${things(dueToday.length)} due today, starting with ${dueToday[0].title}.`

  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  if (overdue.length > 0) {
    const yesterday = addDays(startOfDay(now), -1)
    const when = overdue.every(a => sameDay(new Date(a.dueDate), yesterday)) ? 'from yesterday' : 'from earlier'
    const open = `${things(overdue.length)} ${when} ${overdue.length === 1 ? 'is' : 'are'} still open`
    return `Nothing due today. ${cap(open)}${semEnd ? `, and ${semEnd}` : ''}.`
  }
  if (restOfWeek > 0) {
    const later = `${things(restOfWeek)} ${restOfWeek === 1 ? 'is' : 'are'} due later this week`
    return `Nothing due today. ${cap(later)}${semEnd ? `, and ${semEnd}` : ''}.`
  }
  return `All clear this week.${semEnd ? ` ${cap(semEnd)}.` : ''}`
}

// ── Class names ──────────────────────────────────────────────────────────────

/**
 * Known portal course codes (from the student's own schedule) and the names to show.
 * Matched against the name once the section code, period and trailing section letter are gone.
 */
const KNOWN_CLASSES: Array<[RegExp, string]> = [
  [/^APCALCAB\b/, 'AP Calculus AB'],
  [/^APMACECO\b/, 'AP Macroeconomics'],
  [/^APENVIR\b/, 'AP Environmental Science'],
  [/^SS RESEARCH METHODS KAP\b/, 'Research Methods'],
  [/^WELLNESS PURSUIT\b/, 'Wellness'],
  [/^NETWORKING II\b/, 'Networking II'],
  [/^STUDY HALL \(ONLINE\)/, 'Study Hall'],
  [/^ENG 4 \(DUAL CR/, 'English 4 (Dual Credit)'],
]

/**
 * Course names whose last letter is part of the name, not a section: never stripped.
 * ("PHYSICS C", "CALCULUS AB", "CHEMISTRY A" as a level name.)
 */
const KEEPS_LAST_LETTER: RegExp[] = [
  /\bPHYSICS C$/,
  /\bCALC(ULUS)? (AB|BC)$/,
  /\bCHEMISTRY [AB]$/,
]

/** Words the title-case fallback leaves in capitals. */
const KEEP_UPPER = /^(AP|IB|II|III|IV|VI|VII|VIII|PE|ELA|ESL|CTE|JROTC|AVID|US|UIL|AB|BC)$/

export interface CleanClass {
  /** "AP Calculus AB" */
  name: string
  /** "13", from "0277A - 13 APCALCAB A"; null when the raw name has no period. */
  period: string | null
}

/**
 * A school portal class name as a person would say it:
 *   "0277A - 13 APCALCAB A" → { name: "AP Calculus AB", period: "13" }
 *   "0332 - 19 APMACECO"    → { name: "AP Macroeconomics", period: "19" }
 *   "APCALCAB A" (a task's subject) → { name: "AP Calculus AB", period: null }
 * Known codes come from KNOWN_CLASSES. Anything else: strip the section code and the period,
 * then title-case. A final " A" or " B" is a section or semester marker only when the name had a
 * section code ("0500 - 3 CHEMISTRY HON B" → "Chemistry Hon"), and never for the names in
 * KEEPS_LAST_LETTER ("PHYSICS C" → "Physics C"). Tests: helpers.test.ts.
 * Names already in mixed case (typed by a person) only lose the code and period.
 */
export function cleanClass(raw: string | null | undefined): CleanClass {
  let s = (raw ?? '').replace(/\s+/g, ' ').trim()
  let period: string | null = null
  // "0277A - 13 APCALCAB A", "0277A - 13 — APCALCAB A": section code, period, optional dash.
  const m = /^[0-9A-Z]{3,8}\s*-\s*(\d{1,2})\s*(?:[-\u2013\u2014]\s*)?(.+)$/.exec(s)
  let hadCode = false
  if (m) { period = m[1]; s = m[2].trim(); hadCode = true }
  else {
    const noCode = s.replace(/^[0-9][0-9A-Z]{2,7}\s*[-\u2013\u2014]\s*/, '')
    hadCode = noCode !== s
    s = noCode
  }
  if (!s) return { name: (raw ?? '').trim(), period }
  if (/[a-z]/.test(s)) return { name: s, period }

  const upper = s.toUpperCase()
  for (const [re, name] of KNOWN_CLASSES) if (re.test(upper)) return { name, period }

  const isMarker = hadCode && / [AB]$/.test(upper) && !KEEPS_LAST_LETTER.some(re => re.test(upper))
  let base = isMarker ? s.slice(0, -2) : s
  // "ENGLISH I PRE-AP", "PRE AP BIOLOGY", "PREAP CHEM": the level leads, as "AP Chemistry" does.
  const PRE_AP = /(^| )PRE[ -]?AP(?= |$)/
  const preAp = PRE_AP.test(base)
  if (preAp) base = base.replace(PRE_AP, ' ').replace(/\s+/g, ' ').trim()
  const titled = base
    .split(' ')
    .filter(Boolean)
    .map(w => (KEEP_UPPER.test(w) ? w : w.toLowerCase().replace(/(^|[(\-/])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())))
    .join(' ')
  const name = preAp ? (titled ? `Pre-AP ${titled}` : 'Pre-AP') : titled
  return { name, period }
}

/**
 * A class name to show: exactly as the school portal (HAC) gives it, only extra spaces collapsed.
 * Names are not shortened or renamed anywhere in the app (cleanClass is kept for its period).
 */
export const className = (raw: string | null | undefined): string => (raw ?? '').replace(/\s+/g, ' ').trim()
