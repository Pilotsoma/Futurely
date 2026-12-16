'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { TabControl } from '../classes-context'
import { ClListbox, ClSeg, ClassName, DeltaFlash, GpaHide, GrowBar, Roll, Tip, useArmed } from '../cl-motion'
import { ClEmpty, ClError, ClSkeleton, displayClass, fmtAvg, isLowGrade, letterFromAvg } from '../cl-shared'
import GradeLetter from '@/components/ui/GradeLetter'
import { CloseIcon7, PlusIcon7 } from '@/components/v7/icons'
import {
  LEVELS, detectLevel, fmt2, gpaWithSemester, gradePoints, portalGpaHasSemester,
  type CourseLevel, type GpaType,
} from '../gpa-math'
import {
  findSameClass, parseAvg, periodValues, periodsEdited, resetPeriods, semesterAverage, semesterPeriods,
  withSemesterAverage, type PeriodGrade,
} from '../semester-math'
import ClassicWhatIfPage from '../_classic/WhatIfPage'
import { useUiLook } from '@/lib/uiLook'

interface SimCourse {
  id: string
  name: string
  level: CourseLevel
  /** This semester's grading periods, for a class from the portal. Empty for an added class. */
  periods: PeriodGrade[]
  /** An added class's average as typed. */
  projected: string
  /** Made up here with "Add a class", not on the portal. */
  added?: boolean
}

/** The semester average at the portal's grades (0 when there are none). */
function originalAverage(c: SimCourse): number {
  return c.added ? 0 : semesterAverage(c.periods, false) ?? 0
}

/** The semester average being tried: the periods as edited, or an added class's typed average. */
function effectiveAverage(c: SimCourse): number {
  if (!c.added) return semesterAverage(c.periods) ?? 0
  const v = parseFloat(c.projected)
  return Number.isFinite(v) && c.projected.trim() !== '' ? Math.max(0, Math.min(100, v)) : 0
}

const isEdited = (c: SimCourse) => (c.added ? effectiveAverage(c) > 0 : periodsEdited(c.periods))

const round2 = (n: number) => Math.round(n * 100) / 100

type Classwork = Awaited<ReturnType<typeof api.portalClasswork>>

/** One period's grade for a class, from that period's classwork. */
const gradeIn = (cw: Classwork, name: string) => parseAvg(findSameClass(cw.classes ?? [], name)?.average)

/** Put a period's newly read grade in, keeping a grade the student typed over it. */
function withOriginal(p: PeriodGrade, original: number | null): PeriodGrade {
  const untouched = p.typed.trim() === '' || parseFloat(p.typed) === p.original
  return { ...p, original, typed: untouched ? (original !== null ? String(original) : '') : p.typed }
}

/** "1st Six Weeks" to "1st six weeks"; short names ("Q1") stay as they are. */
const periodName = (p: string) => p.replace(/\b(Six|Nine|Weeks?)\b/g, w => w.toLowerCase())

// ── Slider over the letter bands ─────────────────────────────────────────────
/** The slider runs 50 to 100: below 50 every average is an F worth nothing. */
const SL_MIN = 50
const SL_MAX = 100
const BANDS: Array<{ l: string; b: string }> = [
  { l: 'F', b: 'f' }, { l: 'D', b: 'd' }, { l: 'C', b: 'c' }, { l: 'B', b: 'b' }, { l: 'A', b: 'a' },
]
/** 0..1 along the slider; the thumb's centre travels inset by its half width, as does everything drawn under it. */
const slPos = (v: number) => (Math.max(SL_MIN, Math.min(SL_MAX, v)) - SL_MIN) / (SL_MAX - SL_MIN)
const along = (p: number) => `calc(var(--th) / 2 + (100% - var(--th)) * ${p})`

function bandOf(n: number): string | undefined {
  if (!(n > 0)) return undefined
  return n >= 90 ? 'a' : n >= 80 ? 'b' : n >= 70 ? 'c' : n >= 60 ? 'd' : 'f'
}

