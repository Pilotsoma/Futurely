'use client'

import React, { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { api } from '@/lib/api'
import ClassWhatIf, { nextHypId, tryableAssignment, type Hyp } from './ClassWhatIf'
import { CloseIcon7 } from '@/components/v7/icons'
import { TabControl } from './classes-context'
import { normalizeCat, type CourseLevel } from './gpa-math'
import {
  ChevIcon7, ClEmpty, ClError, ClSkeleton, DownIcon, MailIcon, Mk, dayDiff, fmtAvg, fmtDue,
  letterFromAvg, monthDay, parsePortalDate, shortDow, startOfToday, teacherName,
} from './cl-shared'

const AgentPanel = dynamic(() => import('@/components/agent/AgentPanel'))

interface Assignment {
  name: string
  category: string
  score: number | null
  totalPoints: number | null
  percentage: string
  dateDue: string
}

interface Course {
  name: string
  period: string
  teacher: string
  room: string
  average: string | null
  scores: Assignment[]
  categoryWeights?: Record<string, number>
}

interface Contact { name: string; email: string; room: string; building: string }

const ORDINALS: Record<string, string> = { '1': '1st', '2': '2nd', '3': '3rd', '4': '4th', '5': '5th', '6': '6th', '7': '7th', '8': '8th' }
function periodLabel(p: string): string {
  if (/^\(.*\)$/.test(p)) return 'All Periods'   // "(All Runs)" to "All Periods"
  const ord = ORDINALS[p.trim()]
  if (ord) return ord                             // "1" to "1st"
  return p
}

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'coach', 'prof'])
function nameTokens(raw: string): string[] {
  return raw.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(t => t && !TITLES.has(t))
}
function sameTeacher(a: string, b: string): boolean {
  const x = nameTokens(a)
  const y = nameTokens(b)
  if (!x.length || !y.length) return false
  const [small, big] = x.length <= y.length ? [x, y] : [y, x]
  return small.every(t => big.includes(t))
}

/**
 * Older synced data has HAC's table header row stored as an assignment
 * ("Assignment", "Category", due "Date Due"); drop it.
 */
const isHeaderRow = (a: Assignment) =>
  (a.name ?? '').trim().toLowerCase() === 'assignment' && (a.category ?? '').trim().toLowerCase() === 'category'

/**
 * HAC only lists the weights of categories that have grades in its summary, so a
 * class can show Major 70% and Minor 20% with nothing for Daily. Weights add up
 * to 100%, so whatever is left is split evenly across the class's categories
 * that have no weight. With no weights known at all there is nothing to go on,
 * and with nothing left over the gap is left alone.
 */
function withInferredWeights(c: Course): Course {
  const known = c.categoryWeights
  if (!known || Object.keys(known).length === 0) return c
  const has = (key: string) => key in known || Object.keys(known).some(k => normalizeCat(k) === normalizeCat(key) && normalizeCat(key) !== null)
  const missing: string[] = []
  for (const a of c.scores ?? []) {
    const raw = (a.category ?? '').trim()
    if (!raw) continue
    const key = normalizeCat(raw) ?? raw
    if (!has(key) && !missing.includes(key)) missing.push(key)
  }
  const left = 1 - Object.values(known).reduce((sum, w) => sum + w, 0)
  if (missing.length === 0 || left <= 0.0001) return c
  const each = left / missing.length
  return { ...c, categoryWeights: { ...known, ...Object.fromEntries(missing.map(k => [k, each])) } }
}

/** A category's weight, matching "Daily Grades" to a "Daily" weight and back. */
function weightOf(c: Course, category: string): number | undefined {
  const w = c.categoryWeights
  if (!w) return undefined
  const raw = (category ?? '').trim()
  if (raw in w) return w[raw]
  const cat = normalizeCat(raw)
  if (!cat) return undefined
  if (cat in w) return w[cat]
  const k = Object.keys(w).find(key => normalizeCat(key) === cat)
  return k ? w[k] : undefined
}

const squash = (s: string) => (s ?? '').replace(/\s+/g, '').toUpperCase()

/**
 * HAC's assignments page has no teacher, period or room for a class, but the
 * schedule does, keyed by course code ("0231A - 10"). Classwork names start
 * with that same code ("0231A - 10 AP PRE CALC GT A"), so match on it.
 */
