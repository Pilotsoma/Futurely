'use client'

import React, { useId, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ASSIGNMENT_TYPES, DEFAULT_WEIGHTS, assignmentPercent, classAverageWith, detectLevel, fmt2, gpaWithSemester, normalizeCat,
  type AssignmentType, type CourseLevel, type ExistingAssignment,
} from './gpa-math'
import { CloseIcon7, PlusIcon7 } from '@/components/v7/icons'
import { useClasses } from './classes-context'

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
}

interface Hyp {
  id: number
  label: string
  grade: number
  type: AssignmentType
  /** Set when this changes a grade that is already in: its index in `assignments` and its real percent. */
  edit?: { index: number; from: number }
}

const NEW_PREFIX = 'new:'
const r1 = (n: number) => Math.round(n * 10) / 10
const EDIT_PREFIX = 'edit:'

/**
 * The "What if" card inside an expanded class row: score an upcoming assignment
 * (or a new one), or change a grade that is already in, and see the class
 * average, and the cumulative GPA, move.
 */
export default function ClassWhatIf({ courseName, average, assignments, categoryWeights, semester, savedLevels }: Props) {
  const { info } = useClasses()
  const uid = useId()
  const upcoming = useMemo(
    () => assignments
      .map((a, i) => ({ a, i }))
      .filter(({ a }) => a.score === null && a.totalPoints !== null && a.totalPoints > 0),
    [assignments],
  )
  const graded = useMemo(
    () => assignments
      .map((a, i) => ({ a, i, pct: assignmentPercent({ score: a.score, total: a.totalPoints, category: a.category, percentage: a.percentage }) }))
      .filter((g): g is { a: WhatIfAssignment; i: number; pct: number } => g.pct !== null && normalizeCat(g.a.category) !== null),
    [assignments],
  )

  const [hyps, setHyps] = useState<Hyp[]>([])
  const [pick, setPick] = useState<string>('')
  const [score, setScore] = useState('')
  const [total, setTotal] = useState('100')
  const nextId = React.useRef(1)

  const used = new Set(hyps.filter(h => !h.edit).map(h => h.label))
  const edited = new Set(hyps.flatMap(h => (h.edit ? [h.edit.index] : [])))
  const choices = upcoming.filter(({ a }) => !used.has(a.name))
  const editChoices = graded.filter(g => !edited.has(g.i))
  // Default selection: the first upcoming assignment not used yet, else a new Daily grade.
  const effectivePick = pick && (
    pick.startsWith(NEW_PREFIX)
    || choices.some(c => String(c.i) === pick)
    || editChoices.some(g => `${EDIT_PREFIX}${g.i}` === pick)
  )
    ? pick
    : choices[0] ? String(choices[0].i) : `${NEW_PREFIX}Daily`
  const isNew = effectivePick.startsWith(NEW_PREFIX)
  const editing = effectivePick.startsWith(EDIT_PREFIX)
    ? graded.find(g => g.i === Number(effectivePick.slice(EDIT_PREFIX.length))) ?? null
    : null
  const picked = isNew ? null : editing ? editing.a : assignments[Number(effectivePick)]
  // A grade that only came with a percent is scored out of 100.
  const outOf = isNew ? parseFloat(total) : picked?.totalPoints && picked.totalPoints > 0 ? picked.totalPoints : editing ? 100 : 0
  const sc = parseFloat(score)
  const canAdd = Number.isFinite(sc) && sc >= 0 && Number.isFinite(outOf) && outOf > 0 && sc <= outOf * 1.5

  function add() {
    if (!canAdd) return
    const type: AssignmentType = isNew
      ? (effectivePick.slice(NEW_PREFIX.length) as AssignmentType)
      : normalizeCat(picked?.category ?? '') ?? 'Daily'
    const label = isNew ? `New ${type.toLowerCase()} grade` : (picked?.name ?? 'Assignment')
    const edit = editing ? { index: editing.i, from: editing.pct } : undefined
    setHyps(prev => [...prev, { id: nextId.current++, label, grade: (sc / outOf) * 100, type, edit }])
    setScore('')
  }

  const existing: ExistingAssignment[] = assignments.map(a => ({
    score: a.score, total: a.totalPoints, category: a.category, percentage: a.percentage,
  }))
  const { simAvg, firstInCat } = hyps.length
    ? classAverageWith(
      existing,
      hyps.filter(h => !h.edit).map(h => ({ grade: h.grade, type: h.type })),
      categoryWeights,
      average,
      new Map(hyps.flatMap(h => (h.edit ? [[h.edit.index, h.grade] as [number, number]] : []))),
    )
    : { simAvg: average, firstInCat: [] as AssignmentType[] }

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
    <div className="cl-wi">
      <h3>What if I score…</h3>

      <div className="cl-wi-q">
        <label className="cl-wi-sel">
          <span className="cl-sr">Assignment</span>
          <select className="t7-in" value={effectivePick} onChange={e => setPick(e.target.value)}>
            {choices.map(({ a, i }) => (
              <option key={i} value={String(i)}>{a.name}, out of {a.totalPoints}</option>
            ))}
            {ASSIGNMENT_TYPES.map(t => (
              <option key={t} value={`${NEW_PREFIX}${t}`}>A new {t.toLowerCase()} grade ({Math.round(((categoryWeights ?? DEFAULT_WEIGHTS)[t] ?? DEFAULT_WEIGHTS[t]) * 100)}%)</option>
            ))}
            {editChoices.length > 0 ? (
              <optgroup label="Change a grade you already have">
                {editChoices.map(({ a, i, pct }) => (
                  <option key={`e${i}`} value={`${EDIT_PREFIX}${i}`}>{a.name}, now {r1(pct)}%</option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>
      </div>
      <div className="cl-wi-q">
        <label htmlFor={`${uid}-s`}>Score</label>
        <input
          id={`${uid}-s`} className="t7-in n" inputMode="decimal" value={score}
          onChange={e => setScore(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') add() }}
          placeholder={editing ? String(editing.a.score ?? r1(editing.pct)) : '0'}
        />
        <span>out of</span>
        {isNew ? (
          <input className="t7-in n" inputMode="decimal" value={total} onChange={e => setTotal(e.target.value)} aria-label="Points possible" />
        ) : (
          <b className="cl-num">{outOf || '-'}</b>
        )}
        <button type="button" className="t7-btn sm cl-wi-add" onClick={add} disabled={!canAdd}><PlusIcon7 />Add</button>
      </div>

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

      <div className="cl-wi-res">
        <div>
          <small>Class average</small>
          <b className="cl-num">
            {hyps.length ? <><span>{r2(average)} to </span>{r2(simAvg)}</> : r2(average)}
          </b>
        </div>
        {gpaNow != null ? (
          <div>
            <small>GPA with this semester</small>
            <b className="cl-num cl-gv">
              {hyps.length && gpaSim != null && gpaDelta !== 0 ? <><span>{fmt2(gpaNow)} to </span>{fmt2(gpaSim)}</> : fmt2(gpaNow)}
              {hyps.length ? <span className="cl-wi-note">{gpaDelta === 0 ? 'no change' : gpaDelta > 0 ? `up ${fmt2(gpaDelta / 100)}` : `down ${fmt2(Math.abs(gpaDelta) / 100)}`}</span> : null}
            </b>
          </div>
        ) : null}
      </div>

      {firstInCat.length > 0 ? (
        <p className="cl-wi-fn">No graded {firstInCat.join(' or ').toLowerCase()} work yet, so this counts as the first.</p>
      ) : null}
      {!weightsKnown ? (
        <p className="cl-wi-fn">Category weights were not found, so the usual split (daily 10%, minor 30%, major 60%) is used.</p>
      ) : null}
      <Link href="/grades/what-if" className="cl-wi-link">Open the full GPA what-if</Link>
    </div>
  )
}
