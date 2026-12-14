'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { TabControl } from '../classes-context'
import { ClEmpty, ClError, ClSkeleton, Mk, fmtAvg, letterFromAvg } from '../cl-shared'
import { CloseIcon7, PlusIcon7 } from '@/components/v7/icons'
import {
  LEVELS, detectLevel, fmt2, gpaWithSemester, gradePoints, portalGpaHasSemester,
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
  /** Made up here with "Add a class", not on the portal. */
  added?: boolean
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
  const [systemType, setSystemType] = useState<string | null>(null)

  // Levels the student set by hand, keyed by course name and saved to their account,
  // so a class they marked AP stays AP until they change it.
  const levelOverrides = useRef<Record<string, CourseLevel>>({})
  const [levelSaveError, setLevelSaveError] = useState(false)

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
      setSystemType(gpaJson.systemType ?? null)

      // 2. Seed the simulator with this semester's classes, each at the level the
      //    student saved for it, else the level read from its name. A failed
      //    levels fetch falls back to the names rather than blocking the page.
      const [classwork, saved] = await Promise.all([
        api.portalClasswork(),
        api.courseLevels().catch(() => null),
      ])
      if (saved) levelOverrides.current = saved.levels ?? {}
      setSimCourses((classwork.classes ?? []).map((c, i) => {
        const avg = parseFloat(c.average ?? '')
        const original = isNaN(avg) ? 0 : avg
        const name = c.name ?? ''
        return {
          id: `sim-${i}`,
          name,
          level: levelOverrides.current[name] ?? detectLevel(name),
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

  // Project the GPA from the real cumulative GPA, NOT by averaging the synced
  // courses on their own, which would ignore every earlier semester baked into
  // the portal's figure. HAC's figure covers finished semesters only, so this
  // semester's classes are added on top of it (all of them, at their what-if
  // averages); see gpaWithSemester.
  const hasSemester = portalGpaHasSemester(systemType)
  const baseFor = (type: GpaType) => (type === 'weighted' ? exactWeightedGpa : exactUnweightedGpa)
  function gpaAt(type: GpaType, avg: (c: SimCourse) => number): number {
    const base = baseFor(type)
    if (base === null) return 0
    const g = gpaWithSemester(
      base, courseCount,
      simCourses.map(c => ({ level: c.level, from: c.originalAverage, to: c.added ? effectiveAverage(c) : avg(c), added: c.added })),
      type, hasSemester,
    )
    return Math.round(g * 1000) / 1000
  }

  const baselineGpa = baseFor(gpaType) ?? 0
  const simGPA = gpaAt(gpaType, effectiveAverage)
  // HAC: what this semester does at the averages the classes have right now.
  const nowGpa = gpaAt(gpaType, c => c.originalAverage)
  const delta = Math.round(simGPA * 100) - Math.round(baselineGpa * 100)
  const counted = simCourses.filter(c => effectiveAverage(c) > 0).length
  const edits = simCourses.filter(isEdited)

  const updateAverage = (id: string, value: string) =>
    setSimCourses(prev => prev.map(c => c.id === id ? { ...c, projected: value.replace(/[^\d.]/g, '') } : c))
  const nextAdded = useRef(1)
  function addClass() {
    const n = nextAdded.current++
    setSimCourses(prev => [...prev, { id: `added-${n}`, name: '', level: 'Regular', originalAverage: 0, projected: '', added: true }])
  }
  const removeClass = (id: string) => setSimCourses(prev => prev.filter(c => c.id !== id))
  const renameClass = (id: string, name: string) =>
    setSimCourses(prev => prev.map(c => c.id === id ? { ...c, name } : c))

  function updateLevel(id: string, level: CourseLevel) {
    const course = simCourses.find(c => c.id === id)
    setSimCourses(prev => prev.map(c => c.id === id ? { ...c, level } : c))
    // Added classes live only on this page; only portal classes save their level.
    if (!course?.name || course.added) return
    // Only keep a level that differs from what the name says; picking the
    // name's own level again clears the saved choice.
    const next = { ...levelOverrides.current }
    if (level === detectLevel(course.name)) delete next[course.name]
    else next[course.name] = level
    levelOverrides.current = next
    setLevelSaveError(false)
    api.saveCourseLevels(next).catch(() => setLevelSaveError(true))
  }
  const resetAll = () => setSimCourses(prev => prev
    .filter(c => !c.added)
    .map(c => ({ ...c, projected: c.originalAverage > 0 ? String(c.originalAverage) : '' })))
  const addedCount = simCourses.filter(c => c.added).length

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

  const changes = edits.length
    ? `${edits.length} ${edits.length > 1 ? 'changes' : 'change'}: ${edits.map(c => c.added
      ? `${c.name.trim() || 'a new class'} added at ${fmtAvg(effectiveAverage(c))}`
      : `${c.name} ${fmtAvg(c.originalAverage)} to ${fmtAvg(effectiveAverage(c))}`).join(', ')}.`
    : 'Change an average to see what it does to your GPA.'
  const note = hasSemester
    ? changes
    : `Your portal GPA counts finished semesters only. The new number adds this semester's ${counted} ${counted === 1 ? 'class' : 'classes'}${edits.length ? '' : ' at their current averages'}. ${
      edits.length ? `${changes} At current averages it would be ${fmt2(nowGpa)}.` : changes}`

  return (
    <>
      {control}

      <div className="t7-panel cl-wih">
        <div>
          <small>Cumulative GPA, {gpaType}{hasSemester ? '' : ', then with this semester'}</small>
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
        <button type="button" className="t7-btn" onClick={resetAll} disabled={edits.length === 0 && addedCount === 0}>Clear all</button>
      </div>

      {levelSaveError ? (
        <p className="cl-pgn" role="alert">Could not save that level. It will reset next time you sign in. Try changing it again.</p>
      ) : null}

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
                  const label = c.name.trim() || 'new class'
                  return (
                    <tr key={c.id}>
                      <td>
                        {c.added ? (
                          <div className="cl-cn cl-cn-s cl-wi-new">
                            <input
                              className="t7-in"
                              value={c.name}
                              placeholder="Class name"
                              aria-label="Name of the added class"
                              onChange={e => renameClass(c.id, e.target.value)}
                            />
                            <button type="button" className="t7-x" aria-label={`Remove ${label}`} onClick={() => removeClass(c.id)}><CloseIcon7 /></button>
                          </div>
                        ) : (
                          <div className="cl-cn cl-cn-s"><Mk name={c.name} /><span>{c.name}</span></div>
                        )}
                      </td>
                      <td>
                        <select
                          className="t7-in"
                          value={c.level}
                          disabled={gpaType === 'unweighted'}
                          title={gpaType === 'unweighted' ? 'Level only counts toward the weighted GPA' : 'Fix the level if it was detected wrong'}
                          aria-label={`Level for ${label}`}
                          onChange={e => updateLevel(c.id, e.target.value as CourseLevel)}
                        >
                          {LEVELS.map(l => <option key={l} value={l}>{l === 'Dual Credit' ? 'Dual' : l}</option>)}
                        </select>
                      </td>
                      <td className="r">
                        {c.added ? <span className="cl-mut">New</span> : (
                          <>
                            <span className="cl-avg cl-num">{fmtAvg(c.originalAverage)}</span>
                            <span className="cl-mut cl-lt">{letterFromAvg(c.originalAverage)}</span>
                          </>
                        )}
                      </td>
                      <td>
                        <input
                          className="t7-in n"
                          inputMode="decimal"
                          value={c.projected}
                          placeholder={c.added ? '0 to 100' : fmtAvg(c.originalAverage)}
                          aria-label={`What-if average for ${label}`}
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
        <ClEmpty title="No classes to try" body="Your classes have not synced yet. You can still add one below." />
      )}

      <button type="button" className="t7-btn cl-wi-addc" onClick={addClass}><PlusIcon7 />Add a class</button>

      <p className="cl-pgn">
        {gpaType === 'weighted'
          ? 'Weighted scale: an A is worth 5.0 in AP and Pre-AP, 4.5 in dual credit and 4.0 in regular classes. '
          : 'Unweighted scale: every course uses the regular scale (A is 4.0, B is 3.0, C is 2.0, D is 1.0). '}
        {hasSemester ? '' : 'This semester\'s classes are added to your GPA, each counting the same as a finished course. '}
        Courses are synced from your portal. A level you change is saved to your account and kept until you change it. Type a projected average from 0 to 100 to see how it changes your GPA. An added class counts as one more course once it has an average, and is not saved.
      </p>
    </>
  )
}