function withSchedule(courses: Course[], schedule: Record<string, string>[]): Course[] {
  if (!schedule.length) return courses
  return courses.map(c => {
    // Exact code match, so "0277A - 1" never matches a class coded "0277A - 13".
    const code = squash(/^\s*(\S+\s*-\s*\d+)/.exec(c.name ?? '')?.[1] ?? '')
    const hit = (code ? schedule.find(s => squash(s.courseCode ?? '') === code) : undefined)
      ?? schedule.find(s => s.courseName && squash(c.name).endsWith(squash(s.courseName)))
    if (!hit) return c
    return {
      ...c,
      teacher: c.teacher || (hit.teacher ?? '').trim(),
      period: c.period || (hit.period ?? '').trim(),
      room: c.room || (hit.room ?? '').trim(),
    }
  })
}

const roomLabel = (r: string) => (!r ? '' : /^\d/.test(r) ? `Rm ${r}` : r)

function nextDueText(c: Course): string {
  const today = startOfToday()
  const up = c.scores
    .filter(a => a.score === null)
    .map(a => ({ a, d: parsePortalDate(a.dateDue) }))
    .filter((x): x is { a: Assignment; d: Date } => !!x.d && dayDiff(x.d, today) >= 0)
    .sort((p, q) => p.d.getTime() - q.d.getTime())
  if (!up.length) return 'Nothing due'
  const { a, d } = up[0]
  const diff = dayDiff(d, today)
  const when = diff === 0 ? 'tonight' : diff < 7 ? shortDow(d) : monthDay(d)
  return `${a.name}, ${when}`
}

function sortedAssignments(c: Course): Array<{ a: Assignment; idx: number }> {
  return c.scores
    .map((a, i) => ({ a, i, t: parsePortalDate(a.dateDue)?.getTime() ?? null }))
    .sort((p, q) => {
      if (p.t === null && q.t === null) return p.i - q.i
      if (p.t === null) return 1
      if (q.t === null) return -1
      return q.t - p.t
    })
    .map(x => ({ a: x.a, idx: x.i }))
}

const round1 = (n: number) => Math.round(n * 10) / 10

const round2 = (n: number) => Math.round(n * 100) / 100

interface RowProps {
  a: Assignment
  c: Course
  /** Index in c.scores, which is what the what-if math keys on. */
  idx: number
  /** The try on this assignment, if there is one. */
  hyp?: Hyp
  setHyps: React.Dispatch<React.SetStateAction<Hyp[]>>
}

