'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { ClassName, SlideMark } from '../cl-motion'
import { ClEmpty, ClError, ClSkeleton, GradeText, letterFromAvg, teacherName } from '../cl-shared'
import ClassicReportCardPage from '../_classic/ReportCardPage'
import { useUiLook } from '@/lib/uiLook'

interface RCCourse {
  name: string
  period: string
  numericGrade: string
  letterGrade: string
  credits: string
  teacher: string
}

// One row per class as HAC's report card has it, with both semester finals.
interface ReportCardRow {
  name: string
  period: string
  teacher: string
  attemptedCredit: string
  earnedCredit: string
  semester1: string
  semester2: string
}

interface ReportCardData {
  reportingPeriods: string[]
  currentPeriod: string
  semesters: { sem1: RCCourse[]; sem2: RCCourse[] }
}

type Sem = 'sem1' | 'sem2'
const SEM_LABEL: Record<Sem, string> = { sem1: 'Semester 1', sem2: 'Semester 2' }

const released = (courses: RCCourse[]) => courses.some(c => c.numericGrade || c.letterGrade)

// Splits HAC's full-year rows into the two semester tabs.
function toSemesters(rows: ReportCardRow[]): ReportCardData['semesters'] {
  const forSem = (pick: (r: ReportCardRow) => string): RCCourse[] => rows.map(r => {
    const grade = pick(r)
    return {
      name: r.name,
      period: r.period,
      teacher: r.teacher,
      numericGrade: grade,
      letterGrade: letterFromAvg(grade),
      credits: r.earnedCredit || r.attemptedCredit,
    }
  })
  return { sem1: forSem(r => r.semester1), sem2: forSem(r => r.semester2) }
}

/** The classic look by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function ReportCardPage() {
  return useUiLook() === 'sky' ? <SkyReportCardPage /> : <ClassicReportCardPage />
}

function SkyReportCardPage() {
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
        const semesters = toSemesters(json.courses ?? [])
        setData({ reportingPeriods: json.reportingPeriods, currentPeriod: json.currentPeriod, semesters })
        setActive(released(semesters.sem2) ? 'sem2' : 'sem1')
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
        <SlideMark group="cl-pb-sem" active={active} fill dur="--td-dur-thumb" className="cl-pb-th" />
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
                  <th className="r">Grade</th>
                  <th>Credits</th>
                </tr>
              </thead>
              <tbody>
                {courses.map((c, i) => {
                  return (
                    <tr key={i}>
                      <td><ClassName className="cl-cname" raw={c.name} /></td>
                      <td>{teacherName(c.teacher) || '-'}</td>
                      <td className="cl-num">{c.period || '-'}</td>
                      <td className="r"><GradeText avg={c.numericGrade} letter={c.letterGrade} /></td>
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
