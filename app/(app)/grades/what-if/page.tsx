'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { TabControl } from '../classes-context'
import { ClEmpty, ClError, ClSkeleton, Mk, fmtAvg, letterFromAvg } from '../cl-shared'
import {
  LEVELS, detectLevel, fmt2, gradePoints,
  type CourseLevel, type GpaType,
} from '../gpa-math'

interface SimCourse {
  id: string
  name: string
  level: CourseLevel
  /** What the portal reports now. */
  originalAverage: number
  /** The projected average as typed. Empty means "no change". */
  projected: string
}

/** The projected average, or the real one while the field is empty or unreadable. */
function effectiveAverage(c: SimCourse): number {
  const v = parseFloat(c.projected)
  return Number.isFinite(v) && c.projected.trim() !== '' ? Math.max(0, Math.min(100, v)) : c.originalAverage
}

const isEdited = (c: SimCourse) => effectiveAverage(c) !== c.originalAverage

export default function WhatIfGpaPage() {
  const [simCourses, setSimCourses] = useState<SimCourse[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [empty, setEmpty] = useState(false)
  const [resyncing, setResyncing] = useState(false)
  const [gpaType, setGpaType] = useState<GpaType>('weighted')

  // Exact GPAs from the portal (same source as Today)
  const [exactWeightedGpa, setExactWeightedGpa] = useState<number | null>(null)
  const [exactUnweightedGpa, setExactUnweightedGpa] = useState<number | null>(null)
  const [courseCount, setCourseCount] = useState(0)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    setEmpty(false)
    try {
      // 1. Exact GPAs from the portal (what the portal calculates, not recomputed)
      const gpaJson = await api.portalGpa()
      if (gpaJson.unweightedGpa === null && gpaJson.weightedGpa === null) {
        setEmpty(true)
        return
      }
      setExactWeightedGpa(gpaJson.weightedGpa)
      setExactUnweightedGpa(gpaJson.unweightedGpa)
      setCourseCount(gpaJson.courseCount)

      // 2. Seed the simulator with this semester's classes, each at its real synced level.
      const classwork = await api.portalClasswork()
      setSimCourses((classwork.classes ?? []).map((c, i) => {
        const avg = parseFloat(c.average ?? '')
        const original = isNaN(avg) ? 0 : avg
        return {
          id: `sim-${i}`,
          name: c.name ?? '',
          level: detectLevel(c.name ?? ''),
          originalAverage: original,
          projected: original > 0 ? String(original) : '',
        }
      }))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load data')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function handleResync() {
    setResyncing(true)
    setError(null)
    try {
      await api.portalSyncProfile()
      await load()
    } catch {
      setError('Resync failed. Try again.')
    } finally {
      setResyncing(false)
    }
  }

  // Project the simulated GPA by swapping each edited course's grade-point
  // contribution in and out of the real cumulative GPA, NOT by averaging
  // the synced courses on their own, which would ignore all prior semesters'
  // history baked into the exact portal GPA and produce a bogus number.
  // A course left unchanged falls back to its real synced average, so the
  // projection only shifts for the courses the user actually edited.
  function calcSimulatedGpa(type: GpaType): number {
    const base = type === 'weighted' ? exactWeightedGpa : exactUnweightedGpa
    if (base === null || courseCount === 0) return 0
    const originalPts = simCourses.reduce((sum, c) =>
      sum + (c.originalAverage > 0 ? gradePoints(c.originalAverage, c.level, type) : 0), 0)
    const projectedPts = simCourses.reduce((sum, c) => {
      const eff = effectiveAverage(c)
      return sum + (eff > 0 ? gradePoints(eff, c.level, type) : 0)
    }, 0)
    const otherPoints = base * courseCount - originalPts
    return Math.round(((otherPoints + projectedPts) / courseCount) * 1000) / 1000
  }

  const baselineGpa = (gpaType === 'weighted' ? exactWeightedGpa : exactUnweightedGpa) ?? 0
  const simGPA = calcSimulatedGpa(gpaType)
  const delta = Math.round(simGPA * 100) - Math.round(baselineGpa * 100)
  const edits = simCourses.filter(isEdited)

  const updateAverage = (id: string, value: string) =>
    setSimCourses(prev => prev.map(c => c.id === id ? { ...c, projected: value.replace(/[^\d.]/g, '') } : c))
  const updateLevel = (id: string, level: CourseLevel) =>
    setSimCourses(prev => prev.map(c => c.id === id ? { ...c, level } : c))
  const resetAll = () => setSimCourses(prev => prev.map(c => ({ ...c, projected: c.originalAverage > 0 ? String(c.originalAverage) : '' })))

  const control = (
    <TabControl>
      <div className="t7-vs" role="group" aria-label="GPA type">
        <button type="button" className={gpaType === 'weighted' ? 'on' : undefined} aria-pressed={gpaType === 'weighted'} onClick={() => setGpaType('weighted')}>Weighted</button>
        <button type="button" className={gpaType === 'unweighted' ? 'on' : undefined} aria-pressed={gpaType === 'unweighted'} onClick={() => setGpaType('unweighted')}>Unweighted</button>
      </div>
    </TabControl>
  )

  if (loading) return <>{control}<ClSkeleton rows={7} label="Opening the GPA calculator" /></>
  if (error) return <>{control}<ClError message={error} onRetry={load} onResync={handleResync} resyncing={resyncing} /></>
  if (empty || courseCount === 0) {
    return <>{control}<ClEmpty title="No GPA data yet" body="Connect your school portal and your GPA will show up here, ready to play with." /></>
  }

  const note = edits.length
    ? `${edits.length} ${edits.length > 1 ? 'changes' : 'change'}: ${edits.map(c => `${c.name} ${fmtAvg(c.originalAverage)} to ${fmtAvg(effectiveAverage(c))}`).join(', ')}.`
    : 'Change an average to see what it does to your GPA.'

  return (
    <>
      {control}

      <div className="t7-panel cl-wih">
        <div>
          <small>Cumulative GPA, {gpaType}</small>
          <div className="cl-wig cl-gv" aria-live="polite">
            <span className="was">{fmt2(baselineGpa)}</span>
            <em>to</em>
            <span>{fmt2(simGPA)}</span>
            <em className={delta > 0 ? 'up' : delta < 0 ? 'dn' : undefined}>
              {delta > 0 ? `up ${fmt2(delta / 100)}` : delta < 0 ? `down ${fmt2(Math.abs(delta) / 100)}` : 'no change'}
            </em>
          </div>
        </div>
        <p aria-live="polite">{note}</p>
        <button type="button" className="t7-btn" onClick={resetAll} disabled={edits.length === 0}>Clear all</button>
      </div>

      {simCourses.length > 0 ? (
        <div className="cl-tw">
          <div className="cl-scroll">
            <table className="cl-tbl cl-wi-t">
              <thead>
                <tr>
                  <th>Class</th>
                  <th>Level</th>
                  <th className="r">Current average</th>
                  <th>What-if average</th>
                  <th className="r">Points now</th>
                  <th className="r">Points, what-if</th>
                </tr>
              </thead>
              <tbody>
                {simCourses.map(c => {
                  const eff = effectiveAverage(c)
                  const p0 = c.originalAverage > 0 ? gradePoints(c.originalAverage, c.level, gpaType) : 0
                  const p1 = eff > 0 ? gradePoints(eff, c.level, gpaType) : 0
                  return (
                    <tr key={c.id}>
                      <td><div className="cl-cn cl-cn-s"><Mk name={c.name} /><span>{c.name}</span></div></td>
                      <td>
                        <select
                          className="t7-in"
                          value={c.level}
                          disabled={gpaType === 'unweighted'}
                          title={gpaType === 'unweighted' ? 'Level only counts toward the weighted GPA' : 'Fix the level if it was detected wrong'}
                          aria-label={`Level for ${c.name}`}
                          onChange={e => updateLevel(c.id, e.target.value as CourseLevel)}
                        >
                          {LEVELS.map(l => <option key={l} value={l}>{l === 'Dual Credit' ? 'Dual' : l}</option>)}
                        </select>
                      </td>
                      <td className="r">
                        <span className="cl-avg cl-num">{fmtAvg(c.originalAverage)}</span>
                        <span className="cl-mut cl-lt">{letterFromAvg(c.originalAverage)}</span>
                      </td>
                      <td>
                        <input
                          className="t7-in n"
                          inputMode="decimal"
                          value={c.projected}
                          placeholder={fmtAvg(c.originalAverage)}
                          aria-label={`What-if average for ${c.name}`}
                          onChange={e => updateAverage(c.id, e.target.value)}
                        />
                      </td>
                      <td className="r cl-num">{p0.toFixed(1)}</td>
                      <td className="r cl-num cl-chg" style={{ color: p1 > p0 ? 'var(--good)' : p1 < p0 ? 'var(--attn)' : 'var(--text-secondary)', fontWeight: p1 === p0 ? 400 : 600 }}>
                        {p1.toFixed(1)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <ClEmpty title="No classes to try" body="Your classes have not synced yet." />
      )}

      <p className="cl-pgn">
        {gpaType === 'weighted'
          ? 'Weighted scale: an A is worth 5.0 in AP and Pre-AP, 4.5 in dual credit and 4.0 in regular classes. '
          : 'Unweighted scale: every course uses the regular scale (A is 4.0, B is 3.0, C is 2.0, D is 1.0). '}
        Courses and their level are synced from your portal. Type a projected average from 0 to 100 to see how it changes your GPA.
      </p>
    </>
  )
}
