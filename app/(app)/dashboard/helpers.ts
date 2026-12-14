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
