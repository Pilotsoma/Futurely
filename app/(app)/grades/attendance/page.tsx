'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '@/lib/api'
import { ChevIcon7, ClEmpty, ClError, ClSkeleton, monthDay } from '../cl-shared'
import ClassicAttendancePage from '../_classic/AttendancePage'
import { useUiLook } from '@/lib/uiLook'

interface AttendancePeriod { period: string; status: string }

interface AttendanceDay {
  date: string
  dayOfWeek: string
  dayNum: number
  bgColor: string
  description: string
  isSchoolClosed: boolean
  periods: AttendancePeriod[]
}

interface AttendanceData {
  month: string
  year: number
  monthIndex: number
  days: AttendanceDay[]
  summary: { absences: number; excused: number; tardies: number; multiple: number }
}

type Cat = 'un' | 'ta' | 'ex' | 'ot'
const CAT_LABEL: Record<Cat, string> = { un: 'Unexcused', ta: 'Tardy', ex: 'Excused', ot: 'Other' }
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** Group the portal's free-text attendance description into the four kinds shown. */
function categorize(description: string): Cat {
  const d = description.toLowerCase()
  if (d === 'multiple attendance codes') return 'ot'
  if (/absent.*unexcused|unexcused.*absent/.test(d)) return 'un'
  if (/tardy|late.?arrival|early.?depart/.test(d)) return 'ta'
  if (/excused|approved.?absence|doctor|note|kisd|religious|illness|healthcare|homebound|court|college.?visit|military/.test(d)) return 'ex'
  return 'ot'
}

const isMark = (d: AttendanceDay) => !!d.description && !d.isSchoolClosed && !/^present/i.test(d.description)

function periodText(d: AttendanceDay): string {
  const ps = (d.periods ?? []).map(p => p.period).filter(p => p && p.toLowerCase() !== 'all')
  if (!ps.length) return ''
  return `${ps.length > 1 ? 'Periods' : 'Period'} ${ps.join(', ')}`
}

/** What happened and when, without repeating the kind that is already shown beside it ("Tardy, Tardy"). */
function detail(d: AttendanceDay, cat: Cat): string {
  const repeats = d.description.toLowerCase().includes(CAT_LABEL[cat].toLowerCase())
  const parts = [repeats ? '' : d.description, periodText(d)].filter(Boolean)
  return parts.length ? parts.join(', ') : 'All day'
}

/** Unexcused and tardy marks are amber; excused and the rest are grey. */
const tone = (c: Cat): 'amber' | 'grey' => (c === 'un' || c === 'ta' ? 'amber' : 'grey')

/** The pill on a calendar day: "Tardy · P1", "Excused · P3, P4". All-day marks show the kind alone. */
function pillText(d: AttendanceDay, cat: Cat): string {
  const ps = (d.periods ?? []).map(p => p.period).filter(p => p && p.toLowerCase() !== 'all')
  if (!ps.length) return CAT_LABEL[cat]
  const when = ps.length > 2 ? `${ps.length} periods` : ps.map(p => (/^\d+$/.test(p) ? `P${p}` : p)).join(', ')
  return `${CAT_LABEL[cat]} · ${when}`
}

