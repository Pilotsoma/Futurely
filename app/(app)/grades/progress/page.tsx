'use client'

import React, { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { api } from '@/lib/api'
import { getSemester } from '@/components/v7/Throughline'
import { ClassName, SlideMark } from '../cl-motion'
import { ClEmpty, ClError, ClSkeleton, GradeText, teacherName } from '../cl-shared'
import ClassicProgressPage from '../_classic/ProgressPage'
import { useUiLook } from '@/lib/uiLook'

interface IPRCourse {
  name: string
  period: string
  average: string
  letterGrade: string
  teacher: string
}

interface IPRData {
  availableDates: string[]
  currentDate: string
  courses: IPRCourse[]
}

/** "Week 13" for a report date, counted from the start of that semester. Empty when the date cannot be read. */
function weekOf(label: string): string {
  const withYear = /\d{4}/.test(label) ? label : `${label} ${new Date().getFullYear()}`
  const t = Date.parse(withYear)
  if (isNaN(t)) return ''
  const d = new Date(t)
  const sem = getSemester(d)
  const wk = Math.floor((d.getTime() - sem.start.getTime()) / (7 * 86_400_000)) + 1
  return wk >= 1 && wk <= sem.weeks ? `Week ${wk}` : ''
}

/** The classic look by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function ProgressReportPage() {
  return useUiLook() === 'sky' ? <SkyProgressReportPage /> : <ClassicProgressPage />
}

function SkyProgressReportPage() {
  const [data, setData] = useState<IPRData | null>(null)
  const [selectedDate, setSelectedDate] = useState('')
  const [loading, setLoading] = useState(true)
  const [dateLoading, setDateLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    setError(null)
    api.portalProgressReport()
      .then(json => {
        setData(json)
        setSelectedDate(json.currentDate ?? json.availableDates?.[0] ?? '')
      })
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load progress report'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  function handleDateChange(date: string) {
    setSelectedDate(date)
    setDateLoading(true)
    setError(null)
    api.portalProgressReport(date)
      .then(json => {
        setData(prev => prev ? { ...prev, courses: json.courses ?? [], currentDate: date } : json)
      })
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load'))
      .finally(() => setDateLoading(false))
  }

  if (loading) return <ClSkeleton rows={7} label="Opening progress report" />
  if (!data) {
    return error
      ? <ClError message={error} onRetry={load} />
      : <ClEmpty title="No progress report yet" body="Connect your school portal and interim grades will show up here." />
  }

  const dates = data.availableDates ?? []
  const courses = data.courses ?? []

  return (
    <>
      {error ? (
        <ClError message={error} onRetry={() => (selectedDate ? handleDateChange(selectedDate) : load())} />
      ) : null}

      {dates.length > 0 ? (
        <div className="cl-pb" role="group" aria-label="Progress report date">
          {dates.map(date => {
            const wk = weekOf(date)
            const on = selectedDate === date
            return (
              <button key={date} type="button" className={on ? 'on' : undefined} aria-pressed={on} disabled={dateLoading} onClick={() => handleDateChange(date)}>
                {date}
                {wk ? <small>{wk}</small> : null}
              </button>
            )
          })}
          <SlideMark group="cl-pb-date" active={selectedDate ?? ''} fill dur="--td-dur-thumb" className="cl-pb-th" />
        </div>
      ) : null}

      {dateLoading ? <ClSkeleton rows={6} label="Loading report" /> : null}

      {!dateLoading && courses.length === 0 ? (
        <ClEmpty
          title="Nothing posted for this date"
          body="Interim grades show up here when your school posts a progress report."
          cta={false}
        />
      ) : null}

      {!dateLoading && courses.length > 0 ? (
        <div className="cl-tw">
          <div className="cl-scroll">
            <table className="cl-tbl">
              <thead>
                <tr>
                  <th>Class</th>
                  <th>Teacher</th>
                  <th>Period</th>
                  <th className="r">Interim grade</th>
                </tr>
              </thead>
              <tbody>
                {courses.map((c, i) => {
                  return (
                    <tr key={i}>
                      <td><ClassName className="cl-cname" raw={c.name} /></td>
                      <td>{teacherName(c.teacher) || '-'}</td>
                      <td className="cl-num">{c.period || '-'}</td>
                      <td className="r"><GradeText avg={c.average} letter={c.letterGrade} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {selectedDate && courses.length > 0 ? (
        <p className="cl-pgn">
          Interim grades as posted on {selectedDate}. For today&apos;s averages, see the <Link href="/grades">Grades</Link> tab.
        </p>
      ) : null}
    </>
  )
}
