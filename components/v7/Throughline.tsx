'use client'

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

/**
 * Throughline band: the school years so far, this semester week by week, and
 * what is next. Full on Today, slim (`slim`) above the Classes and Plan tabs.
 * Styles live in app/v7.css (t7-j*). The component fetches nothing: pages pass
 * what they know (grade, due work, weekly notes) and the rest comes from the date.
 */

const DAY = 86_400_000
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const STAGE: Record<number, string> = { 9: 'Explore', 10: 'Challenge', 11: 'Build your list', 12: 'Apply' }
const ORD: Record<number, string> = { 9: '9th', 10: '10th', 11: '11th', 12: '12th' }

export interface Semester {
  term: 'Fall' | 'Spring'
  /** First Monday on or after the term start. */
  start: Date
  end: Date
  weeks: number
  /** 1-based current week, clamped to the term during breaks. */
  current: number
  /**
   * 0..1 position of today inside the current week cell. The cell's left edge is
   * that Monday's date; each school day takes a fifth, so Monday sits exactly on
   * the tick labelled with its date and the weekend sits just before next Monday.
   */
  frac: number
  daysLeft: number
}

function mondayOnOrAfter(d: Date): Date {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const add = (8 - out.getDay()) % 7 // getDay: Sun 0 .. Sat 6; Monday is 1
  out.setDate(out.getDate() + add)
  return out
}

// ponytail: there is no school calendar API, so every school gets the same
// approximation: Fall Aug 15 to Dec 20, Spring Jan 6 to May 30. Dates in a
// break clamp to the nearest term (Dec 21 to Jan 5 shows Spring week 1, summer
// shows Fall week 1). Replace with the real calendar when the portal exposes one.
export function getSemester(now: Date = new Date()): Semester {
  const y = now.getFullYear()
  const t = now.getTime()
  const springEnd = new Date(y, 4, 30, 23, 59, 59).getTime()
  const fallStart = new Date(y, 7, 15).getTime()
  const fallEnd = new Date(y, 11, 20, 23, 59, 59).getTime()

  let term: 'Fall' | 'Spring'
  let termYear: number
  if (t <= springEnd) { term = 'Spring'; termYear = y }
  else if (t < fallStart) { term = 'Fall'; termYear = y }
  else if (t <= fallEnd) { term = 'Fall'; termYear = y }
  else { term = 'Spring'; termYear = y + 1 }

  const rawStart = term === 'Fall' ? new Date(termYear, 7, 15) : new Date(termYear, 0, 6)
  const end = term === 'Fall' ? new Date(termYear, 11, 20) : new Date(termYear, 4, 30)
  const start = mondayOnOrAfter(rawStart)
  const weeks = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / (7 * DAY)))
  const current = Math.min(weeks, Math.max(1, Math.floor((t - start.getTime()) / (7 * DAY)) + 1))
  const dayIdx = (now.getDay() + 6) % 7 // Mon 0 .. Sun 6
  const frac = dayIdx < 5 ? dayIdx / 5 : 0.97
  const daysLeft = Math.max(0, Math.ceil((end.getTime() - t) / DAY))
  return { term, start, end, weeks, current, frac, daysLeft }
}

function weekStart(sem: Semester, n: number): Date {
  const d = new Date(sem.start)
  d.setDate(d.getDate() + (n - 1) * 7)
  return d
}

function weekRange(sem: Semester, n: number): string {
  const a = weekStart(sem, n)
  const b = new Date(a)
  b.setDate(b.getDate() + 6)
  return `${MON[a.getMonth()]} ${a.getDate()} to ${a.getMonth() === b.getMonth() ? '' : MON[b.getMonth()] + ' '}${b.getDate()}`
}

export interface ThroughlineProps {
  /** Slim version for tab pages: stage names and week numbers only. */
  slim?: boolean
  /** Wrap in the white panel. Default true. */
  band?: boolean
  gradeLevel?: number | null
  graduationYear?: number | null
  /** Colours (e.g. "var(--c-eng)") of work due this week, drawn under today's week. */
  dueColors?: string[]
  /** Detail line for the current week, e.g. "7 due, 6 study sessions planned". */
  weekSummary?: string
  /** Extra note per week number (1-based), shown in the detail bar. */
  weekNotes?: Record<number, string>
  /** Weeks (1-based) that have a progress report. Nothing is drawn unless given. */
  reportWeeks?: number[]
  /** Override "now", for screenshots. */
  now?: Date
  /**
   * One quiet line under the band instead of the detail bar: grade and stage, then days left
   * (or the hovered week's dates). Used on Today. Default false: other pages are unchanged.
   */
  quiet?: boolean
}