/** The classic look by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function AttendancePage() {
  return useUiLook() === 'sky' ? <SkyAttendancePage /> : <ClassicAttendancePage />
}

function SkyAttendancePage() {
  const [data, setData] = useState<AttendanceData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [monthOffset, setMonthOffset] = useState(0)
  // Which arrow was pressed: the next month's grid slides in from that side.
  const [dir, setDir] = useState<-1 | 0 | 1>(0)

  const fetchAttendance = useCallback((offset: number) => {
    setLoading(true)
    setError(null)
    // The portal returns a richer day shape than the shared type describes.
    api.portalAttendance(offset)
      .then(json => setData((json ?? null) as unknown as AttendanceData | null))
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load attendance'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { fetchAttendance(0) }, [fetchAttendance])

  function navigate(dir: -1 | 1) {
    const next = monthOffset + dir
    setDir(dir)
    setMonthOffset(next)
    fetchAttendance(next)
  }

  const { marks, byCat, closed, dayMap } = useMemo(() => {
    const days = data?.days ?? []
    const m = days.filter(isMark).map(d => ({ d, cat: categorize(d.description) })).sort((a, b) => a.d.dayNum - b.d.dayNum)
    const map = new Map<number, AttendanceDay>()
    for (const d of days) map.set(d.dayNum, d)
    return {
      marks: m,
      byCat: (c: Cat) => m.filter(x => x.cat === c),
      closed: new Set(days.filter(d => d.isSchoolClosed).map(d => d.dayNum)),
      dayMap: map,
    }
  }, [data])

  if (loading && !data) {
    return <ClSkeleton rows={6} label="Opening attendance" />
  }
  if (!data) {
    return error
      ? <ClError message={error} onRetry={() => fetchAttendance(monthOffset)} />
      : <ClEmpty title="No attendance yet" body="Connect your school portal and your attendance calendar will show up here." />
  }

  const { year, monthIndex } = data
  const offset = (new Date(year, monthIndex, 1).getDay() + 6) % 7
  const dim = new Date(year, monthIndex + 1, 0).getDate()
  const now = new Date()
  const todayNum = now.getFullYear() === year && now.getMonth() === monthIndex ? now.getDate() : -1
  // Always six weeks, so the calendar keeps its height from month to month.
  const trailing = 42 - offset - dim

  // Counted from the same days, with the same rules, as the calendar and the list below,
  // so the three always agree. The portal answers one month at a time.
  const thisMonth = monthOffset === 0
  const counts = (['un', 'ta', 'ex', 'ot'] as const).map(c => ({ c, n: byCat(c).length }))

  const cells: React.ReactNode[] = []
  for (let i = 0; i < offset; i++) cells.push(<div className="cl-md" key={`b${i}`} />)
  for (let d = 1; d <= dim; d++) {
    const wd = (offset + d - 1) % 7
    const day = dayMap.get(d)
    const mark = day && isMark(day) ? { day, cat: categorize(day.description) } : null
    const isClosed = closed.has(d)
    cells.push(
      <div
        key={d}
        className={`cl-md${wd > 4 ? ' we' : ''}${d === todayNum ? ' now' : ''}`}
        {...(mark ? { role: 'group', 'aria-label': `${monthDay(new Date(year, monthIndex, d))}: ${CAT_LABEL[mark.cat]}, ${detail(mark.day, mark.cat)}` } : {})}
      >
        <b>{d}</b>
        {mark ? (
          <span className={`cl-mk ${tone(mark.cat)}`}><span className="cl-mk-t">{pillText(mark.day, mark.cat)}</span></span>
        ) : isClosed ? <span className="cl-off">No school</span> : null}
      </div>,
    )
  }
  for (let i = 0; i < trailing; i++) cells.push(<div className="cl-md" key={`t${i}`} />)

  return (
    <>
      {error ? <ClError message={error} onRetry={() => fetchAttendance(monthOffset)} /> : null}

      <section className="cl-stats" aria-label={`Attendance, ${data.month} ${year}`} aria-live="polite">
        {counts.map(({ c, n }) => (
          <div className={`cl-st${n === 0 ? ' zero' : ''}`} key={c}>
            <span className="cl-st-l"><i className={`cl-ad ${tone(c)}`} />{CAT_LABEL[c]}</span>
            <span className="cl-st-v cl-num">{n}</span>
            <span className="cl-st-c">{thisMonth ? 'This month' : `In ${data.month}`}</span>
          </div>
        ))}
      </section>

      <div className="cl-planw">
        <div className="t7-panel t7-white cl-cal">
          <div className="cl-mh">
            <b>{data.month} {year}</b>
            <div className="cl-navs">
              <button type="button" className="cl-nav cl-flip" aria-label="Previous month" onClick={() => navigate(-1)}><ChevIcon7 /></button>
              <button type="button" className="cl-nav" aria-label="Next month" disabled={monthOffset >= 0} onClick={() => navigate(1)}><ChevIcon7 /></button>
            </div>
            <div className="cl-lg">
              {(['un', 'ta', 'ex', 'ot'] as const).map(c => <span key={c}><i className={`cl-ad ${tone(c)}`} />{CAT_LABEL[c]}</span>)}
            </div>
          </div>
          {/* The month shown stays while the next one loads; then the new grid slides in. */}
          <div className={`cl-mgw${loading ? ' busy' : ''}`} aria-busy={loading || undefined}>
            <div key={`${year}-${monthIndex}`} className={`cl-mg${dir > 0 ? ' from-r' : dir < 0 ? ' from-l' : ''}`}>
              {DOW.map(w => <div className="cl-mdw" key={w}>{w}</div>)}
              {cells}
            </div>
          </div>
        </div>

        <aside className="t7-panel cl-marks">
          <h2>Details</h2>
          <p>{marks.length ? `Days with a mark in ${data.month}.` : thisMonth ? 'No marks this month.' : `No marks in ${data.month}.`}</p>
          {[...marks].reverse().map(({ d, cat }) => (
            <div className="cl-ar" key={d.dayNum}>
              <i className={`cl-ad ${tone(cat)}`} />
              <div><b>{CAT_LABEL[cat]}</b><span>{detail(d, cat)}</span></div>
              <time>{monthDay(new Date(year, monthIndex, d.dayNum))}</time>
            </div>
          ))}
        </aside>
      </div>
    </>
  )
}
