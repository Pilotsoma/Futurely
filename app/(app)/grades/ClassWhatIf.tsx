'use client'

import React, { useId, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ASSIGNMENT_TYPES, assignmentPercent, catKey, classAverageWith, detectLevel, fmt2, gpaWithSemester, weightFor,
  type CourseLevel, type ExistingAssignment,
} from './gpa-math'
import { CloseIcon7, PlusIcon7 } from '@/components/v7/icons'
import { useClasses } from './classes-context'
import { ClListbox, GpaHide, Roll, Tip, useArmed } from './cl-motion'

export interface WhatIfAssignment {
  name: string
  category: string
  score: number | null
  totalPoints: number | null
  percentage: string
}

interface Props {
  courseName: string
  average: number
  assignments: WhatIfAssignment[]
  categoryWeights?: Record<string, number>
  /** Every class this semester, this one included, with its average now. */
  semester: Array<{ name: string; average: number }>
  /** Levels the student saved in the GPA what-if, by course name. */
  savedLevels?: Record<string, CourseLevel>
  /** The tries, owned by the class row so the assignment list can add and show them too. */
  hyps: Hyp[]
  setHyps: React.Dispatch<React.SetStateAction<Hyp[]>>
  /** Category weights the student set, owned by the class so its grade makeup and list show them too. Saved to their account. */
  weightTry: WeightTry
  setWeightTry: (w: WeightTry) => void
  /** The last save of the weights failed. */
  weightSaveFailed?: boolean
}

/** Weights (0 to 1) the student set instead of the portal's, keyed by catKey. */
export type WeightTry = Record<string, number>

export interface Hyp {
  id: number
  label: string
  grade: number
  /** The category it counts in (see catKey). */
  type: string
  /** Set when this changes a grade that is already in: its index in `assignments` and its real percent. */
  edit?: { index: number; from: number }
  /** Set when this scores an assignment that is not graded yet: its index in `assignments`. */
  slot?: number
}

let hypSeq = 1
/** Ids for tries, shared by the card and the assignment list so they never collide. */
export const nextHypId = () => hypSeq++

/**
 * How a try on an assignment from the list works. A grade that is in (as points
 * or a percent) is changed; anything else is scored as new. Without points
 * possible it is scored out of 100.
 */
export function tryableAssignment(a: WhatIfAssignment): { kind: 'edit'; pct: number; outOf: number } | { kind: 'upcoming'; outOf: number } {
  const outOf = a.totalPoints !== null && a.totalPoints > 0 ? a.totalPoints : 100
  const pct = assignmentPercent({ score: a.score, total: a.totalPoints, category: a.category, percentage: a.percentage })
  return pct === null ? { kind: 'upcoming', outOf } : { kind: 'edit', pct, outOf }
}

const NEW_PREFIX = 'new:'
const r1 = (n: number) => Math.round(n * 10) / 10
/** A weight as the percent typed in its box, e.g. 0.7 to "70". */
const pctText = (w: number) => String(Math.round(w * 1000) / 10)
/** Green when the new number is higher, red when lower, plain when the same. */
const trend = (d: number) => (d > 0 ? 'cl-up' : d < 0 ? 'cl-dn' : '')

/**
 * The "What if" card inside an expanded class row: score an upcoming assignment
 * (or a new one), or change a grade that is already in, and see the class
 * average, and the cumulative GPA, move.
 */
