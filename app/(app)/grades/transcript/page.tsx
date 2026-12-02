'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '@/lib/api'
import { useClasses } from '../classes-context'
import { ClEmpty, ClError, ClKpiSkeleton, ClSkeleton, stripCode } from '../cl-shared'
import { detectLevel, fmt2 } from '../gpa-math'

type TranscriptCourse = { name: string; grade: string; credits: string }
type Semester = { year: string; semester: string; courses: TranscriptCourse[] }
interface TranscriptData {
  semesters: Semester[]
  cumulativeGPA: string | null
  weightedGPA: string | null
  unweightedGPA: string | null
  classRank: string | null
  quartile: string | null
}

const ORD: Record<number, string> = { 9: '9th', 10: '10th', 11: '11th', 12: '12th' }
const QWORD = ['', 'first', 'second', 'third', 'fourth']

const num = (v: string | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : null
}
const gpaText = (v: string | null | undefined): string => {
  const n = num(v)
  return n === null ? (v ? v : '-') : fmt2(n)
}
const ordinal = (n: number): string => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`)
const creditText = (n: number): string => String(Math.round(n * 100) / 100)

/** "2025-2026" to [2025, 2026]. */
function years(label: string): [number, number] | null {
  const m = /(\d{4})\D+(\d{2,4})/.exec(label)
  if (!m) return null
  const a = Number(m[1])
  const b = m[2].length === 2 ? Math.floor(a / 100) * 100 + Number(m[2]) : Number(m[2])
  return [a, b]
}

const termLabel = (s: string, i: number): string => {
  const t = (s || '').trim()
  if (!t) return `Semester ${i + 1}`
  return /^\d$/.test(t) ? `Semester ${t}` : t
}

export default function TranscriptPage() {
  const { info } = useClasses()
  const [data, setData] = useState<TranscriptData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    setError(null)
    api.portalTranscript()
      .then(r => setData(r.transcript as TranscriptData))
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load transcript'))
      .finally(() => setLoading(false))
  }, [])
  useEffect(() => { load() }, [load])

  // One panel per school year, semesters inside it in the order the portal gave them.
  const groups = useMemo(() => {
    const map = new Map<string, Array<{ sem: Semester; idx: number }>>()
    ;(data?.semesters ?? []).forEach((sem, idx) => {
      const k = sem.year || 'Other'
      map.set(k, [...(map.get(k) ?? []), { sem, idx }])
    })
    return [...map.entries()]
  }, [data])

  if (loading) return <><ClKpiSkeleton n={4} /><ClSkeleton rows={6} label="Opening transcript" /></>
  if (error) return <ClError message={error} onRetry={load} />

  const noGpa = !data || (!data.weightedGPA && !data.unweightedGPA && !data.cumulativeGPA)
  if (!data || (groups.length === 0 && noGpa)) {
    return <ClEmpty title="No transcript yet" body="Connect your school portal and your transcript will show up here." />
  }

  const allCourses = data.semesters.flatMap(s => s.courses)
  const totalCredits = allCourses.reduce((s, c) => s + (num(c.credits) ?? 0), 0)
  const letters = allCourses.map(c => (c.grade ?? '').trim().toUpperCase())
  const aCount = letters.filter(l => l.startsWith('A')).length
  const bCount = letters.filter(l => l.startsWith('B')).length

  const rankM = data.classRank ? /(\d+)\D+(\d+)/.exec(data.classRank) : null
  const rank = rankM ? Number(rankM[1]) : null
  const total = rankM ? Number(rankM[2]) : null
  const ahead = rank && total ? Math.max(0, Math.min(100, ((total - rank) / total) * 100)) : null
  const q = data.quartile ? parseInt(data.quartile, 10) : NaN
  const qOk = Number.isFinite(q) && q >= 1 && q <= 4

  const tiles = 2 + (data.classRank ? 1 : 0) + (qOk ? 1 : 0)

  return (
    <>
      <div className="t7-kpis" style={{ ['--cols' as string]: tiles }}>
        <div className="t7-k cl-k">
          <div className="t7-k-l"><span>Weighted GPA</span></div>
          <div className="t7-k-r">
            <div className="t7-k-n cl-gv">{gpaText(data.weightedGPA ?? data.cumulativeGPA)}</div>
            <span className="t7-cap">{totalCredits > 0 ? `Cumulative, ${creditText(totalCredits)} credits` : 'Cumulative'}</span>
          </div>
          <p>Adjusted for course level.</p>
        </div>

        <div className="t7-k cl-k">
          <div className="t7-k-l"><span>Unweighted GPA</span></div>
          <div className="t7-k-r">
            <div className="t7-k-n cl-gv">{gpaText(data.unweightedGPA)}</div>
            <span className="t7-cap">On a 4.0 scale</span>
          </div>
          <p>{allCourses.length ? `${aCount} A ${aCount === 1 ? 'grade' : 'grades'} and ${bCount} B ${bCount === 1 ? 'grade' : 'grades'} so far.` : 'Every course counts on the same scale.'}</p>
        </div>

        {data.classRank ? (
          <div className="t7-k cl-k">
            <div className="t7-k-l"><span>Class rank</span></div>
            <div className="t7-k-r">
              <div className="t7-k-n">{rank ?? data.classRank}{total ? <small>of {total}</small> : null}</div>
              {ahead !== null ? (
                <div className="cl-rk" aria-hidden="true">
                  <div><i style={{ width: `${ahead}%` }} /></div>
                  <span className="t7-cap">Ahead of {Math.round(ahead)}%</span>
                </div>
              ) : null}
            </div>
            <p>{info.graduationYear ? `Class of ${info.graduationYear}.` : 'Ranked against your class.'}</p>
          </div>
        ) : null}

        {qOk ? (
          <div className="t7-k cl-k">
            <div className="t7-k-l"><span>Quartile</span></div>
            <div className="t7-k-r">
              <div className="t7-k-n">{ordinal(q)}</div>
              <div className="cl-q4" aria-hidden="true">
                <div className="cl-q4b">{[1, 2, 3, 4].map(n => <i key={n} className={n === q ? 'f' : undefined} />)}</div>
                <span className="t7-cap">{q === 1 ? 'Top 25%' : `${(q - 1) * 25} to ${q * 25}%`}{total ? ` of ${total}` : ''}</span>
              </div>
            </div>
            <p>{total ? `Ranks ${Math.floor(((q - 1) * total) / 4) + 1} to ${Math.floor((q * total) / 4)} are the ${QWORD[q]} quartile.` : `You are in the ${QWORD[q]} quartile of your class.`}</p>
          </div>
        ) : null}
      </div>

      {groups.length === 0 ? (
        <ClEmpty title="No courses on your transcript yet" body="Completed semesters will show up here." cta={false} />
      ) : (
        <div className="cl-yr">
          {groups.map(([year, sems]) => {
            const yr = years(year)
            const grade = yr && info.graduationYear ? 12 - (info.graduationYear - yr[1]) : null
            const title = grade && ORD[grade] ? `${ORD[grade]} grade` : yr ? `${yr[0]} to ${yr[1]}` : year
            const credits = sems.reduce((s, x) => s + x.sem.courses.reduce((t, c) => t + (num(c.credits) ?? 0), 0), 0)
            const sub = `${yr && grade && ORD[grade] ? `${yr[0]} to ${yr[1]}, ` : ''}${creditText(credits)} credits`
            return (
              <section className="t7-panel pad cl-yp" key={year} aria-label={title}>
                <div className="t7-sec-h"><h2>{title}</h2><span>{sub}</span></div>
                <div className="cl-scroll">
                  <table className="cl-tt">
                    <thead>
                      <tr><th>Course</th><th>Level</th><th>Term</th><th className="r cl-w64">Grade</th><th className="r cl-w80">Credits</th></tr>
                    </thead>
                    <tbody>
                      {sems.flatMap(({ sem, idx }) => sem.courses.map((c, j) => {
                        const lvl = detectLevel(c.name)
                        return (
                          <tr key={`${idx}-${j}`}>
                            <td>{stripCode(c.name)}</td>
                            <td className="cl-mut">{lvl === 'Dual Credit' ? 'Dual' : lvl}</td>
                            <td className="cl-mut">{termLabel(sem.semester, idx)}</td>
                            <td className="r">{c.grade || '-'}</td>
                            <td className="r cl-num">{c.credits || '-'}</td>
                          </tr>
                        )
                      }))}
                    </tbody>
                  </table>
                </div>
              </section>
            )
          })}
        </div>
      )}
    </>
  )
}
