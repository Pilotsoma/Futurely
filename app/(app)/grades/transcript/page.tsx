'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '@/lib/api'
import { useClasses } from '../classes-context'
import { ClassName } from '../cl-motion'
import { ClEmpty, ClError, ClSkeleton, GradeText, letterFromAvg } from '../cl-shared'
import GradeLetter from '@/components/ui/GradeLetter'
import { detectLevel } from '../gpa-math'
import ClassicTranscriptPage from '../_classic/TranscriptPage'
import { useUiLook } from '@/lib/uiLook'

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

/** The classic look by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function TranscriptPage() {
  return useUiLook() === 'sky' ? <SkyTranscriptPage /> : <ClassicTranscriptPage />
}

function SkyTranscriptPage() {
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

  if (loading) return <ClSkeleton rows={6} label="Opening transcript" />
  if (error) return <ClError message={error} onRetry={load} />

  const noGpa = !data || (!data.weightedGPA && !data.unweightedGPA && !data.cumulativeGPA)
  if (!data || (groups.length === 0 && noGpa)) {
    return <ClEmpty title="No transcript yet" body="Connect your school portal and your transcript will show up here." />
  }

  const allCourses = data.semesters.flatMap(s => s.courses)
  const totalCredits = allCourses.reduce((s, c) => s + (num(c.credits) ?? 0), 0)
  const perYear = groups.length ? totalCredits / groups.length : 0
  // "A-" and "93" both count as an A; pass/fail and blanks are left out of the tally.
  const tally = new Map<string, number>()
  allCourses.forEach(c => {
    const l = letterFromAvg((c.grade ?? '').trim())
    if (/^[A-F]$/.test(l) && l !== 'E') tally.set(l, (tally.get(l) ?? 0) + 1)
  })
  const gradeLine = ['A', 'B', 'C', 'D', 'F'].filter(l => tally.get(l)).map(l => `${tally.get(l)} ${l}`).join(', ')

  const rankM = data.classRank ? /(\d+)\D+(\d+)/.exec(data.classRank) : null
  const rank = rankM ? Number(rankM[1]) : null
  const total = rankM ? Number(rankM[2]) : null
  const ahead = rank && total ? Math.max(0, Math.min(100, ((total - rank) / total) * 100)) : null
  const q = data.quartile ? parseInt(data.quartile, 10) : NaN
  const qOk = Number.isFinite(q) && q >= 1 && q <= 4


  return (
    <>
      <section className="cl-stats" aria-label="Rank and credits">
        {data.classRank ? (
          <div className="cl-st">
            <span className="cl-st-l">Class rank</span>
            <span className="cl-st-v cl-num">{rank ?? data.classRank}{total ? <span className="cl-st-of">of {total}</span> : null}</span>
            <span className="cl-st-c">{ahead !== null ? `Ahead of ${Math.round(ahead)}% of your class` : 'Ranked against your class'}</span>
          </div>
        ) : null}
        {qOk ? (
          <div className="cl-st">
            <span className="cl-st-l">Quartile</span>
            <span className="cl-st-v cl-num">{ordinal(q)}</span>
            <span className="cl-st-c">
              {q === 1 ? 'Top 25%' : `${(q - 1) * 25} to ${q * 25}%`}
              {total ? `, ranks ${Math.floor(((q - 1) * total) / 4) + 1} to ${Math.floor((q * total) / 4)}` : `, the ${QWORD[q]} quartile`}
            </span>
          </div>
        ) : null}
        <div className="cl-st">
          <span className="cl-st-l">Credits earned</span>
          <span className="cl-st-v cl-num">{creditText(totalCredits)}</span>
          <span className="cl-st-c">{groups.length ? `${creditText(perYear)} per year so far` : 'None yet'}</span>
        </div>
        <div className="cl-st">
          <span className="cl-st-l">Grades</span>
          <span className="cl-st-v cl-num">{gradeLine || '-'}</span>
          <span className="cl-st-c">{`Across ${allCourses.length} ${allCourses.length === 1 ? 'course' : 'courses'}`}</span>
        </div>
      </section>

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
              <section className="cl-yp" key={year} aria-label={title}>
                <div className="cl-yp-h"><h2>{title}</h2><span>{sub}</span></div>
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
                            <td><ClassName raw={c.name} /></td>
                            <td className="cl-mut">{lvl === 'Dual Credit' ? 'Dual' : lvl}</td>
                            <td className="cl-mut">{termLabel(sem.semester, idx)}</td>
                            <td className="r">{/^\d/.test((c.grade ?? '').trim()) ? <GradeText avg={c.grade} /> : c.grade ? <GradeLetter grade={c.grade} /> : '-'}</td>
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
