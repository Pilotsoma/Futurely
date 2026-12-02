'use client'

import React, { useId, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ASSIGNMENT_TYPES, DEFAULT_WEIGHTS, classAverageWith, detectLevel, fmt2, gpaWithCourseChange, normalizeCat,
  type AssignmentType, type ExistingAssignment,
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
}

interface Hyp {
  id: number
  label: string
  grade: number
  type: AssignmentType
}

const NEW_PREFIX = 'new:'

/**
 * The "What if" card inside an expanded class row: score an upcoming assignment
 * (or a new one) and see the class average, and the cumulative GPA, move.
 */
export default function ClassWhatIf({ courseName, average, assignments, categoryWeights }: Props) {
  const { info } = useClasses()
  const uid = useId()
  const upcoming = useMemo(
    () => assignments
      .map((a, i) => ({ a, i }))
      .filter(({ a }) => a.score === null && a.totalPoints !== null && a.totalPoints > 0),
    [assignments],
  )

  const [hyps, setHyps] = useState<Hyp[]>([])
  const [pick, setPick] = useState<string>('')
  const [score, setScore] = useState('')
  const [total, setTotal] = useState('100')
  const nextId = React.useRef(1)

  const used = new Set(hyps.map(h => h.label))
  const choices = upcoming.filter(({ a }) => !used.has(a.name))
  // Default selection: the first upcoming assignment not used yet, else a new Daily grade.
  const effectivePick = pick && (pick.startsWith(NEW_PREFIX) || choices.some(c => String(c.i) === pick))
    ? pick
    : choices[0] ? String(choices[0].i) : `${NEW_PREFIX}Daily`
  const isNew = effectivePick.startsWith(NEW_PREFIX)
  const picked = isNew ? null : assignments[Number(effectivePick)]
  const outOf = isNew ? parseFloat(total) : picked?.totalPoints ?? 0
  const sc = parseFloat(score)
  const canAdd = Number.isFinite(sc) && sc >= 0 && Number.isFinite(outOf) && outOf > 0 && sc <= outOf * 1.5

  function add() {
    if (!canAdd) return
    const type: AssignmentType = isNew
      ? (effectivePick.slice(NEW_PREFIX.length) as AssignmentType)
      : normalizeCat(picked?.category ?? '') ?? 'Daily'
    const label = isNew ? `New ${type.toLowerCase()} grade` : (picked?.name ?? 'Assignment')
    setHyps(prev => [...prev, { id: nextId.current++, label, grade: (sc / outOf) * 100, type }])
    setScore('')
  }

  const existing: ExistingAssignment[] = assignments.map(a => ({
    score: a.score, total: a.totalPoints, category: a.category, percentage: a.percentage,
  }))
  const { simAvg, firstInCat } = hyps.length
    ? classAverageWith(existing, hyps.map(h => ({ grade: h.grade, type: h.type })), categoryWeights, average)
    : { simAvg: average, firstInCat: [] as AssignmentType[] }

  const level = detectLevel(courseName)
  const gpaNow = info.weightedGpa
  const gpaSim = gpaNow != null && info.gpaCourseCount > 0
    ? gpaWithCourseChange(gpaNow, info.gpaCourseCount, level, 'weighted', average, simAvg)
    : null
  const gpaDelta = gpaNow != null && gpaSim != null ? Math.round(gpaSim * 100) - Math.round(gpaNow * 100) : 0
  const r2 = (n: number) => Math.round(n * 100) / 100
  const weightsKnown = !!categoryWeights

  return (
    <div className="cl-exc cl-wi">
      <h3>What if</h3>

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
          </select>
        </label>
      </div>
      <div className="cl-wi-q">
        <label htmlFor={`${uid}-s`}>Score</label>
        <input
          id={`${uid}-s`} className="t7-in n" inputMode="decimal" value={score}
          onChange={e => setScore(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') add() }}
          placeholder="0"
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
              <b className="cl-num">{Math.round(h.grade * 10) / 10}%</b>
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
            <small>Cumulative GPA</small>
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
