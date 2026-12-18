'use client'

import React from 'react'
import Link from 'next/link'
import { WarnIcon7, ChevIcon7 } from '@/components/v7/icons'

// ── Class marker colour ──────────────────────────────────────────────────────
// ponytail: the portal has no subject field, so the six marker hues are picked
// from the course title. Anything unrecognised gets the neutral grey.
export type ClassKey = 'eng' | 'calc' | 'hist' | 'span' | 'chem' | 'pe'

export function classKey(name: string): ClassKey {
  const n = (name ?? '').toUpperCase()
  if (/SPANISH|FRENCH|GERMAN|LATIN|CHINESE|MANDARIN|JAPANESE|ITALIAN|ARABIC|RUSSIAN|KOREAN|\bASL\b|WORLD LANG/.test(n)) return 'span'
  if (/PHYSICAL ED|\bP\.?E\.?\b|HEALTH|ATHLET|FITNESS|WEIGHT TRAIN|BAND\b|ORCHESTRA|CHOIR|MUSIC|THEATER|THEATRE|DRAMA|\bART\b|DANCE|SPORT/.test(n)) return 'pe'
  if (/\bENG\b|ENGLISH|LANG\b|LANGUAGE|LITERATURE|COMPOSITION|READING|WRITING|RHETORIC|JOURNALISM|SPEECH|DEBATE|\bELA\b/.test(n)) return 'eng'
  if (/HISTORY|GOVERNMENT|GOVT|ECONOMIC|GEOGRAPHY|SOCIAL|CIVICS|PSYCH|SOCIOLOGY|POLITICAL/.test(n)) return 'hist'
  if (/CHEM|PHYSICS|BIOLOGY|\bBIO\b|SCIENCE|ANATOMY|ENVIRON|ASTRONOMY|GEOLOGY|FORENSIC/.test(n)) return 'chem'
  if (/MATH|CALC|ALGEBRA|GEOMETRY|TRIG|STAT|FINANCIAL|COMPUTER|CODING|PROGRAMMING|ENGINEERING/.test(n)) return 'calc'
  return 'pe'
}

export function Mk({ name }: { name: string }) {
  return <span className={`t7-mk ${classKey(name)}`} aria-hidden="true" />
}

// ── Grades ───────────────────────────────────────────────────────────────────
export function letterFromAvg(avg: string | number | null | undefined): string {
  if (avg === null || avg === undefined || avg === '') return ''
  const n = typeof avg === 'number' ? avg : parseFloat(avg)
  if (isNaN(n)) return String(avg).charAt(0).toUpperCase()
  if (n >= 90) return 'A'
  if (n >= 80) return 'B'
  if (n >= 70) return 'C'
  if (n >= 60) return 'D'
  return 'F'
}

/** Up to two decimals, no trailing zeros: "92", "92.5", "92.45". */
export function fmtAvg(avg: string | number | null | undefined): string {
  if (avg === null || avg === undefined || avg === '') return '-'
  const n = typeof avg === 'number' ? avg : parseFloat(avg)
  if (isNaN(n)) return String(avg)
  return String(Math.round(n * 100) / 100)
}

/** "CODE, em dash, DESCRIPTION" (portal rows) to just the description. */
export function stripCode(name: string): string {
  const sep = name.indexOf(' \u2014 ')
  return sep >= 0 ? name.slice(sep + 3) : name
}

/** "RIVERA, MARIA" (portal format) to "Maria Rivera"; names already in normal case are left alone. */
export function teacherName(raw: string): string {
  const t = (raw ?? '').trim()
  if (!t) return ''
  const comma = t.indexOf(',')
  const flipped = comma > 0 ? `${t.slice(comma + 1).trim()} ${t.slice(0, comma).trim()}`.trim() : t
  if (flipped !== flipped.toUpperCase()) return flipped
  return flipped.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())
}

// ── Dates ────────────────────────────────────────────────────────────────────
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Portal dates arrive as M/D/YYYY (sometimes ISO). Returns local midnight, or null. */
export function parsePortalDate(raw: string | null | undefined): Date | null {
  if (!raw) return null
  const s = raw.trim()
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s)
  if (us) {
    const y = us[3].length === 2 ? 2000 + Number(us[3]) : Number(us[3])
    return new Date(y, Number(us[1]) - 1, Number(us[2]))
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
  const t = Date.parse(s)
  if (isNaN(t)) return null
  const d = new Date(t)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export const startOfToday = (): Date => {
  const n = new Date()
  return new Date(n.getFullYear(), n.getMonth(), n.getDate())
}

export const dayDiff = (a: Date, b: Date): number => Math.round((a.getTime() - b.getTime()) / 86_400_000)

/** "Today", "Tomorrow", "Fri, Dec 4" (year added when it is not this year). */
export function fmtDue(d: Date | null, raw: string): string {
  if (!d) return raw || '-'
  const diff = dayDiff(d, startOfToday())
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  const yr = d.getFullYear() === new Date().getFullYear() ? '' : `, ${d.getFullYear()}`
  return `${DOW[d.getDay()]}, ${MON[d.getMonth()]} ${d.getDate()}${yr}`
}

export const monthDay = (d: Date): string => `${MON[d.getMonth()]} ${d.getDate()}`
export const shortDow = (d: Date): string => DOW[d.getDay()]

// ── States ───────────────────────────────────────────────────────────────────
export function ClSkeleton({ rows = 6, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="t7-panel cl-skel" role="status" aria-live="polite" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => <div className="cl-skel-r" key={i} style={{ animationDelay: `${i * 70}ms` }} />)}
    </div>
  )
}

export function ClKpiSkeleton({ n = 4 }: { n?: number }) {
  return (
    <div className="t7-kpis" style={{ ['--cols' as string]: n }} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => <div className="t7-k cl-skel-k" key={i} />)}
    </div>
  )
}

/** Error with a way out: retry, or resync when the portal session has expired. */
export function ClError({
  message, onRetry, onResync, resyncing,
}: { message: string; onRetry?: () => void; onResync?: () => void; resyncing?: boolean }) {
  const expired = message.toLowerCase().includes('session')
  return (
    <div className="cl-err" role="alert">
      <WarnIcon7 />
      <span>
        {expired ? <><b>Session expired.</b> Resync to load your grades again.</> : message}
      </span>
      {expired && onResync ? (
        <button type="button" className="t7-btn sm" onClick={onResync} disabled={resyncing}>{resyncing ? 'Resyncing' : 'Resync'}</button>
      ) : onRetry ? (
        <button type="button" className="t7-btn sm" onClick={onRetry}>Try again</button>
      ) : null}
    </div>
  )
}

export function ClEmpty({ title, body, cta = true }: { title: string; body: string; cta?: boolean }) {
  return (
    <div className="cl-empty">
      <b>{title}</b>
      <span>{body}</span>
      {cta ? <Link href="/settings" className="t7-btn sm">Connect your school portal</Link> : null}
    </div>
  )
}

// ── Icons (Classes only) ─────────────────────────────────────────────────────
export const MailIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="3.5" width="12" height="9" rx="1" /><path d="M2.5 4.5 8 9l5.5-4.5" />
  </svg>
)
export const ChatIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />
  </svg>
)
export const DownIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m4 6 4 4 4-4" />
  </svg>
)
export { ChevIcon7 }