/** Where the GPA sits on its scale, now and in the what-if. */
function GpaScale({ from, to, max }: { from: number; to: number; max: number }) {
  const MIN = 2
  const pos = (g: number) => Math.max(0, Math.min(1, (g - MIN) / (max - MIN))) * 100
  const a = pos(from)
  const b = pos(to)
  const dir = to > from ? 'up' : to < from ? 'dn' : ''
  return (
    <div className={`cw-scale ${dir}`} aria-hidden="true">
      <div className="cw-scale-t">
        {/* Transforms only: the track grows in once, the range and the dots glide. */}
        <GrowBar id="cw-scale-track" value={1} className="cw-scale-bg" />
        <i className="cw-scale-m" style={{ transform: `translateX(${Math.min(a, b)}%) scaleX(${Math.abs(b - a) / 100})` }} />
        <span className="cw-scale-p" style={{ transform: `translateX(${a}%)` }}><i className="cw-scale-was" /></span>
        <span className="cw-scale-p" style={{ transform: `translateX(${b}%)` }}><i className="cw-scale-now" /></span>
      </div>
      <div className="cw-scale-l cl-num">
        {Array.from({ length: max - MIN + 1 }, (_, i) => MIN + i).map(n => (
          <span key={n} style={{ left: `${pos(n)}%` }}>{n.toFixed(1)}</span>
        ))}
      </div>
    </div>
  )
}