export default function Throughline({
  slim = false,
  band = true,
  gradeLevel,
  graduationYear,
  dueColors,
  weekSummary,
  weekNotes,
  reportWeeks,
  now,
  quiet = false,
}: ThroughlineProps) {
  const today = useMemo(() => now ?? new Date(), [now])
  const sem = useMemo(() => getSemester(today), [today])
  const { weeks, current, frac } = sem

  // Grade: from the profile, else from the graduation year, else unknown.
  const acadEnd = today.getMonth() >= 7 ? today.getFullYear() + 1 : today.getFullYear()
  let grade: number | null = gradeLevel ?? null
  if (grade == null && graduationYear) grade = 12 - (graduationYear - acadEnd)
  if (grade != null && (grade < 9 || grade > 12)) grade = null
  const gradYear = graduationYear ?? (grade != null ? acadEnd + (12 - grade) : null)

  const past: Array<{ label: string; sub: string }> = []
  if (grade != null) {
    for (let g = 9; g < grade; g++) past.push({ label: ORD[g], sub: STAGE[g] })
    if (sem.term === 'Spring') past.push({ label: 'Fall', sub: STAGE[grade] })
  }
  const springTag = grade === 12 ? 'Decide' : grade != null ? STAGE[grade] : ''
  const nowTag = grade != null ? (sem.term === 'Fall' ? STAGE[grade] : springTag) : ''
  const nowLabel = grade != null ? `${ORD[grade]} grade, ${sem.term.toLowerCase()}` : `${sem.term} semester`

  const [sel, setSel] = useState(current)
  useEffect(() => { setSel(current) }, [current])

  const wRef = useRef<HTMLDivElement>(null)
  const weekRefs = useRef<Array<HTMLDivElement | null>>([])
  const [caretX, setCaretX] = useState<number | null>(null)

  const measure = useCallback(() => {
    const w = wRef.current
    const el = weekRefs.current[sel - 1]
    if (!w || !el) return
    setCaretX(w.offsetLeft + el.offsetLeft + el.offsetWidth * (sel === current ? frac : 0.5))
  }, [sel, current, frac])

  useLayoutEffect(() => { if (!slim && !quiet) measure() }, [measure, slim, quiet, weeks])
  useEffect(() => {
    if (slim || quiet) return
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [measure, slim, quiet])

  // The axis is a calendar: each tick is a Monday. Only the first Monday of
  // each month is labelled, with the month's name; the "Today" tag names the date.
  const tickLabel = (n: number): { text: string; month: boolean } => {
    const d = weekStart(sem, n)
    const month = n === 1 || weekStart(sem, n - 1).getMonth() !== d.getMonth()
    return { text: month ? MON[d.getMonth()] : '', month }
  }

  const detailNote = (n: number): string => {
    if (weekNotes?.[n]) return weekNotes[n]
    if (n < current) return 'Completed'
    if (n === current) return weekSummary ?? ''
    return 'Upcoming'
  }

  const fill = ((current - 1 + frac) / weeks) * 100
  const todayLabel = `Today, ${MON[today.getMonth()]} ${today.getDate()}`
  const style = { '--n': weeks, '--fill': `${fill}%`, '--tf': `${frac * 100}%` } as React.CSSProperties

  return (
    <section
      className={`t7-j${band ? ' band' : ''}${slim ? ' slim' : ''}`}
      aria-label="Your school years and this semester"
      style={style}
    >
      <div className="t7-j-in">
        {past.map(s => (
          <div className="t7-st" key={s.label}><i /><b>{s.label}</b><span>{s.sub}</span></div>
        ))}
        <div className="t7-cur">
          <div className="t7-w" ref={wRef} onMouseLeave={() => setSel(current)}>
            <div className="t7-fill" />
            {Array.from({ length: weeks }, (_, k) => {
              const n = k + 1
              const cls = n < current ? 'p' : n === current ? 'n' : 'f'
              const tick = tickLabel(n)
              return (
                <div
                  key={n}
                  ref={el => { weekRefs.current[k] = el }}
                  className={`t7-wk ${cls}${tick.month ? ' ms' : ''}${sel === n && n !== current ? ' sel' : ''}`}
                  tabIndex={0}
                  aria-label={`Week ${n}, ${weekRange(sem, n)}${n === current ? ', this week' : ''}`}
                  onMouseEnter={() => setSel(n)}
                  onFocus={() => setSel(n)}
                  onBlur={() => setSel(current)}
                >
                  {reportWeeks?.includes(n) ? <u /> : null}
                  <b aria-hidden="true">{tick.text}</b>
                  {n === current ? (
                    <>
                      {dueColors && dueColors.length > 0 ? (
                        <span className="t7-wd">{dueColors.map((c, i) => <i key={i} style={{ background: c }} />)}</span>
                      ) : null}
                      <span className="t7-td">{todayLabel}</span>
                    </>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
        {sem.term === 'Fall' && grade != null ? (
          <div className="t7-st nx"><i /><b>Spring</b><span>{springTag}</span></div>
        ) : null}
        {gradYear != null ? (
          <div className="t7-st nx end"><i /><b>Graduation</b><span>{`June ${gradYear}`}</span></div>
        ) : null}
      </div>
      {!slim && quiet ? (
        <p className="t7-jq" aria-live="polite">
          {nowTag ? `${nowLabel}: ${nowTag}` : nowLabel}
          {' · '}
          {sel === current
            ? `${sem.daysLeft} ${sem.daysLeft === 1 ? 'day' : 'days'} left in the semester`
            : `Week ${sel}, ${weekRange(sem, sel)}`}
        </p>
      ) : null}
      {!slim && !quiet ? (
        <div className="t7-wkd">
          <i className="t7-car" style={{ left: caretX ?? 0, visibility: caretX == null ? 'hidden' : 'visible' }} />
          <div><b>{nowLabel}</b>{nowTag ? <span>{nowTag}</span> : null}</div>
          <div className="t7-wkd-m" aria-live="polite">
            <b>{sel === current ? 'This week' : `Week ${sel}`}</b>
            <span>{weekRange(sem, sel)}</span>
            {detailNote(sel) ? <span>{detailNote(sel)}</span> : null}
          </div>
          <div className="t7-wkd-r"><b>{sem.daysLeft}</b>{sem.daysLeft === 1 ? ' day' : ' days'} left in the semester</div>
        </div>
      ) : null}
    </section>
  )
}
