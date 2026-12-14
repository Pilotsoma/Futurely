'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { CloseIcon7, PlusIcon7 } from '@/components/v7/icons'
import { useSavedState } from '@/lib/savedState'
import { useMyGpa } from '@/lib/myGpa'
import { LEVELS, type CourseLevel } from './gpa-math'
import {
  DEFAULT_CATEGORIES, DEFAULT_FINAL, DEFAULT_GPA_ROWS, EMPTY_PAST, GPA_ROWS_KEY,
  finalNeeded, fmt1, gpaFromRows, gradeWithFinal, letterFor, numberIn,
  parseCategoryRows, parseFinalInputs, parseGpaRows, parsePastGpa, weightedAverage,
  type CategoryRow, type GpaRow,
} from './calc-math'
import '@/components/school/school.css'

// Grades on the school site (myfuturely.app): calculators in place of the
// school portal pages. Every input is saved in this browser (lib/savedState.ts)
// and never sent anywhere. /grades?calc=gpa opens a calculator directly.

type Calc = 'average' | 'gpa' | 'final'

const CALCS: Array<{ id: Calc; label: string }> = [
  { id: 'average', label: 'Weighted average' },
  { id: 'gpa', label: 'GPA' },
  { id: 'final', label: 'Final exam' },
]

const MAX_ROWS = 20

function asCalc(raw: string | null): Calc {
  return raw === 'gpa' || raw === 'final' ? raw : 'average'
}