function AssignmentRow({ a, c, idx, hyp, setHyps }: RowProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const tryable = tryableAssignment(a)
  const d = parsePortalDate(a.dateDue)
  const graded = a.score !== null
  let pct: React.ReactNode = '-'
  let pctClass = ''
  if (graded && a.totalPoints !== null && a.totalPoints > 0) {
    pct = round1(((a.score as number) / a.totalPoints) * 100)
  } else if (graded) {
    pct = a.percentage ? a.percentage.replace('%', '') : String(a.score)
  } else {
    if (a.percentage) pct = a.percentage.replace('%', '')
    else if (d && dayDiff(d, startOfToday()) === 0) { pct = 'Due tonight'; pctClass = 'cl-due' }
    else { pct = 'Not graded'; pctClass = 'cl-mut' }
  }
  const w = weightOf(c, a.category)
  const catText = a.category ? (typeof w === 'number' ? `${a.category}, ${Math.round(w * 100)}%` : a.category) : '-'

  if (!tryable) {
    return (
      <tr>
        <td className="cl-asg-n">{a.name}</td>
        <td>{catText}</td>
        <td>{fmtDue(d, a.dateDue)}</td>
        <td className={`r${graded ? ' cl-num' : ''} ${pctClass}`}>{pct}</td>
      </tr>
    )
  }

  const { outOf } = tryable
  function open() {
    if (editing) return
    const start = hyp ? hyp.grade * outOf / 100 : a.score ?? (tryable?.kind === 'edit' ? tryable.pct * outOf / 100 : null)
    setDraft(start === null ? '' : String(round2(start)))
    setEditing(true)
  }
  function clear() {
    setHyps(prev => prev.filter(h => h.edit?.index !== idx && h.slot !== idx))
  }
  function commit() {
    setEditing(false)
    const v = parseFloat(draft)
    if (draft.trim() === '' || !Number.isFinite(v) || v < 0 || v > outOf * 1.5) return
    const grade = (v / outOf) * 100
    if (tryable?.kind === 'edit' && Math.abs(grade - tryable.pct) < 0.005) { clear(); return }
    const type = normalizeCat(a.category) ?? 'Daily'
    const next: Hyp = tryable?.kind === 'edit'
      ? { id: hyp?.id ?? nextHypId(), label: a.name, grade, type, edit: { index: idx, from: tryable.pct } }
      : { id: hyp?.id ?? nextHypId(), label: a.name, grade, type, slot: idx }
    // Replace any try already on this row, so Enter and a blur together never add it twice.
    setHyps(prev => {
      const at = prev.findIndex(h => h.edit?.index === idx || h.slot === idx)
      return at < 0 ? [...prev, next] : prev.map((h, k) => (k === at ? next : h))
    })
  }

  return (
    <tr className={`cl-try${hyp ? ' on' : ''}`} onClick={open}>
      <td className="cl-asg-n">{a.name}</td>
      <td>{catText}</td>
      <td>{fmtDue(d, a.dateDue)}</td>
      <td className="r cl-num">
        {editing ? (
          <span className="cl-try-ed" onClick={e => e.stopPropagation()}>
            <input
              className="t7-in n" inputMode="decimal" autoFocus value={draft}
              aria-label={`What if you scored this on ${a.name}, out of ${outOf}`}
              onChange={e => setDraft(e.target.value)}
              onFocus={e => e.target.select()}
              onBlur={commit}
              onKeyDown={e => {
                if (e.key === 'Enter') commit()
                if (e.key === 'Escape') setEditing(false)
              }}
            />
            <span className="cl-mut">/ {outOf}</span>
          </span>
        ) : hyp ? (
          <span className="cl-try-v">
            {tryable.kind === 'edit' ? <s className="cl-mut">{round1(tryable.pct)}</s> : null}
            <button type="button" className="cl-try-b" onClick={e => { e.stopPropagation(); open() }} aria-label={`Change the what-if score for ${a.name}`}>{round1(hyp.grade)}</button>
            <button type="button" className="t7-x" aria-label={`Undo the what-if score for ${a.name}`} onClick={e => { e.stopPropagation(); clear() }}><CloseIcon7 /></button>
          </span>
        ) : (
          <button
            type="button" className={`cl-try-b ${pctClass}`} title="Try a different score"
            aria-label={`${a.name}: ${pct}. Try a different score`}
            onClick={e => { e.stopPropagation(); open() }}
          >{pct}</button>
        )}
      </td>
    </tr>
  )
}

