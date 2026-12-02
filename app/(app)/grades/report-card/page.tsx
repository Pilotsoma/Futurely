'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { ClEmpty, ClError, ClSkeleton, Mk, stripCode, teacherName } from '../cl-shared'

interface RCCourse {
  name: string
  period: string
  numericGrade: string
  letterGrade: string
  credits: string
  teacher: string
}

interface ReportCardData {
  reportingPeriods: string[]
  currentPeriod: string
  semesters: { sem1: RCCourse[]; sem2: RCCourse[] }
}

type Sem = 'sem1' | 'sem2'
const SEM_LABEL: Record<Sem, string> = { sem1: 'Semester 1', sem2: 'Semester 2' }

const released = (courses: RCCourse[]) => courses.some(c => c.numericGrade || c.letterGrade)

export default function ReportCardPage() {
  const [data, setData] = useState<ReportCardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [resyncing, setResyncing] = useState(false)
  const [active, setActive] = useState<Sem>('sem1')

  const loadData = useCallback(() => {
    setLoading(true)
    setError(null)
    api.portalReportCard()
      .then(json => {
        setData(json)
        setActive(released(json.semesters.sem2) ? 'sem2' : 'sem1')
      })
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load report card'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { loadData() }, [loadData])

  async function handleResync() {
    setResyncing(true)
    setError(null)
    try {
      await api.portalSyncProfile()
      loadData()
    } catch {
      setError('Resync failed. Try again.')
    } finally {
      setResyncing(false)
    }
  }

  if (loading) return <ClSkeleton rows={7} label="Opening report card" />
  if (error) return <ClError message={error} onRetry={loadData} onResync={handleResync} resyncing={resyncing} />
  if (!data) return <ClEmpty title="No report card yet" body="Connect your school portal and your report cards will show up here." />

  const courses = data.semesters[active]

  return (
    <>
      <div className="cl-pb" role="group" aria-label="Report card semester">
        {(['sem1', 'sem2'] as const).map(sem => {
          const list = data.semesters[sem]
          const ok = released(list)
          const on = active === sem
          return (
            <button
              key={sem}
              type="button"
              className={on ? 'on' : undefined}
              aria-pressed={on}
              disabled={!ok && list.length === 0}
              onClick={() => setActive(sem)}
            >
              {SEM_LABEL[sem]}
              <small>{ok ? 'Released' : 'Not released'}</small>
            </button>
          )
        })}
      </div>

      {courses.length === 0 ? (
        <ClEmpty
          title={`No ${SEM_LABEL[active].toLowerCase()} grades yet`}
          body="Report cards appear here once your school releases them."
          cta={false}
        />
      ) : (
        <div className="cl-tw">
          <div className="cl-scroll">
            <table className="cl-tbl">
              <thead>
                <tr>
                  <th>Class</th>
                  <th>Teacher</th>
                  <th>Period</th>
                  <th className="r">Average</th>
                  <th>Grade</th>
                  <th>Credits</th>
                </tr>
              </thead>
              <tbody>
                {courses.map((c, i) => {
                  const name = stripCode(c.name)
                  return (
                    <tr key={i}>
                      <td><div className="cl-cn cl-cn-s"><Mk name={name} /><span>{name}</span></div></td>
                      <td>{teacherName(c.teacher) || '-'}</td>
                      <td className="cl-num">{c.period || '-'}</td>
                      <td className="r"><span className="cl-avg cl-num">{c.numericGrade || '-'}</span></td>
                      <td>{c.letterGrade || '-'}</td>
                      <td className="cl-mut cl-num">{c.credits || '-'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <p className="cl-pgn">Official grades as your school released them. Semester 2 appears once it is released.</p>
    </>
  )
}