export default function GradeCalculators(): React.JSX.Element {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const calc = asCalc(params.get('calc'))

  function open(next: Calc): void {
    router.replace(`${pathname}?calc=${next}`, { scroll: false })
  }

  function onTabKey(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const i = CALCS.findIndex(c => c.id === calc)
    const next = CALCS[(i + (e.key === 'ArrowRight' ? 1 : CALCS.length - 1)) % CALCS.length]
    open(next.id)
    requestAnimationFrame(() => document.getElementById(`gc-tab-${next.id}`)?.focus())
  }

  return (
    <div className="sc-page">
      <div className="t7-ph">
        <div>
          <h1>Grades</h1>
          <p>Work out a class grade, your GPA, or what you need on a final. Your numbers stay on this device.</p>
        </div>
      </div>

      <div className="t7-tabs" role="tablist" aria-label="Grade calculators" onKeyDown={onTabKey}>
        {CALCS.map(c => (
          <button
            key={c.id}
            type="button"
            role="tab"
            id={`gc-tab-${c.id}`}
            aria-selected={calc === c.id}
            aria-controls="gc-panel"
            tabIndex={calc === c.id ? 0 : -1}
            className={calc === c.id ? 'on' : undefined}
            onClick={() => open(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div id="gc-panel" role="tabpanel" aria-labelledby={`gc-tab-${calc}`}>
        {calc === 'average' ? <AverageCalc /> : calc === 'gpa' ? <GpaCalc /> : <FinalCalc />}
      </div>
    </div>
  )
}

function RemoveButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }): React.JSX.Element {
  return (
    <button type="button" className="t7-x" aria-label={label} onClick={onClick} disabled={disabled}>
      <CloseIcon7 />
    </button>
  )
}

// ── Weighted average ─────────────────────────────────────────────────────────

function AverageCalc(): React.JSX.Element {
  const [rows, setRows] = useSavedState<CategoryRow[]>('avg-calc-rows', DEFAULT_CATEGORIES, parseCategoryRows)
  const result = weightedAverage(rows)
  const bad = new Set(result.badRows)

  const edit = (i: number, patch: Partial<CategoryRow>): void => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const remove = (i: number): void => setRows(rows.filter((_, j) => j !== i))
  const add = (): void => setRows([...rows, { name: '', weight: '', grades: '' }])

  return (
    <section className="t7-panel sc-card" aria-labelledby="gc-avg-h">
      <div>
        <h2 id="gc-avg-h">Weighted average</h2>
        <p className="sc-note">
          Add each grade category with its weight from the syllabus. Type one grade or several, like 92, 85, 40/50.
        </p>
        <div className="sc-rows">
          <div className="sc-row sc-avg head" aria-hidden="true"><span>Category</span><span>Weight %</span><span>Grades</span><span /></div>
          {rows.map((r, i) => (
            <div className="sc-row sc-avg" key={i}>
              <input className="t7-in" type="text" value={r.name} placeholder="Category" aria-label={`Category ${i + 1} name`}
                onChange={e => edit(i, { name: e.target.value })} />
              <input className={`t7-in num${bad.has(i) && r.weight.trim() && numberIn(r.weight, 0, 100) === null ? ' bad' : ''}`}
                type="text" inputMode="decimal" value={r.weight} placeholder="0" aria-label={`Category ${i + 1} weight, percent`}
                onChange={e => edit(i, { weight: e.target.value })} />
              <input className={`t7-in${bad.has(i) ? ' bad' : ''}`} type="text" value={r.grades} placeholder="92, 85, 40/50"
                aria-label={`Category ${i + 1} grades`} aria-invalid={bad.has(i)}
                onChange={e => edit(i, { grades: e.target.value })} />
              <RemoveButton label={`Remove category ${i + 1}`} onClick={() => remove(i)} disabled={rows.length === 1} />
            </div>
          ))}
        </div>
        {result.badRows.length > 0 ? <p className="sc-bad" role="alert">Weights go from 0 to 100, and grades are numbers like 92 or 40/50.</p> : null}
        <div className="sc-acts">
          <button type="button" className="t7-btn" onClick={add} disabled={rows.length >= MAX_ROWS}><PlusIcon7 />Add category</button>
          <button type="button" className="t7-btn" onClick={() => setRows(DEFAULT_CATEGORIES)}>Start over</button>
        </div>
      </div>
      <AverageResult average={result.average} counted={result.weightCounted} total={result.weightTotal} />
    </section>
  )
}

function AverageResult({ average, counted, total }: { average: number | null; counted: number; total: number }): React.JSX.Element {
  let note = 'Add a grade to at least one category.'
  if (average !== null) {
    if (Math.abs(total - 100) > 0.01) note = `Your weights add up to ${fmt1(total)}%, not 100%. Check the syllabus.`
    else if (Math.abs(counted - 100) > 0.01) note = `Only categories with grades count yet (${fmt1(counted)}% of the class), scaled up to 100%.`
    else note = 'Every category counts at its full weight.'
  }
  return (
    <aside className="sc-res" aria-live="polite">
      <small>Class average</small>
      <div className="sc-big">
        <b className={average === null ? 'dim' : undefined}>{average === null ? '--' : fmt1(average)}</b>
        {average !== null ? <><span>%</span><span className="sc-lt" aria-label={`Letter grade ${letterFor(average)}`}>{letterFor(average)}</span></> : null}
      </div>
      <p>{note}</p>
    </aside>
  )
}

// ── GPA ──────────────────────────────────────────────────────────────────────

function GpaCalc(): React.JSX.Element {
  const [rows, setRows] = useSavedState<GpaRow[]>(GPA_ROWS_KEY, DEFAULT_GPA_ROWS, parseGpaRows)
  const [past, setPast, pastLoaded] = useSavedState('gpa-calc-past', EMPTY_PAST, parsePastGpa)
  // Open "GPA so far" when the saved inputs have one. Decided once, so it never
  // folds away while the student is clearing it.
  const [pastOpen, setPastOpen] = useState<boolean | null>(null)
  useEffect(() => {
    if (pastLoaded && pastOpen === null) setPastOpen(Boolean(past.weighted || past.unweighted || past.classes))
  }, [pastLoaded, pastOpen, past])
  const result = gpaFromRows(rows, past)
  const bad = new Set(result.badRows)

  const edit = (i: number, patch: Partial<GpaRow>): void => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const remove = (i: number): void => setRows(rows.filter((_, j) => j !== i))
  const add = (): void => setRows([...rows, { name: '', level: 'Regular', grade: '' }])

  return (
    <section className="t7-panel sc-card" aria-labelledby="gc-gpa-h">
      <div>
        <h2 id="gc-gpa-h">GPA calculator</h2>
        <p className="sc-note">Add your classes with their level and grade, as a percent like 93 or a letter like A.</p>
        <div className="sc-rows">
          <div className="sc-row sc-gpa head" aria-hidden="true"><span>Class</span><span>Level</span><span>Grade</span><span /></div>
          {rows.map((r, i) => (
            <div className="sc-row sc-gpa" key={i}>
              <input className="t7-in" type="text" value={r.name} placeholder={`Class ${i + 1}`} aria-label={`Class ${i + 1} name`}
                onChange={e => edit(i, { name: e.target.value })} />
              <select className="t7-in" value={r.level} aria-label={`Class ${i + 1} level`}
                onChange={e => edit(i, { level: e.target.value as CourseLevel })}>
                {LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
              </select>
              <input className={`t7-in num${bad.has(i) ? ' bad' : ''}`} type="text" value={r.grade} placeholder="93"
                aria-label={`Class ${i + 1} grade`} aria-invalid={bad.has(i)}
                onChange={e => edit(i, { grade: e.target.value })} />
              <RemoveButton label={`Remove class ${i + 1}`} onClick={() => remove(i)} disabled={rows.length === 1} />
            </div>
          ))}
        </div>
        {result.badRows.length > 0 ? <p className="sc-bad" role="alert">Grades are a percent from 0 to 100 or a letter from A to F.</p> : null}
        <div className="sc-acts">
          <button type="button" className="t7-btn" onClick={add} disabled={rows.length >= MAX_ROWS}><PlusIcon7 />Add class</button>
          <button type="button" className="t7-btn" onClick={() => { setRows(DEFAULT_GPA_ROWS); setPast(EMPTY_PAST) }}>Start over</button>
        </div>
        <details className="sc-more" open={pastOpen ?? false}>
          <summary>Add your GPA so far</summary>
          <div className="sc-fields">
            <label className="t7-fd">Weighted so far
              <input className="t7-in" type="text" inputMode="decimal" placeholder="4.10" value={past.weighted}
                onChange={e => setPast({ ...past, weighted: e.target.value })} />
            </label>
            <label className="t7-fd">Unweighted so far
              <input className="t7-in" type="text" inputMode="decimal" placeholder="3.70" value={past.unweighted}
                onChange={e => setPast({ ...past, unweighted: e.target.value })} />
            </label>
            <label className="t7-fd">Classes it covers
              <input className="t7-in" type="text" inputMode="numeric" placeholder="14" value={past.classes}
                onChange={e => setPast({ ...past, classes: e.target.value })} />
            </label>
          </div>
          {result.pastError ? <p className="sc-bad" role="alert">{result.pastError}</p> : null}
        </details>
        <p className="sc-note">
          Regular classes: A is 4, B is 3, C is 2, D is 1. AP and Pre-AP add 1 point and dual credit adds 0.5, for the weighted GPA only.
          A is 90 and up, B 80, C 70, D 60. Your school&apos;s scale may differ.
        </p>
      </div>
      <GpaResult weighted={result.weighted} unweighted={result.unweighted} counted={result.counted} usedPast={result.usedPast} />
    </section>
  )
}

function GpaResult({ weighted, unweighted, counted, usedPast }: {
  weighted: number | null; unweighted: number | null; counted: number; usedPast: boolean
}): React.JSX.Element {
  const [, setMyGpa] = useMyGpa()
  const [saved, setSaved] = useState(false)
  const fmt = (n: number | null): string => (n === null ? '--' : n.toFixed(2))

  function save(): void {
    setMyGpa({ weighted: weighted === null ? '' : weighted.toFixed(2), unweighted: unweighted === null ? '' : unweighted.toFixed(2) })
    setSaved(true)
  }

  return (
    <aside className="sc-res" aria-live="polite">
      <small>{usedPast ? 'Cumulative GPA' : 'GPA'}</small>
      <div className="sc-pair">
        <div><small>Weighted</small><b className={weighted === null ? 'dim' : undefined}>{fmt(weighted)}</b></div>
        <div><small>Unweighted</small><b className={unweighted === null ? 'dim' : undefined}>{fmt(unweighted)}</b></div>
      </div>
      <p>{counted === 0 ? 'Add a grade to at least one class.' : `${counted} ${counted === 1 ? 'class' : 'classes'}${usedPast ? ', plus your GPA so far' : ''}.`}</p>
      <button type="button" className="t7-btn pri" onClick={save} disabled={weighted === null && unweighted === null}>
        Use as my GPA
      </button>
      {saved
        ? <p className="sc-ok" role="status">Saved. Today and <Link href="/colleges?tab=colleges" className="sc-link">college chances</Link> use it now.</p>
        : <p className="sc-note">Today and your college chances use the GPA you save.</p>}
    </aside>
  )
}

// ── Final exam ───────────────────────────────────────────────────────────────

const TARGETS = ['90', '80', '70']
const OUTCOMES = [100, 90, 80, 70, 60, 50]

function FinalCalc(): React.JSX.Element {
  const [inputs, setInputs] = useSavedState('final-calc', DEFAULT_FINAL, parseFinalInputs)
  const current = numberIn(inputs.current, 0, 150)
  const weight = numberIn(inputs.weight, 1, 100)
  const target = numberIn(inputs.target, 0, 150)
  const ready = current !== null && weight !== null

  return (
    <section className="t7-panel sc-card" aria-labelledby="gc-fin-h">
      <div>
        <h2 id="gc-fin-h">Final exam grade</h2>
        <p className="sc-note">See what you need on the final to finish the class with the grade you want.</p>
        <div className="sc-fields">
          <label className="t7-fd">Grade now, %
            <input className="t7-in" type="text" inputMode="decimal" placeholder="86" value={inputs.current}
              aria-invalid={inputs.current.trim() !== '' && current === null}
              onChange={e => setInputs({ ...inputs, current: e.target.value })} />
          </label>
          <label className="t7-fd">Final is worth, %
            <input className="t7-in" type="text" inputMode="decimal" placeholder="20" value={inputs.weight}
              aria-invalid={inputs.weight.trim() !== '' && weight === null}
              onChange={e => setInputs({ ...inputs, weight: e.target.value })} />
          </label>
          <label className="t7-fd">Grade you want, %
            <input className="t7-in" type="text" inputMode="decimal" placeholder="90" value={inputs.target}
              aria-invalid={inputs.target.trim() !== '' && target === null}
              onChange={e => setInputs({ ...inputs, target: e.target.value })} />
          </label>
        </div>
        <div className="sc-chips" role="group" aria-label="Grade you want">
          {TARGETS.map(t => (
            <button key={t} type="button" aria-pressed={inputs.target.trim() === t} onClick={() => setInputs({ ...inputs, target: t })}>
              {letterFor(Number(t))} ({t}%)
            </button>
          ))}
        </div>
        {ready ? <OutcomeTable current={current} weight={weight} target={target} /> : null}
      </div>
      <FinalResult current={current} weight={weight} target={target} />
    </section>
  )
}

function OutcomeTable({ current, weight, target }: { current: number; weight: number; target: number | null }): React.JSX.Element {
  return (
    <table className="sc-tbl">
      <caption>If you score this on the final</caption>
      <thead><tr><th scope="col">Final exam</th><th scope="col">Class grade</th></tr></thead>
      <tbody>
        {OUTCOMES.map(score => {
          const grade = gradeWithFinal(current, weight, score)
          return (
            <tr key={score} className={target !== null && grade >= target ? 'hit' : undefined}>
              <td>{score}%</td>
              <td>{fmt1(grade)}% {letterFor(grade)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function FinalResult({ current, weight, target }: { current: number | null; weight: number | null; target: number | null }): React.JSX.Element {
  let big = '--'
  let note = 'Add your grade now, how much the final counts, and the grade you want.'
  if (current !== null && weight !== null && target !== null) {
    const need = finalNeeded(current, weight, target)
    big = fmt1(Math.max(0, need))
    if (need <= 0) note = `You already have it. Even a 0 on the final leaves you at ${fmt1(gradeWithFinal(current, weight, 0))}%.`
    else if (need > 100) note = `That needs more than 100%. A perfect final gets you to ${fmt1(gradeWithFinal(current, weight, 100))}%.`
    else note = `Score ${fmt1(need)}% or more on the final to finish at ${fmt1(target)}% (${letterFor(target)}).`
  }
  return (
    <aside className="sc-res" aria-live="polite">
      <small>You need on the final</small>
      <div className="sc-big">
        <b className={big === '--' ? 'dim' : undefined}>{big}</b>
        {big !== '--' ? <span>%</span> : null}
      </div>
      <p>{note}</p>
    </aside>
  )
}
