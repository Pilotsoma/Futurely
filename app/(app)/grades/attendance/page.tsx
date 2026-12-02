'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '@/lib/api'
import { ChevIcon7, ClEmpty, ClError, ClKpiSkeleton, ClSkeleton, monthDay } from '../cl-shared'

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

function datesLine(marks: Array<{ d: AttendanceDay }>, data: AttendanceData): string {
  if (!marks.length) return 'None this month.'
  const labels = marks.map(({ d }) => monthDay(new Date(data.year, data.monthIndex, d.dayNum)))
  return labels.length <= 3 ? `${labels.join(', ')}.` : `${labels.slice(0, 3).join(', ')} and ${labels.length - 3} more.`
}

export default function AttendancePage() {
  const [data, setData] = useState<AttendanceData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [monthOffset, setMonthOffset] = useState(0)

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
    return <><ClKpiSkeleton n={4} /><ClSkeleton rows={6} label="Opening attendance" /></>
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
  const trailing = (7 - ((offset + dim) % 7)) % 7

  const kpis: Array<{ cat: Cat; count: number }> = [
    { cat: 'un', count: data.summary.absences },
    { cat: 'ta', count: data.summary.tardies },
    { cat: 'ex', count: data.summary.excused },
    { cat: 'ot', count: byCat('ot').length },
  ]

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
          <>
            <span className="cl-ae"><i className={`cl-ad a-${mark.cat}`} />{CAT_LABEL[mark.cat]}</span>
            <small>{detail(mark.day, mark.cat)}</small>
          </>
        ) : isClosed ? <span className="cl-off">No school</span> : null}
      </div>,
    )
  }
  for (let i = 0; i < trailing; i++) cells.push(<div className="cl-md" key={`t${i}`} />)

  return (
    <>
      {error ? <ClError message={error} onRetry={() => fetchAttendance(monthOffset)} /> : null}

      <div className="t7-kpis" style={{ ['--cols' as string]: 4 }}>
        {kpis.map(k => (
          <div className="t7-k cl-k" key={k.cat}>
            <div className="t7-k-l"><span className="cl-k-t"><i className={`cl-ad a-${k.cat}`} />{CAT_LABEL[k.cat]}</span></div>
            <div className="t7-k-r"><div className="t7-k-n">{k.count}</div><span className="t7-cap">{data.month}</span></div>
            <p>{datesLine(byCat(k.cat), data)}</p>
          </div>
        ))}
      </div>

      <div className="cl-planw">
        <div className="t7-panel t7-white cl-cal">
          <div className="cl-mh">
            <button type="button" className="t7-btn cl-flip" aria-label="Previous month" onClick={() => navigate(-1)}><ChevIcon7 /></button>
            <button type="button" className="t7-btn" aria-label="Next month" disabled={monthOffset >= 0} onClick={() => navigate(1)}><ChevIcon7 /></button>
            <b>{data.month} {year}</b>
            <div className="cl-lg">
              {(['un', 'ta', 'ex', 'ot'] as const).map(c => <span key={c}><i className={`cl-ad a-${c}`} />{CAT_LABEL[c]}</span>)}
            </div>
          </div>
          {loading ? (
            <div className="cl-cal-load" role="status" aria-label="Loading month" />
          ) : (
            <div className="cl-mg">
              {DOW.map(w => <div className="cl-mdw" key={w}>{w}</div>)}
              {cells}
            </div>
          )}
        </div>

        <aside className="t7-panel cl-marks">
          <h2>This month</h2>
          <p>{marks.length ? `${marks.length} ${marks.length === 1 ? 'mark' : 'marks'} in ${data.month}.` : `No marks in ${data.month}.`}</p>
          {marks.length === 0 ? <div className="cl-clean">Nothing to report. Keep it up.</div> : null}
          {[...marks].reverse().map(({ d, cat }) => (
            <div className="cl-ar" key={d.dayNum}>
              <i className={`cl-ad a-${cat}`} />
              <div><b>{CAT_LABEL[cat]}</b><span>{detail(d, cat)}</span></div>
              <time>{monthDay(new Date(year, monthIndex, d.dayNum))}</time>
            </div>
          ))}
        </aside>
      </div>
    </>
  )
}