export default function GradesTab() {
  const [rawCourses, setCourses] = useState<Course[]>([])
  const [availablePeriods, setAvailablePeriods] = useState<string[]>([])
  const [selectedPeriod, setSelectedPeriod] = useState('')
  const [loading, setLoading] = useState(true)
  const [periodLoading, setPeriodLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resyncing, setResyncing] = useState(false)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [contacts, setContacts] = useState<Contact[]>([])
  const [schedule, setSchedule] = useState<Record<string, string>[]>([])
  const [savedLevels, setSavedLevels] = useState<Record<string, CourseLevel>>({})
  // What-if tries per class row, shared by its assignment list and its What if card.
  const [tries, setTries] = useState<Record<number, Hyp[]>>({})
  const settersFor = (i: number): React.Dispatch<React.SetStateAction<Hyp[]>> =>
    action => setTries(prev => ({ ...prev, [i]: typeof action === 'function' ? action(prev[i] ?? []) : action }))
  const courses = useMemo(() => withSchedule(rawCourses, schedule), [rawCourses, schedule])

  const loadPeriod = useCallback((period?: string) => {
    if (period) setPeriodLoading(true)
    else setLoading(true)
    setError(null)
    api.portalClasswork(period)
      .then(json => {
        setCourses(((json.classes ?? []) as Course[]).map(c => withInferredWeights({ ...c, scores: (c.scores ?? []).filter(a => !isHeaderRow(a)) })))
        setAvailablePeriods(json.availablePeriods ?? [])
        if (!period) setSelectedPeriod(json.currentPeriod ?? '')
      })
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load grades'))
      .finally(() => { setLoading(false); setPeriodLoading(false) })
  }, [])

  useEffect(() => { loadPeriod() }, [loadPeriod])

  // Teacher, period and room come from the schedule; failing to load it only leaves them blank.
  useEffect(() => {
    let alive = true
    api.portalSchedule()
      .then(r => { if (alive) setSchedule(r.schedule ?? []) })
      .catch(() => { /* optional */ })
    return () => { alive = false }
  }, [])

  // Levels the student set in the GPA what-if; without them the card reads levels from course names.
  useEffect(() => {
    let alive = true
    api.courseLevels()
      .then(r => { if (alive) setSavedLevels(r.levels ?? {}) })
      .catch(() => { /* optional */ })
    return () => { alive = false }
  }, [])

  const semester = useMemo(
    () => courses.map(c => {
      const avg = parseFloat(c.average ?? '')
      return { name: c.name, average: Number.isFinite(avg) ? avg : 0 }
    }),
    [courses],
  )

  // Teacher emails come from the contact list; failing to load them only hides the mail links.
  useEffect(() => {
    let alive = true
    api.portalContactTeachers()
      .then(r => { if (alive) setContacts(((r as unknown as { teachers?: Contact[] }).teachers ?? []).filter(t => t.email)) })
      .catch(() => { /* optional */ })
    return () => { alive = false }
  }, [])

  const contactFor = useCallback(
    (teacher: string): Contact | undefined => (teacher ? contacts.find(t => sameTeacher(t.name, teacher)) : undefined),
    [contacts],
  )

  async function handleResync() {
    setResyncing(true)
    setError(null)
    try {
      await api.portalSyncProfile()
      loadPeriod()
    } catch {
      setError('Resync failed. Try again.')
    } finally {
      setResyncing(false)
    }
  }

  function handlePeriodChange(p: string) {
    setSelectedPeriod(p)
    loadPeriod(p)
    setExpanded(new Set())
    setTries({})
  }

  function toggleRow(i: number) {
    setExpanded(prev => { const n = new Set(prev); if (n.has(i)) n.delete(i); else n.add(i); return n })
  }

  const rows = useMemo(() => courses.map(c => ({
    c,
    avg: c.average ? parseFloat(c.average) : NaN,
    next: nextDueText(c),
    assignments: sortedAssignments(c),
  })), [courses])

  if (loading) return <ClSkeleton rows={7} label="Opening grades" />

  const control = availablePeriods.length > 0 ? (
    <TabControl>
      <span className="cl-lb" id="cl-gp-l">Grading period</span>
      {availablePeriods.length <= 4 ? (
        <div className="t7-vs" role="group" aria-labelledby="cl-gp-l">
          {availablePeriods.map(p => (
            <button key={p} type="button" className={p === selectedPeriod ? 'on' : undefined} aria-pressed={p === selectedPeriod} disabled={periodLoading} onClick={() => handlePeriodChange(p)}>
              {periodLabel(p)}
            </button>
          ))}
        </div>
      ) : (
        <select className="t7-in cl-gp-sel" aria-labelledby="cl-gp-l" value={selectedPeriod} disabled={periodLoading} onChange={e => handlePeriodChange(e.target.value)}>
          {availablePeriods.map(p => <option key={p} value={p}>{periodLabel(p)}</option>)}
        </select>
      )}
    </TabControl>
  ) : null

  return (
    <>
      {control}
      {error ? <ClError message={error} onRetry={() => loadPeriod(selectedPeriod || undefined)} onResync={handleResync} resyncing={resyncing} /> : null}

      {periodLoading ? <ClSkeleton rows={6} label="Loading grading period" /> : null}

      {!periodLoading && rows.length === 0 && !error ? (
        <ClEmpty title="No grades yet" body="Connect your school portal and your classes will show up here." />
      ) : null}

      {!periodLoading && rows.length > 0 ? (
        <div className="cl-tw">
          <div className="cl-scroll">
            <table className="cl-tbl cl-grades">
              <thead>
                <tr>
                  <th>Class</th>
                  <th>Period</th>
                  <th>Teacher</th>
                  <th>Room</th>
                  <th className="r">Average</th>
                  <th>Grade</th>
                  <th>60 to 100</th>
                  <th>Next due</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ c, avg, next, assignments }, i) => {
                  const open = expanded.has(i)
                  const letter = letterFromAvg(c.average)
                  const contact = contactFor(c.teacher)
                  const room = roomLabel(c.room)
                  const pct = Number.isFinite(avg) ? Math.max(0, Math.min(100, ((avg - 60) / 40) * 100)) : 0
                  const hyps = tries[i] ?? []
                  const setHyps = settersFor(i)
                  return (
                    <Fragment key={i}>
                      <tr className={`cr${open ? ' open' : ''}`} onClick={() => toggleRow(i)}>
                        <td>
                          <button type="button" className="cl-cn" aria-expanded={open} aria-controls={`cl-ex-${i}`} onClick={e => { e.stopPropagation(); toggleRow(i) }}>
                            <Mk name={c.name} />
                            <span>{c.name}</span>
                            {open ? <DownIcon /> : <ChevIcon7 />}
                          </button>
                        </td>
                        <td className="cl-num">{c.period || '-'}</td>
                        <td>
                          {teacherName(c.teacher) || '-'}
                          {contact ? (
                            <a className="cl-mail" href={`mailto:${contact.email}`} aria-label={`Email ${teacherName(c.teacher)}`} onClick={e => e.stopPropagation()}><MailIcon /></a>
                          ) : null}
                        </td>
                        <td>{room || '-'}</td>
                        <td className="r"><span className="cl-avg cl-num">{fmtAvg(c.average)}</span></td>
                        <td>{letter || '-'}</td>
                        <td>
                          {Number.isFinite(avg) ? (
                            <div className="cl-scale" role="img" aria-label={`${fmtAvg(c.average)} on a scale from 60 to 100`}>
                              <i style={{ width: `${pct}%` }} /><u style={{ left: '25%' }} /><u style={{ left: '50%' }} /><u style={{ left: '75%' }} />
                            </div>
                          ) : '-'}
                        </td>
                        <td className="cl-mut cl-next">{next}</td>
                      </tr>
                      {open ? (
                        <tr className="ex" id={`cl-ex-${i}`}>
                          <td colSpan={8}>
                            <div className="cl-exw">
                              <div className="cl-exc cl-asg">
                                <table>
                                  <thead>
                                    <tr><th>Assignment</th><th>Category</th><th>Due</th><th className="r">Percent</th></tr>
                                  </thead>
                                  <tbody>
                                    {assignments.length === 0 ? (
                                      <tr><td colSpan={4} className="cl-mut">No assignments found for this grading period.</td></tr>
                                    ) : assignments.map(({ a, idx }) => (
                                      <AssignmentRow
                                        key={idx} a={a} c={c} idx={idx} setHyps={setHyps}
                                        hyp={hyps.find(h => h.edit?.index === idx || h.slot === idx)}
                                      />
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                              <div className="cl-side3">
                                <ClassWhatIf
                                  courseName={c.name}
                                  average={Number.isFinite(avg) ? avg : 0}
                                  assignments={c.scores}
                                  categoryWeights={c.categoryWeights}
                                  semester={semester}
                                  savedLevels={savedLevels}
                                  hyps={hyps}
                                  setHyps={setHyps}
                                />
                                <div className="cl-exc cl-tc">
                                  <b>{teacherName(c.teacher) || 'Teacher not listed'}</b>
                                  <span>
                                    {contact ? <a href={`mailto:${contact.email}`}>{contact.email}</a> : null}
                                    {contact && (room || contact.building) ? ' · ' : ''}
                                    {[room || (contact ? roomLabel(contact.room) : ''), contact?.building && contact.building !== 'Seven Lakes HS' ? contact.building : '']
                                      .filter(Boolean).join(', ')}
                                    {!contact && !room ? 'No contact details synced yet.' : ''}
                                  </span>
                                </div>
                                <div className="cl-exc cl-askc">
                                  <AgentPanel
                                    module="GPA"
                                    buttonLabel="Ask about this class"
                                    inputPlaceholder={`e.g. How can I raise my ${c.name} grade?`}
                                  />
                                  <span>Uses AI. Ask how to raise your {c.name} grade or what to do next.</span>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  )
}