export default function ClassWhatIf({ courseName, average, assignments, categoryWeights, semester, savedLevels, hyps, setHyps, weightTry, setWeightTry, weightSaveFailed }: Props) {
  const { info } = useClasses()
  const uid = useId()
  const upcoming = useMemo(
    () => assignments
      .map((a, i) => ({ a, i }))
      .filter(({ a }) => a.score === null && a.totalPoints !== null && a.totalPoints > 0),
    [assignments],
  )

  const [pick, setPick] = useState<string>('')
  const [armed, arm] = useArmed()
  const [score, setScore] = useState('')
  const [total, setTotal] = useState('100')
  // What is typed in a weight box while it has focus, so "7" on the way to "70" is not rewritten.
  const [weightDrafts, setWeightDrafts] = useState<Record<string, string>>({})

  // The class's categories: those its assignments use and those the portal weights,
  // else the usual three when there is nothing to go on.
  const cats = useMemo(() => {
    const keys: string[] = []
    const add = (k: string) => { if (!keys.includes(k)) keys.push(k) }
    for (const a of assignments) if ((a.category ?? '').trim()) add(catKey(a.category))
    for (const k of Object.keys(categoryWeights ?? {})) add(catKey(k))
    return keys.length ? keys : [...ASSIGNMENT_TYPES]
  }, [assignments, categoryWeights])
  const baseWeight = (k: string) => weightFor(k, categoryWeights)
  const weightNow = (k: string) => weightTry[k] ?? baseWeight(k)
  const triedWeights = cats.filter(k => weightTry[k] !== undefined)
  const weightSum = cats.every(k => weightNow(k) !== null)
    ? Math.round(cats.reduce((sum, k) => sum + (weightNow(k) as number), 0) * 1000) / 10
    : null

  function typeWeight(k: string, text: string) {
    setWeightDrafts(prev => ({ ...prev, [k]: text }))
    const v = parseFloat(text)
    if (text.trim() === '' || !Number.isFinite(v) || v < 0 || v > 100) return
    const next = { ...weightTry }
    const base = baseWeight(k)
    if (base !== null && Math.abs(v / 100 - base) < 0.0005) delete next[k]
    else next[k] = v / 100
    setWeightTry(next)
  }
  function resetWeights() {
    setWeightDrafts({})
    setWeightTry({})
  }

  const used = new Set(hyps.flatMap(h => (h.slot !== undefined ? [h.slot] : [])))
  const choices = upcoming.filter(({ i }) => !used.has(i))
  // Default selection: the first upcoming assignment not used yet, else a new grade in the class's first category.
  const effectivePick = pick && (pick.startsWith(NEW_PREFIX) || choices.some(c => String(c.i) === pick))
    ? pick
    : choices[0] ? String(choices[0].i) : `${NEW_PREFIX}${cats[0]}`
  const isNew = effectivePick.startsWith(NEW_PREFIX)
  const picked = isNew ? null : assignments[Number(effectivePick)]
  const outOf = isNew ? parseFloat(total) : picked?.totalPoints && picked.totalPoints > 0 ? picked.totalPoints : 0
  const sc = parseFloat(score)
  const canAdd = Number.isFinite(sc) && sc >= 0 && Number.isFinite(outOf) && outOf > 0 && sc <= outOf * 1.5

  function add() {
    if (!canAdd) return
    const type: string = isNew
      ? effectivePick.slice(NEW_PREFIX.length)
      : catKey(picked?.category ?? '')
    const label = isNew ? `New ${type.toLowerCase()} grade` : (picked?.name ?? 'Assignment')
    const slot = isNew ? undefined : Number(effectivePick)
    setHyps(prev => [...prev, { id: nextHypId(), label, grade: (sc / outOf) * 100, type, slot }])
    setScore('')
  }

  const existing: ExistingAssignment[] = assignments.map(a => ({
    score: a.score, total: a.totalPoints, category: a.category, percentage: a.percentage,
  }))
  const changed = hyps.length > 0 || triedWeights.length > 0
  const { simAvg, firstInCat } = changed
    ? classAverageWith(
      existing,
      hyps.filter(h => !h.edit).map(h => ({ grade: h.grade, type: h.type })),
      categoryWeights,
      average,
      new Map(hyps.flatMap(h => (h.edit ? [[h.edit.index, h.grade] as [number, number]] : []))),
      weightTry,
    )
    : { simAvg: average, firstInCat: [] as string[] }

  // Classwork comes from HAC only, and HAC's GPA covers finished semesters, so
  // every class this semester is added on top of it (see gpaWithSemester).
  // "Now" counts them at their current averages; the what-if swaps this
  // class's average for the projected one.
  const transcriptGpa = info.weightedGpa
  const levelOf = (name: string): CourseLevel => savedLevels?.[name] ?? detectLevel(name)
  const self = semester.findIndex(c => c.name === courseName)
  const withSemester = (avgHere: number): number | null => {
    if (transcriptGpa == null) return null
    const courses = semester.map((c, i) => ({ level: levelOf(c.name), from: c.average, to: i === self ? avgHere : c.average }))
    if (self < 0) courses.push({ level: levelOf(courseName), from: average, to: avgHere })
    return gpaWithSemester(transcriptGpa, info.gpaCourseCount, courses, 'weighted', false)
  }
  const gpaNow = withSemester(average)
  const gpaSim = withSemester(simAvg)
  const gpaDelta = gpaNow != null && gpaSim != null ? Math.round(gpaSim * 100) - Math.round(gpaNow * 100) : 0
  const r2 = (n: number) => Math.round(n * 100) / 100
  const weightsKnown = !!categoryWeights

  return (
    <div className="cl-wi" {...arm}>
      <h3>What if I score…</h3>

      <div className="cl-wi-q">
        <div className="cl-wi-sel">
          <ClListbox
            label="Assignment"
            value={effectivePick}
            onChange={setPick}
            options={[
              ...choices.map(({ a, i }) => ({ value: String(i), label: `${a.name}, out of ${a.totalPoints}` })),
              // The class's own categories, so a new grade never lands in one it doesn't have.
              ...cats.map(t => ({
                value: `${NEW_PREFIX}${t}`,
                label: `A new ${t.toLowerCase()} grade${weightNow(t) !== null ? ` (${pctText(weightNow(t) as number)}%)` : ''}`,
              })),
            ]}
          />
        </div>
      </div>
      <div className="cl-wi-q">
        <label htmlFor={`${uid}-s`}>Score</label>
        <input
          id={`${uid}-s`} className="t7-in n" inputMode="decimal" value={score}
          onChange={e => setScore(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') add() }}
          placeholder="e.g. 92"
        />
        <span>out of</span>
        {isNew ? (
          <input className="t7-in n" inputMode="decimal" value={total} onChange={e => setTotal(e.target.value)} aria-label="Points possible" />
        ) : (
          <b className="cl-num">{outOf || '-'}</b>
        )}
        <button type="button" className="t7-btn sm cl-wi-add" onClick={add} disabled={!canAdd}><PlusIcon7 />Add</button>
      </div>

      <p className="cl-wi-fn">To change a grade you already have, click it in the assignment list.</p>

      {hyps.length > 0 ? (
        <ul className="cl-wi-list">
          {hyps.map(h => (
            <li key={h.id}>
              <span>{h.label}</span>
              <b className="cl-num">{h.edit ? <><span className="cl-mut">{r1(h.edit.from)}% to </span>{r1(h.grade)}%</> : `${r1(h.grade)}%`}</b>
              <button type="button" className="t7-x" aria-label={`Remove ${h.label}`} onClick={() => setHyps(p => p.filter(x => x.id !== h.id))}><CloseIcon7 /></button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="cl-wi-w" role="group" aria-label="Category weights">
        <span className="cl-wi-wl">Weights</span>
        {cats.map(k => {
          const w = weightNow(k)
          return (
            <label key={k} className={weightTry[k] !== undefined ? 'on' : undefined}>
              <span>{k}</span>
              <input
                className="t7-in n" inputMode="decimal"
                value={weightDrafts[k] ?? (w === null ? '' : pctText(w))}
                placeholder="?"
                aria-label={`${k} weight, percent`}
                onChange={e => typeWeight(k, e.target.value.replace(/[^\d.]/g, ''))}
                onFocus={e => e.target.select()}
                onBlur={() => setWeightDrafts(prev => { const n = { ...prev }; delete n[k]; return n })}
              />
              <span className="cl-mut">%</span>
            </label>
          )
        })}
        {triedWeights.length > 0 ? (
          <Tip text="Go back to the portal's weights">
            <button type="button" className="t7-btn sm" onClick={resetWeights}>Reset</button>
          </Tip>
        ) : null}
      </div>
      {weightSaveFailed ? (
        <p className="cl-wi-fn" role="alert">Could not save these weights. Change one again to retry.</p>
      ) : triedWeights.length > 0 ? (
        <p className="cl-wi-fn">Saved for this class until you change it.</p>
      ) : null}
      {triedWeights.length > 0 && weightSum !== null && weightSum !== 100 ? (
        <p className="cl-wi-fn">These add up to {weightSum}%, so each category counts in proportion to its share.</p>
      ) : null}

      <div className="cl-wi-res">
        <div>
          <small>Class average</small>
          <b className={`cl-num ${changed ? trend(r2(simAvg) - r2(average)) : ''}`}>
            {changed ? <span>{r2(average)} to </span> : null}
            <Roll value={changed ? r2(simAvg) : r2(average)} trim armed={armed} />
          </b>
        </div>
        {gpaNow != null ? (
          <div>
            <small>GPA with this semester</small>
            <b className={`cl-num ${changed ? trend(gpaDelta) : ''}`}>
              {changed && gpaSim != null && gpaDelta !== 0 ? <span><GpaHide text={fmt2(gpaNow)} /> to </span> : null}
              <GpaHide text={fmt2(changed && gpaSim != null ? gpaSim : gpaNow)}>
                <Roll value={changed && gpaSim != null ? gpaSim : gpaNow} armed={armed} />
              </GpaHide>
              {changed ? <span className="cl-wi-note">{gpaDelta === 0 ? 'no change' : gpaDelta > 0 ? `up ${fmt2(gpaDelta / 100)}` : `down ${fmt2(Math.abs(gpaDelta) / 100)}`}</span> : null}
            </b>
          </div>
        ) : null}
      </div>

      {firstInCat.length > 0 ? (
        <p className="cl-wi-fn">No graded {firstInCat.join(' or ').toLowerCase()} work yet, so this counts as the first.</p>
      ) : null}
      {!weightsKnown ? (
        <p className="cl-wi-fn">Category weights were not found, so the usual split (daily 10%, minor 30%, major 60%) is used. Change it above if your class is different.</p>
      ) : null}
      <Link href="/grades/what-if" className="cl-wi-link">Open the full GPA what-if</Link>
    </div>
  )
}