/** The classic look by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function WhatIfGpaPage() {
  return useUiLook() === 'sky' ? <SkyWhatIfGpaPage /> : <ClassicWhatIfPage />
}

function SkyWhatIfGpaPage() {
  const [simCourses, setSimCourses] = useState<SimCourse[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [empty, setEmpty] = useState(false)
  const [resyncing, setResyncing] = useState(false)
  const [gpaType, setGpaType] = useState<GpaType>('weighted')
  // Numbers roll only for the student's own changes, not while the page loads.
  const [armed, arm] = useArmed()
  // A slider drag: the GPA's own note shows the change then, with no flash beside it.
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    if (!dragging) return
    const end = () => setDragging(false)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => { window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end) }
  }, [dragging])

  // Exact GPAs from the portal (same source as Today)
  const [exactWeightedGpa, setExactWeightedGpa] = useState<number | null>(null)
  const [exactUnweightedGpa, setExactUnweightedGpa] = useState<number | null>(null)
  const [courseCount, setCourseCount] = useState(0)
  const [systemType, setSystemType] = useState<string | null>(null)

  // Levels the student set by hand, keyed by course name and saved to their account,
  // so a class they marked AP stays AP until they change it.
  const levelOverrides = useRef<Record<string, CourseLevel>>({})
  const [levelSaveError, setLevelSaveError] = useState(false)

  // Earlier grading periods load after the page shows; a reload ignores an older load's results.
  const loadGen = useRef(0)
  const [earlierLoading, setEarlierLoading] = useState(false)
  const [failedPeriods, setFailedPeriods] = useState<string[]>([])
  const currentPeriod = useRef('')
  const lastFetch = useRef(0)
  // A semester average being typed, by class, until it is entered.
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const setPeriodGrade = useCallback((period: string, cw: Classwork) => {
    setSimCourses(prev => prev.map(c => c.added ? c : {
      ...c,
      periods: c.periods.map(p => (p.name === period ? withOriginal(p, gradeIn(cw, c.name)) : p)),
    }))
  }, [])

  // Earlier periods are finished, so their grades come once, one at a time
  // (the portal answers one page at a time per sign-in).
  const loadEarlier = useCallback(async (periods: string[], gen: number) => {
    const failed: string[] = []
    for (const period of periods) {
      try {
        const cw = await api.portalClasswork(period)
        if (gen !== loadGen.current) return
        // A portal that ignores the period sends the current one back: not this period's grades.
        if (cw.currentPeriod && cw.currentPeriod !== period) { failed.push(period); continue }
        setPeriodGrade(period, cw)
      } catch {
        if (gen !== loadGen.current) return
        failed.push(period)
      }
    }
    setFailedPeriods(failed)
    setEarlierLoading(false)
  }, [setPeriodGrade])

  const load = useCallback(async () => {
    const gen = ++loadGen.current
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
      lastFetch.current = Date.now()
      const now = classwork.currentPeriod ?? ''
      currentPeriod.current = now
      const semester = semesterPeriods(classwork.availablePeriods ?? [], now)
      const at = semester.indexOf(now)
      const earlier = at > 0 ? semester.slice(0, at) : []
      setDrafts({})
      setFailedPeriods([])
      setEarlierLoading(earlier.length > 0)
      setSimCourses((classwork.classes ?? []).map((c, i) => {
        const name = c.name ?? ''
        const nowAvg = parseAvg(c.average)
        const periods: PeriodGrade[] = (semester.length ? semester : ['']).map((p, j) => {
          const current = semester.length === 0 || j === at
          const original = current ? nowAvg : null
          return { name: p, original, typed: original !== null ? String(original) : '', current, future: semester.length > 0 && j > at }
        })
        return { id: `sim-${i}`, name, level: levelOverrides.current[name] ?? detectLevel(name), periods, projected: '' }
      })
        // Classes with no average go last; the rest keep the portal's order (sort is stable).
        .sort((a, b) => Number(originalAverage(a) <= 0) - Number(originalAverage(b) <= 0)))
      if (earlier.length) void loadEarlier(earlier, gen)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load data')
    } finally {
      setLoading(false)
    }
  }, [loadEarlier])

  useEffect(() => { load() }, [load])

  // The current period's grades change as work is graded: read them again when
  // the student comes back to the page, and the semester averages follow.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastFetch.current < 60_000) return
      lastFetch.current = Date.now()
      const gen = loadGen.current
      api.portalClasswork().then(cw => {
        if (gen !== loadGen.current || (cw.currentPeriod ?? '') !== currentPeriod.current) return
        setSimCourses(prev => prev.map(c => c.added ? c : {
          ...c,
          periods: c.periods.map(p => (p.current ? withOriginal(p, gradeIn(cw, c.name)) : p)),
        }))
      }).catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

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
      simCourses.map(c => ({ level: c.level, from: originalAverage(c), to: c.added ? effectiveAverage(c) : avg(c), added: c.added })),
      type, hasSemester,
    )
    return Math.round(g * 1000) / 1000
  }

  const baselineGpa = baseFor(gpaType) ?? 0
  const simGPA = gpaAt(gpaType, effectiveAverage)
  // HAC: what this semester does at the averages the classes have right now.
  const nowGpa = gpaAt(gpaType, originalAverage)
  const delta = Math.round(simGPA * 100) - Math.round(baselineGpa * 100)
  const counted = simCourses.filter(c => effectiveAverage(c) > 0).length
  const edits = simCourses.filter(isEdited)

  const clean = (v: string) => v.replace(/[^\d.]/g, '')
  // An added class: its one average. A portal class: the semester average, reached by
  // changing only the current grading period.
  const setAverage = (id: string, value: number) =>
    setSimCourses(prev => prev.map(c => c.id !== id ? c
      : c.added ? { ...c, projected: String(value) } : { ...c, periods: withSemesterAverage(c.periods, value) }))
  const updateProjected = (id: string, value: string) =>
    setSimCourses(prev => prev.map(c => c.id === id ? { ...c, projected: clean(value) } : c))
  const updatePeriod = (id: string, period: string, value: string) =>
    setSimCourses(prev => prev.map(c => c.id !== id ? c
      : { ...c, periods: c.periods.map(p => (p.name === period ? { ...p, typed: clean(value) } : p)) }))
  const dropDraft = (id: string) => setDrafts(prev => { const next = { ...prev }; delete next[id]; return next })
  function commitDraft(id: string) {
    const raw = drafts[id]
    dropDraft(id)
    if (raw === undefined || raw.trim() === '') return
    const v = parseFloat(raw)
    if (Number.isFinite(v)) setAverage(id, Math.max(0, Math.min(100, v)))
  }
  const nextAdded = useRef(1)
  function addClass() {
    const n = nextAdded.current++
    setSimCourses(prev => [...prev, { id: `added-${n}`, name: '', level: 'Regular', periods: [], projected: '', added: true }])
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
  const resetAll = () => {
    setDrafts({})
    setSimCourses(prev => prev.filter(c => !c.added).map(c => ({ ...c, periods: resetPeriods(c.periods) })))
  }
  const resetOne = (id: string) => {
    dropDraft(id)
    setSimCourses(prev => prev.map(c => c.id === id ? { ...c, periods: resetPeriods(c.periods) } : c))
  }
  const addedCount = simCourses.filter(c => c.added).length

  const control = (
    <TabControl>
      <ClSeg
        group="cl-gpa-type"
        label="GPA type"
        value={gpaType}
        options={[{ value: 'weighted', label: 'Weighted' }, { value: 'unweighted', label: 'Unweighted' }]}
        onChange={setGpaType}
      />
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
      : `${displayClass(c.name)} ${fmtAvg(round2(originalAverage(c)))} to ${fmtAvg(round2(effectiveAverage(c)))}`).join(', ')}.`
    : 'Drag a class, or change a grading period, to see what it does to your GPA.'
  const note = hasSemester
    ? changes
    : `Your portal GPA counts finished semesters only. The new number adds this semester's ${counted} ${counted === 1 ? 'class' : 'classes'}${edits.length ? '' : ' at their current averages'}. ${
      edits.length ? `${changes} At current averages it would be ${fmt2(nowGpa)}.` : changes}`
  const scaleMax = gpaType === 'weighted' ? 5 : 4

  return (
    <div className="cl-arm" {...arm}>
      {control}

      <section className="t7-panel cw-sum" aria-label="Your GPA with these changes">
        <div className="cw-sum-n">
          <small>Cumulative GPA, {gpaType}{hasSemester ? '' : ', then with this semester'}</small>
          <div className="cw-big" aria-live="polite">
            <span className="cw-bn">
              <GpaHide as="b" className="cl-num" text={fmt2(simGPA)}><Roll value={simGPA} armed={armed} /></GpaHide>
              <DeltaFlash value={Math.round(simGPA * 100) / 100} delta={delta / 100} armed={armed} paused={dragging} />
            </span>
            <span className={`cw-d${delta > 0 ? ' up' : delta < 0 ? ' dn' : ''}`}>
              {delta > 0 ? `up ${fmt2(delta / 100)}` : delta < 0 ? `down ${fmt2(Math.abs(delta) / 100)}` : 'no change'}
            </span>
          </div>
          <span className="cw-was">from <GpaHide as="b" className="cl-num" text={fmt2(baselineGpa)}><Roll value={baselineGpa} armed={armed} /></GpaHide></span>
        </div>
        <div className="cw-sum-s">
          <GpaScale from={baselineGpa} to={simGPA} max={scaleMax} />
          <p aria-live="polite">{note}</p>
        </div>
        <button type="button" className="t7-btn" onClick={resetAll} disabled={edits.length === 0 && addedCount === 0}>Clear all</button>
      </section>

      {failedPeriods.length ? (
        <p className="cl-pgn" role="alert">
          Could not load {failedPeriods.join(' and ')}, so {failedPeriods.length > 1 ? 'they are' : 'it is'} left out of the semester averages. Type a grade into {failedPeriods.length > 1 ? 'those periods' : 'that period'} to count {failedPeriods.length > 1 ? 'them' : 'it'}.
        </p>
      ) : null}

      {levelSaveError ? (
        <p className="cl-pgn" role="alert">Could not save that level. It will reset next time you sign in. Try changing it again.</p>
      ) : null}

      <section className="t7-panel cw-list" aria-label="Classes">
        {simCourses.length > 0 ? (
          <>
            <div className="cw-h" aria-hidden="true">
              <span>Class</span><span>Semester average</span><span /><span className="r">Grade points</span>
            </div>
            {simCourses.map(c => {
              const eff = effectiveAverage(c)
              const orig = originalAverage(c)
              const p0 = orig > 0 ? gradePoints(orig, c.level, gpaType) : 0
              const p1 = eff > 0 ? gradePoints(eff, c.level, gpaType) : 0
              const label = (c.added ? c.name.trim() : displayClass(c.name)) || 'new class'
              const edited = isEdited(c)
              const counts = eff > 0
              // The slider would solve against periods still on their way in.
              const busy = !c.added && earlierLoading && c.periods.some(p => !p.current && !p.future && p.original === null)
              return (
                <div key={c.id} className={`cw-r${edited ? ' ed' : ''}${c.added ? ' add' : ''}`}>
                  <div className="cw-c">
                    {c.added ? (
                      <div className="cw-new">
                        <input className="t7-in" value={c.name} placeholder="Class name" aria-label="Name of the added class" onChange={e => renameClass(c.id, e.target.value)} />
                        <button type="button" className="t7-x" aria-label={`Remove ${label}`} onClick={() => removeClass(c.id)}><CloseIcon7 /></button>
                      </div>
                    ) : (
                      <b><ClassName raw={c.name} /></b>
                    )}
                    <Tip text={gpaType === 'unweighted' ? 'Level only counts toward the weighted GPA' : 'Fix the level if it was detected wrong'}>
                      <span className="cw-lv-w">
                        <ClListbox
                          className="cw-lv"
                          value={c.level}
                          disabled={gpaType === 'unweighted'}
                          label={`Level for ${label}`}
                          options={LEVELS.map(l => ({ value: l, label: l === 'Dual Credit' ? 'Dual credit' : l }))}
                          onChange={v => updateLevel(c.id, v as CourseLevel)}
                        />
                      </span>
                    </Tip>
                  </div>

                  <div className="cw-sl">
                    <div className="cw-zones" aria-hidden="true">
                      {BANDS.map(z => <i key={z.l} data-b={z.b}><span>{z.l}</span></i>)}
                    </div>
                    {!c.added && orig > 0 ? (
                      <i className="cw-now" style={{ left: along(slPos(orig)) }} aria-hidden="true" />
                    ) : null}
                    <input
                      onPointerDown={() => setDragging(true)}
                      type="range"
                      min={SL_MIN}
                      max={SL_MAX}
                      step={0.5}
                      value={counts ? Math.max(SL_MIN, eff) : SL_MIN}
                      data-b={bandOf(eff)}
                      className={counts ? undefined : 'unset'}
                      disabled={busy}
                      aria-label={c.added ? `What-if average for ${label}` : `Semester average for ${label}`}
                      aria-valuetext={counts ? `${fmtAvg(round2(eff))}, ${letterFromAvg(eff)}` : 'Not set'}
                      onChange={e => setAverage(c.id, parseFloat(e.target.value))}
                    />
                  </div>

                  <div className="cw-av">
                    {c.added ? (
                      <input
                        className="t7-in n"
                        inputMode="decimal"
                        value={c.projected}
                        placeholder="0-100"
                        aria-label={`What-if average for ${label}, typed`}
                        onChange={e => updateProjected(c.id, e.target.value)}
                      />
                    ) : (
                      <input
                        className="t7-in n"
                        inputMode="decimal"
                        value={drafts[c.id] ?? (counts ? String(round2(eff)) : '')}
                        placeholder="-"
                        disabled={busy}
                        aria-label={`Semester average for ${label}, typed. Changes the current grading period.`}
                        onChange={e => setDrafts(prev => ({ ...prev, [c.id]: clean(e.target.value) }))}
                        onBlur={() => commitDraft(c.id)}
                        onKeyDown={e => { if (e.key === 'Enter') commitDraft(c.id); else if (e.key === 'Escape') dropDraft(c.id) }}
                      />
                    )}
                    <span className={`cw-lt${counts && isLowGrade(eff) ? ' low' : ''}`}>{counts ? <GradeLetter grade={letterFromAvg(eff)} avg={eff} empty="" /> : ''}</span>
                    {edited && !c.added ? (
                      <button type="button" className="cw-undo" onClick={() => resetOne(c.id)} aria-label={`Put ${label} back to ${fmtAvg(round2(orig))}`}>
                        was {fmtAvg(round2(orig))}
                      </button>
                    ) : c.added ? <small className="cw-hint">{counts ? 'Added' : 'Not counted yet'}</small> : null}
                  </div>

                  <div className={`cw-pt cl-num${p1 > p0 ? ' up' : p1 < p0 ? ' dn' : ''}`}>
                    {c.added || p1 === p0 ? <b><Roll value={p1} digits={1} armed={armed} /></b> : (
                      <><span>{p0.toFixed(1)}</span><i aria-hidden="true">→</i><b><Roll value={p1} digits={1} armed={armed} /></b></>
                    )}
                  </div>

                  {c.periods.length > 1 ? (
                    <div className="cw-gp" role="group" aria-label={`Grading periods for ${label}`}>
                      {c.periods.map((p, j) => {
                        const pending = earlierLoading && !p.current && !p.future && p.original === null
                        const shown = periodValues(c.periods)[j]
                        const changed = p.typed.trim() !== '' && parseFloat(p.typed) !== p.original
                        return (
                          <label key={p.name} className={`cw-gp-i${p.current ? ' now' : ''}${changed ? ' ed' : ''}`}>
                            <span>{periodName(p.name)}{p.current ? <em> now</em> : null}</span>
                            <input
                              className="t7-in n"
                              inputMode="decimal"
                              value={p.typed}
                              disabled={pending}
                              placeholder={pending ? '…' : shown !== null ? fmtAvg(round2(shown)) : '-'}
                              data-b={bandOf(shown ?? 0)}
                              aria-label={`${p.name} grade for ${label}${p.future && p.typed.trim() === '' ? ', counted at the current period\'s grade until you type one' : ''}`}
                              onChange={e => updatePeriod(c.id, p.name, e.target.value)}
                            />
                          </label>
                        )
                      })}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </>
        ) : (
          <ClEmpty title="No classes to try" body="Your classes have not synced yet. You can still add one below." cta={false} />
        )}
        <button type="button" className="cw-add" onClick={addClass}><PlusIcon7 />Add a class</button>
      </section>

      <p className="cl-pgn">
        {gpaType === 'weighted'
          ? 'Weighted scale: an A is worth 5.0 in AP and Pre-AP, 4.5 in dual credit and 4.0 in regular classes. '
          : 'Unweighted scale: every course uses the regular scale (A is 4.0, B is 3.0, C is 2.0, D is 1.0). '}
        {hasSemester ? '' : 'This semester\'s classes are added to your GPA, each counting the same as a finished course. '}
        Each class shows its semester average: the mean of this semester&apos;s grading periods, with the current one at its grade right now and any period still to come counted at that same grade. Change any period&apos;s grade, or drag the slider to set the semester average, which changes only the current period. Courses are synced from your portal. A level you change is saved to your account and kept until you change it. An added class counts as one more course once it has an average, and is not saved.
      </p>
    </div>
  )
}
