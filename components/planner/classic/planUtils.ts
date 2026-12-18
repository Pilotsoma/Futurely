import type { PlannerItem } from '../../../lib/api'

/** Shared date, class-colour and study-plan helpers for the Plan screen. */

export const DAY_MS = 86_400_000

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** Calendar-day addition: keeps the time of day, stays correct across DST. */
export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds())
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** Whole calendar days from a to b (negative when b is earlier). */
export function dayDiff(a: Date, b: Date): number {
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
  return Math.round((ub - ua) / DAY_MS)
}

/** Monday of the week that contains d. */
export function mondayOf(d: Date): Date {
  const s = startOfDay(d)
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7))
  return s
}

export function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function fmtClock(d: Date): string {
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

/** "Wed, Dec 2" */
export function fmtShort(d: Date): string {
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

/** "Dec 2" */
export function fmtMonthDay(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function formatRelativeTime(isoString: string | null): string {
  if (!isoString) return 'never'
  const diffMin = Math.floor((Date.now() - new Date(isoString).getTime()) / 60000)
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  return `${Math.floor(diffHr / 24)}d ago`
}

// ── Class colours ───────────────────────────────────────────────────────────

export type ClassKey = 'eng' | 'calc' | 'hist' | 'span' | 'chem' | 'pe'

const CLASS_KEYS: ClassKey[] = ['eng', 'calc', 'hist', 'span', 'chem', 'pe']

// Order matters: "AP English Language" must hit English before the language rule.
const CLASS_RULES: Array<[ClassKey, RegExp]> = [
  ['eng', /english|literature|writing|composition|rhetoric|reading|language arts|\bela\b/i],
  ['calc', /math|calc|algebra|geometry|trig|statistic|\bstats\b|quantitative/i],
  ['span', /spanish|french|german|latin|chinese|japanese|mandarin|italian|\basl\b|\blanguages?\b/i],
  ['hist', /history|social|government|\bgov\b|econom|civics|geography|psychology|sociology|humanit/i],
  ['chem', /chem|bio|physics|science|anatomy|environment|geolog|astronomy/i],
  ['pe', /\bp\.?e\.?\b|physical ed|health|\bart\b|music|band|choir|theat|drama|orchestra/i],
]

/**
 * Real subjects are free text, the design has six class colours. Known subject
 * words map to their colour; anything else gets a stable colour from its name so
 * the same class always looks the same. The class name always sits beside the
 * marker, so colour is never the only signal.
 */
export function classKeyOf(subject: string | null | undefined): ClassKey {
  const s = (subject ?? '').trim()
  if (!s) return 'pe'
  for (const [key, re] of CLASS_RULES) if (re.test(s)) return key
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return CLASS_KEYS[h % CLASS_KEYS.length]
}

export function classLabel(subject: string | null | undefined): string {
  return subject?.trim() || 'No class'
}

// ── Priority ────────────────────────────────────────────────────────────────

export function isHigh(item: PlannerItem): boolean {
  return item.priority?.toUpperCase() === 'HIGH'
}

const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }

export function priorityRank(item: PlannerItem): number {
  return PRIORITY_RANK[item.priority?.toUpperCase() ?? ''] ?? 3
}

/** Calendar order within a day: open tasks first, then done ones, each by due time. */
export function calendarOrder(a: PlannerItem, b: PlannerItem): number {
  if (a.completed !== b.completed) return a.completed ? 1 : -1
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()
}

export function isOverdue(item: PlannerItem, now: Date): boolean {
  return !item.completed && !item.noDueDate && new Date(item.dueDate).getTime() < now.getTime()
}

// ── Study plan ──────────────────────────────────────────────────────────────

export interface StudyPlan {
  overview: string
  days: Array<{
    label: string
    date: string
    sessions: Array<{
      assignmentId: number
      title: string
      subject: string
      dueDate: string
      minutesToSpend: number
      notes: string
    }>
  }>
}

export interface StudyBlock {
  key: string
  day: Date
  /** Minutes after midnight. */
  startMin: number
  endMin: number
  assignmentId: number
  title: string
  subject: string
  dueLabel: string
  notes: string
}

/** Plan days arrive as YYYY-MM-DD; parse as a local day so it never shifts. */
export function parseDay(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : startOfDay(d)
}

export const STUDY_START_MIN = 16 * 60
const STUDY_GAP_MIN = 15
const STUDY_MIN_LEN = 30
const STUDY_MAX_LEN = 180

// ponytail: the study plan API returns minutes per session but no start times,
// so every day is stacked from 4:00 PM with a 15 minute gap. Replace with real
// times when the backend schedules blocks.
export function layoutStudyPlan(plan: StudyPlan): StudyBlock[] {
  const out: StudyBlock[] = []
  for (const day of plan.days) {
    const date = parseDay(day.date)
    if (!date) continue
    let cursor = STUDY_START_MIN
    day.sessions.forEach((s, i) => {
      const len = Math.min(STUDY_MAX_LEN, Math.max(STUDY_MIN_LEN, Math.round(s.minutesToSpend) || STUDY_MIN_LEN))
      out.push({
        key: `${toYmd(date)}-${s.assignmentId}-${i}`,
        day: date,
        startMin: cursor,
        endMin: cursor + len,
        assignmentId: s.assignmentId,
        title: s.title,
        subject: s.subject,
        dueLabel: s.dueDate,
        notes: s.notes,
      })
      cursor += len + STUDY_GAP_MIN
    })
  }
  return out
}

function h12(min: number): { h: number; m: number; pm: boolean } {
  const h24 = Math.floor(min / 60) % 24
  return { h: h24 % 12 === 0 ? 12 : h24 % 12, m: min % 60, pm: h24 >= 12 }
}

/** "4 to 5:30" for the compact block label. */
export function fmtMinRange(start: number, end: number): string {
  const f = (min: number) => {
    const t = h12(min)
    return t.m ? `${t.h}:${String(t.m).padStart(2, '0')}` : `${t.h}`
  }
  return `${f(start)} to ${f(end)}`
}

/** "7:00 to 8:00 PM" for lists and popovers. */
export function fmtMinSpan(start: number, end: number): string {
  const a = h12(start)
  const b = h12(end)
  const clock = (t: { h: number; m: number }) => `${t.h}:${String(t.m).padStart(2, '0')}`
  const left = a.pm === b.pm ? clock(a) : `${clock(a)} ${a.pm ? 'PM' : 'AM'}`
  return `${left} to ${clock(b)} ${b.pm ? 'PM' : 'AM'}`
}

export function fmtHoursMinutes(totalMin: number): string {
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  const hs = h ? `${h} hour${h === 1 ? '' : 's'}` : ''
  const ms = m ? `${m} minute${m === 1 ? '' : 's'}` : ''
  return [hs, ms].filter(Boolean).join(' ') || '0 minutes'
}
