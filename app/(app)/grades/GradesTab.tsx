'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import GradeLetter from '@/components/ui/GradeLetter'
import dynamic from 'next/dynamic'
import { api } from '@/lib/api'
import ClassWhatIf, { nextHypId, tryableAssignment, type Hyp, type WeightTry } from './ClassWhatIf'
import { CloseIcon7 } from '@/components/v7/icons'
import { TabControl } from './classes-context'
import { ClListbox, ClSeg, ClassName, Expand, GrowBar, Roll, Tip } from './cl-motion'
import { DEFAULT_WEIGHTS, catKey, normalizeCat, type CourseLevel } from './gpa-math'
import {
  ChevIcon7, ClEmpty, ClError, ClSkeleton, MailIcon, dayDiff, displayClass, fmtAvg, fmtDue,
  letterFromAvg, monthDay, parsePortalDate, shortDow, startOfToday, teacherName,
} from './cl-shared'

const AgentPanel = dynamic(() => import('@/components/agent/AgentPanel'))
import { AiOnly } from '@/components/providers/SiteModeProvider'
import ClassicGradesTab from './_classic/GradesTab'
import { useUiLook } from '@/lib/uiLook'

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

/** "7454A - 1 TH4TECH" to code "7454A - 1" and title "TH4TECH". */
function splitName(name: string): { code: string; title: string } {
  const m = /^\s*(\S+\s*-\s*\d+)\s+(.+)$/.exec(name ?? '')
  return m ? { code: m[1], title: m[2] } : { code: '', title: name }
}

/** "3" to "3rd period"; anything that is not a plain number is shown as it came. */
function periodText(p: string): string {
  const t = (p ?? '').trim()
  if (!t) return ''
  if (!/^\d+$/.test(t)) return `Period ${t}`
  const n = String(parseInt(t, 10))
  return `${ORDINALS[n] ?? `${n}th`} period`
}

type Band = 'a' | 'b' | 'c' | 'd' | 'f'
function bandOf(n: number | null | undefined): Band | undefined {
  if (n == null || !Number.isFinite(n)) return undefined
  return n >= 90 ? 'a' : n >= 80 ? 'b' : n >= 70 ? 'c' : n >= 60 ? 'd' : 'f'
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Below a B: amber, the same rule as Today. */
const isLow = (avg: number, letter: string): boolean => (Number.isFinite(avg) ? avg < 80 : /^[CDF]/i.test(letter))

/** An assignment's percent, or null when it has no grade. */
function assignmentScore(a: Assignment): number | null {
  if (a.score !== null && a.totalPoints !== null && a.totalPoints > 0) return (a.score / a.totalPoints) * 100
  if (a.percentage) {
    const n = parseFloat(a.percentage.replace('%', ''))
    if (Number.isFinite(n)) return n
  }
  if (a.score !== null) return a.score
  return null
}

/** The class with the weights being tried in its What if card, so its makeup and list show them. */
function withWeightTry(c: Course, tried: WeightTry | undefined): Course {
  const entries = Object.entries(tried ?? {})
  if (entries.length === 0) return c
  const next: Record<string, number> = { ...(c.categoryWeights ?? {}) }
  // With no portal weights, the others keep the usual split the card shows for them.
  if (Object.keys(next).length === 0) {
    for (const a of c.scores) {
      const std = normalizeCat(a.category ?? '')
      if (std) next[std] = DEFAULT_WEIGHTS[std]
    }
  }
  for (const [key, w] of entries) {
    const names = Object.keys(next).filter(n => (normalizeCat(n) ?? n.trim()) === key)
    if (names.length) names.forEach(n => { next[n] = w })
    else next[key] = w
  }
  return { ...c, categoryWeights: next }
}

// ── Grade makeup: each category's weight and the average in it ──────────────
interface CatStat { key: string; weight: number | null; avg: number | null; count: number }

/**
 * One entry per category in the class: its weight (from the portal, or the
 * usual split when the portal gave none) and the plain average of its grades.
 */
function makeup(c: Course): { cats: CatStat[]; assumed: boolean } {
  const byKey = new Map<string, number[]>()
  for (const a of c.scores) {
    const raw = (a.category ?? '').trim()
    if (!raw) continue
    const key = normalizeCat(raw) ?? raw
    const list = byKey.get(key) ?? []
    const pct = assignmentScore(a)
    if (pct !== null) list.push(pct)
    byKey.set(key, list)
  }
  // Weighted categories with nothing in them yet still hold their share of the grade.
  for (const k of Object.keys(c.categoryWeights ?? {})) {
    const key = normalizeCat(k) ?? k
    if (!byKey.has(key)) byKey.set(key, [])
  }
  const assumed = !c.categoryWeights || Object.keys(c.categoryWeights).length === 0
  const cats: CatStat[] = [...byKey.entries()].map(([key, g]) => {
    const std = normalizeCat(key)
    const weight = weightOf(c, key) ?? (assumed && std ? DEFAULT_WEIGHTS[std] : null)
    return { key, weight, avg: g.length ? g.reduce((s, x) => s + x, 0) / g.length : null, count: g.length }
  })
  cats.sort((p, q) => (q.weight ?? 0) - (p.weight ?? 0))
  return { cats, assumed }
}

const grow = (cats: CatStat[], c: CatStat) => (cats.every(x => x.weight !== null) ? Math.max(1, (c.weight as number) * 100) : 1)

function Makeup({ id, cats, assumed, armed }: { id: string; cats: CatStat[]; assumed: boolean; armed: boolean }) {
  if (!cats.length) return null
  const allWeighted = cats.every(c => c.weight !== null)
  return (
    <section className="cg-mk" aria-label="Grade by category">
      <div className="cg-mk-h">
        <h3>Where this grade comes from</h3>
        <span>{allWeighted ? (assumed ? 'Sized by the usual weights' : 'Sized by category weight') : 'Weights not synced'}</span>
      </div>
      <div className="cg-mk-bar">
        {cats.map((c, i) => (
          <div
            key={c.key}
            className={`cg-seg${c.avg === null ? ' empty' : ''}`}
            data-b={bandOf(c.avg)}
            style={{ flexGrow: grow(cats, c) }}
          >
            <span className="cg-seg-t"><b>{c.key}</b>{c.weight !== null ? <em className="cl-num">{Math.round(c.weight * 100)}%</em> : null}</span>
            <span className="cg-seg-n cl-num">{c.avg === null ? '–' : <Roll value={round1(c.avg)} digits={1} trim armed={armed} />}</span>
            <GrowBar id={`${id}|${c.key}`} index={i} value={c.avg === null ? 0 : c.avg / 100} className="cg-seg-f" />
            <small>{c.count === 0 ? 'No grades yet' : `${c.count} ${c.count === 1 ? 'grade' : 'grades'}`}</small>
          </div>
        ))}
      </div>
    </section>
  )
}

/** A class average as the portal gives it ("92.45", "-"): rolls when it is a number. */
function AvgRoll({ avg, armed }: { avg: string | number | null | undefined; armed: boolean }) {
  const n = typeof avg === 'number' ? avg : parseFloat(String(avg ?? ''))
  if (!Number.isFinite(n) || String(avg ?? '').trim() === '') return <>{fmtAvg(avg)}</>
  return <Roll value={Math.round(n * 100) / 100} trim armed={armed} />
}

// ── Assignments ──────────────────────────────────────────────────────────────
function nextDueText(c: Course): string | null {
  const today = startOfToday()
  const up = c.scores
    .filter(a => a.score === null)
    .map(a => ({ a, d: parsePortalDate(a.dateDue) }))
    .filter((x): x is { a: Assignment; d: Date } => !!x.d && dayDiff(x.d, today) >= 0)
    .sort((p, q) => p.d.getTime() - q.d.getTime())
  if (!up.length) return null
  const { a, d } = up[0]
  const diff = dayDiff(d, today)
  const when = diff === 0 ? 'tonight' : diff < 7 ? shortDow(d) : monthDay(d)
  return `${a.name}, ${when}`
}

/** Ungraded work due today or later, soonest first; everything else, newest first. */
type Indexed = { a: Assignment; idx: number }
function splitAssignments(c: Course): { upcoming: Indexed[]; done: Indexed[]; ungraded: Indexed[] } {
  const today = startOfToday()
  const items = c.scores.map((a, i) => ({ a, i, d: parsePortalDate(a.dateDue) }))
  const isUp = (x: { a: Assignment; d: Date | null }) => assignmentScore(x.a) === null && !!x.d && dayDiff(x.d, today) >= 0
  const upcoming = items.filter(isUp).sort((p, q) => (p.d as Date).getTime() - (q.d as Date).getTime()).map(x => ({ a: x.a, idx: x.i }))
  const done = items
    .filter(x => !isUp(x))
    .sort((p, q) => {
      const pt = p.d?.getTime() ?? null
      const qt = q.d?.getTime() ?? null
      if (pt === null && qt === null) return p.i - q.i
      if (pt === null) return 1
      if (qt === null) return -1
      return qt - pt
    })
    .map(x => ({ a: x.a, idx: x.i }))
  // Past (or undated) work with no score yet gets its own group, so "Graded" counts only graded work.
  const graded = done.filter(x => assignmentScore(x.a) !== null)
  const ungraded = done.filter(x => assignmentScore(x.a) === null)
  return { upcoming, done: graded, ungraded }
}

const round2 = (n: number) => Math.round(n * 100) / 100

interface ItemProps {
  a: Assignment
  c: Course
  upcoming?: boolean
  /** Index in c.scores, which is what the what-if math keys on. */
  idx: number
  /** The what-if try on this assignment, if there is one. */
  hyp?: Hyp
  setHyps: React.Dispatch<React.SetStateAction<Hyp[]>>
}

/**
 * One assignment. Clicking it opens a score box in place, and what you type
 * goes into the class's "What if I score…" card.
 */
function AssignmentItem({ a, c, upcoming, idx, hyp, setHyps }: ItemProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const tryable = tryableAssignment(a)
  const d = parsePortalDate(a.dateDue)
  const w = weightOf(c, a.category)
  const cat = a.category ? (typeof w === 'number' ? `${a.category} ${Math.round(w * 100)}%` : a.category) : ''
  const pct = assignmentScore(a)
  const diff = d ? dayDiff(d, startOfToday()) : null
  let right: React.ReactNode
  if (pct !== null) {
    const pts = a.score !== null && a.totalPoints !== null && a.totalPoints > 0 && a.totalPoints !== 100
    right = (
      <span className={`cg-sc${pct < 80 ? ' low' : ''}`}>
        <b className="cl-num">{round1(pct)}</b>
        {pts ? <small className="cl-num">{round1(a.score as number)}/{round1(a.totalPoints as number)}</small> : null}
      </span>
    )
  } else if (upcoming && diff !== null) {
    right = <span className={`cg-when${diff === 0 ? ' now' : ''}`}>{diff === 0 ? 'Due tonight' : diff === 1 ? 'Due tomorrow' : `In ${diff} days`}</span>
  } else {
    right = <span className="cg-when">Not graded</span>
  }
  const name = (
    <span className="cg-a-n">
      <b>{a.name}</b>
      <small>{[cat, fmtDue(d, a.dateDue)].filter(Boolean).join(' · ')}</small>
    </span>
  )
  const { outOf } = tryable
  function open() {
    if (editing) return
    const start = hyp ? hyp.grade * outOf / 100 : a.score ?? (tryable.kind === 'edit' ? tryable.pct * outOf / 100 : null)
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
    if (tryable.kind === 'edit' && Math.abs(grade - tryable.pct) < 0.005) { clear(); return }
    const type = catKey(a.category)
    const next: Hyp = tryable.kind === 'edit'
      ? { id: hyp?.id ?? nextHypId(), label: a.name, grade, type, edit: { index: idx, from: tryable.pct } }
      : { id: hyp?.id ?? nextHypId(), label: a.name, grade, type, slot: idx }
    // Replace any try already on this assignment, so Enter and a blur together never add it twice.
    setHyps(prev => {
      const at = prev.findIndex(h => h.edit?.index === idx || h.slot === idx)
      return at < 0 ? [...prev, next] : prev.map((h, k) => (k === at ? next : h))
    })
  }

  let tryRight: React.ReactNode
  if (editing) {
    tryRight = (
      <span className="cg-try-ed" onClick={e => e.stopPropagation()}>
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
        <span className="cl-num">/ {outOf}</span>
      </span>
    )
  } else if (hyp) {
    tryRight = (
      <span className="cg-try-v">
        {tryable.kind === 'edit' ? <s className="cl-num" aria-label={`was ${round1(tryable.pct)}`}>{round1(tryable.pct)}</s> : null}
        <button type="button" className="cg-try-b" onClick={e => { e.stopPropagation(); open() }} aria-label={`What if ${round1(hyp.grade)} on ${a.name}. Change it`}>
          <span className={`cg-sc${hyp.grade < 80 ? ' low' : ''}`}><b className="cl-num">{round1(hyp.grade)}</b></span>
        </button>
        <button type="button" className="t7-x" aria-label={`Undo the what-if score for ${a.name}`} onClick={e => { e.stopPropagation(); clear() }}><CloseIcon7 /></button>
      </span>
    )
  } else {
    tryRight = (
      <Tip text="Try a different score" describe={false}>
        <button type="button" className="cg-try-b" aria-label={`${a.name}. Try a different score`} onClick={e => { e.stopPropagation(); open() }}>
          {right}
        </button>
      </Tip>
    )
  }
  return <li className={`cg-a cg-try${hyp ? ' on' : ''}`} onClick={open}>{name}{tryRight}</li>
}

// ── Page ─────────────────────────────────────────────────────────────────────
/** Wide enough for the class list and an open class side by side. */
const WIDE = '(min-width: 1100px)'

function useWide(): boolean {
  const [wide, setWide] = useState(true)
  useEffect(() => {
    const mq = window.matchMedia(WIDE)
    const on = () => setWide(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return wide
}

/**
 * Index of the row for a class named elsewhere (the dashboard's class list links to /grades?class=<name>).
 * The exact name first; then the same letters and digits, ignoring case and punctuation; then one
 * name containing the other. -1 when nothing matches.
 */
function findClass(rows: Row[], name: string): number {
  const want = name.trim()
  const exact = rows.findIndex(r => r.c.name.trim() === want)
  if (exact >= 0) return exact
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const w = norm(want)
  if (!w) return -1
  const same = rows.findIndex(r => norm(r.c.name) === w)
  if (same >= 0) return same
  return rows.findIndex(r => { const n = norm(r.c.name); return n.length > 0 && (n.includes(w) || w.includes(n)) })
}

interface Row {
  c: Course
  avg: number
  code: string
  title: string
  next: string | null
  cats: CatStat[]
  assumed: boolean
  upcoming: Indexed[]
  done: Indexed[]
  ungraded: Indexed[]
}

/** The classic look by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function GradesTab() {
  return useUiLook() === 'sky' ? <SkyGradesTab /> : <ClassicGradesTab />
}

function SkyGradesTab() {
  const [rawCourses, setCourses] = useState<Course[]>([])
  const [availablePeriods, setAvailablePeriods] = useState<string[]>([])
  const [selectedPeriod, setSelectedPeriod] = useState('')
  const [loading, setLoading] = useState(true)
  const [periodLoading, setPeriodLoading] = useState(false)
  // Averages roll once the student changes the grading period, not on first load.
  const [armed, setArmed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resyncing, setResyncing] = useState(false)
  /** The open class. On a narrow screen -1 means none is open. */
  const [active, setActive] = useState<number>(0)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [schedule, setSchedule] = useState<Record<string, string>[]>([])
  const [savedLevels, setSavedLevels] = useState<Record<string, CourseLevel>>({})
  // What-if tries per class, shared by its assignment list and its "What if I score…" card.
  const [tries, setTries] = useState<Record<number, Hyp[]>>({})
  // Category weights the student set per class, by course name. Saved to their account
  // (a moment after the last change) and kept across grading periods and sign-ins.
  const [savedWeights, setSavedWeights] = useState<Record<string, WeightTry>>({})
  const savedWeightsRef = useRef<Record<string, WeightTry>>({})
  const weightSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [weightSaveFailed, setWeightSaveFailed] = useState(false)
  function setWeightsFor(courseName: string, w: WeightTry) {
    const next = { ...savedWeightsRef.current }
    if (Object.keys(w).length) next[courseName] = w
    else delete next[courseName]
    savedWeightsRef.current = next
    setSavedWeights(next)
    setWeightSaveFailed(false)
    if (weightSaveTimer.current) clearTimeout(weightSaveTimer.current)
    weightSaveTimer.current = setTimeout(() => {
      api.saveCategoryWeights(savedWeightsRef.current).catch(() => setWeightSaveFailed(true))
    }, 600)
  }
  const settersFor = (i: number): React.Dispatch<React.SetStateAction<Hyp[]>> =>
    action => setTries(prev => ({ ...prev, [i]: typeof action === 'function' ? action(prev[i] ?? []) : action }))
  const courses = useMemo(() => withSchedule(rawCourses, schedule), [rawCourses, schedule])
  const wide = useWide()
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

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

  // Category weights the student set before; without them each class uses the portal's.
  useEffect(() => {
    let alive = true
    api.categoryWeights()
      .then(r => {
        // A change made before this answered wins over what was saved.
        if (!alive || weightSaveTimer.current) return
        savedWeightsRef.current = r.weights ?? {}
        setSavedWeights(savedWeightsRef.current)
      })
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
    setArmed(true)
    setSelectedPeriod(p)
    loadPeriod(p)
    setActive(0)
    setTries({})
  }

  const rows: Row[] = useMemo(() => courses.map(c => {
    const { code } = splitName(c.name)
    const title = displayClass(c.name)
    const { cats, assumed } = makeup(c)
    return {
      c, code, title, cats, assumed,
      avg: c.average ? parseFloat(c.average) : NaN,
      next: nextDueText(c),
      ...splitAssignments(c),
    }
  })
    // Classes with no grade (study hall, a class not graded yet) go last; the rest keep the portal's order.
    .map((r, k) => ({ r, k }))
    .sort((p, q) => Number(!Number.isFinite(p.r.avg)) - Number(!Number.isFinite(q.r.avg)) || p.k - q.k)
    .map(x => x.r), [courses])

  // /grades?class=<name> (a class in the dashboard's list) opens that class once the list has loaded.
  // Read once, then dropped from the address, so picking another class and reloading keeps that one.
  const wantedClass = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (wantedClass.current === undefined) wantedClass.current = new URLSearchParams(window.location.search).get('class')
    const want = wantedClass.current
    if (!want || rows.length === 0) return
    wantedClass.current = null
    const url = new URL(window.location.href)
    url.searchParams.delete('class')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
    const i = findClass(rows, want)
    if (i < 0) return
    setActive(i)
    requestAnimationFrame(() => tabRefs.current[i]?.scrollIntoView({ block: 'nearest' }))
  }, [rows])

  if (loading) return <ClSkeleton rows={7} label="Opening grades" />

  const control = availablePeriods.length > 0 ? (
    <TabControl>
      <span className="cl-lb" id="cl-gp-l">Grading period</span>
      {availablePeriods.length <= 4 ? (
        <ClSeg
          group="cl-period"
          labelledBy="cl-gp-l"
          value={selectedPeriod}
          disabled={periodLoading}
          options={availablePeriods.map(p => ({ value: p, label: periodLabel(p) }))}
          onChange={handlePeriodChange}
        />
      ) : (
        <ClListbox
          className="cl-gp-sel"
          labelledBy="cl-gp-l"
          value={selectedPeriod}
          disabled={periodLoading}
          options={availablePeriods.map(p => ({ value: p, label: periodLabel(p) }))}
          onChange={handlePeriodChange}
        />
      )}
    </TabControl>
  ) : null

  // Wide: one class is always open beside the list. Narrow: a class opens under its own name.
  const current = wide ? Math.min(Math.max(active, 0), rows.length - 1) : active

  function onRailKey(e: React.KeyboardEvent, i: number) {
    if (!wide) return
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null
    if (to === null) return
    e.preventDefault()
    const n = (to + rows.length) % rows.length
    setActive(n)
    tabRefs.current[n]?.focus()
  }

  function detail(r: Row, i: number) {
    const weightTry = savedWeights[r.c.name] ?? {}
    const tried = Object.keys(weightTry).length > 0
    // The class as the student is trying it: the makeup bar and the list show the tried weights.
    const c = tried ? withWeightTry(r.c, weightTry) : r.c
    const mk = tried ? makeup(c) : { cats: r.cats, assumed: r.assumed }
    const contact = contactFor(c.teacher)
    const room = roomLabel(c.room) || (contact ? roomLabel(contact.room) : '')
    const letter = letterFromAvg(c.average)
    const teacher = teacherName(c.teacher)
    const hyps = tries[i] ?? []
    const setHyps = settersFor(i)
    const hypFor = (idx: number) => hyps.find(h => h.edit?.index === idx || h.slot === idx)
    return (
      <section
        key={`d-${i}`}
        className={`cg-d${wide ? '' : ' inl'}`}
        id={`cg-p-${i}`}
        role={wide ? 'tabpanel' : 'region'}
        aria-labelledby={`cg-t-${i}`}
      >
        <header className="cg-dh">
          <div className="cg-dh-t">
            <ClassName as="h2" raw={r.c.name} />
            <p>
              {teacher ? (
                contact ? <a href={`mailto:${contact.email}`} aria-label={`Email ${teacher}`}><MailIcon />{teacher}</a> : <span>{teacher}</span>
              ) : <span>Teacher not listed</span>}
              {room ? <span>{room}</span> : null}
              {c.period ? <span>{periodText(c.period)}</span> : null}
            </p>
          </div>
          <div className={`cg-big${isLow(r.avg, letter) ? ' low' : ''}`}>
            <b className="cl-num"><AvgRoll avg={c.average} armed={armed} /></b>
            {letter ? <GradeLetter grade={letter} avg={r.avg} /> : null}
          </div>
        </header>

        <Makeup id={r.c.name} cats={mk.cats} assumed={mk.assumed} armed={armed} />

        <div className="cg-db">
          <div className="cg-list">
            {r.upcoming.length > 0 ? (
              <>
                <h3>Coming up <span className="cl-num">{r.upcoming.length}</span></h3>
                <ul>{r.upcoming.map(({ a, idx }) => <AssignmentItem key={`u${idx}`} a={a} c={c} upcoming idx={idx} hyp={hypFor(idx)} setHyps={setHyps} />)}</ul>
              </>
            ) : null}
            <h3>Graded <span className="cl-num">{r.done.length}</span></h3>
            {r.done.length === 0 ? (
              <p className="cg-none">No grades in this grading period yet.</p>
            ) : (
              <ul>{r.done.map(({ a, idx }) => <AssignmentItem key={`g${idx}`} a={a} c={c} idx={idx} hyp={hypFor(idx)} setHyps={setHyps} />)}</ul>
            )}
            {r.ungraded.length > 0 ? (
              <>
                <h3>Not graded yet <span className="cl-num">{r.ungraded.length}</span></h3>
                <ul>{r.ungraded.map(({ a, idx }) => <AssignmentItem key={`n${idx}`} a={a} c={c} idx={idx} hyp={hypFor(idx)} setHyps={setHyps} />)}</ul>
              </>
            ) : null}
          </div>
          <aside className="cg-side">
            <ClassWhatIf
              courseName={c.name}
              average={Number.isFinite(r.avg) ? r.avg : 0}
              assignments={c.scores}
              categoryWeights={r.c.categoryWeights}
              semester={semester}
              savedLevels={savedLevels}
              hyps={hyps}
              setHyps={setHyps}
              weightTry={weightTry}
              setWeightTry={w => setWeightsFor(r.c.name, w)}
              weightSaveFailed={weightSaveFailed}
            />
            <AiOnly>
              <div className="cg-ask">
                <AgentPanel
                  module="GPA"
                  buttonLabel="Ask AI about this class"
                  inputPlaceholder={`e.g. How can I raise my ${r.title} grade?`}
                />
                <span>Uses AI. Ask how to raise this grade or what to study next.</span>
              </div>
            </AiOnly>
          </aside>
        </div>
      </section>
    )
  }

  return (
    <>
      {control}
      {error ? <ClError message={error} onRetry={() => loadPeriod(selectedPeriod || undefined)} onResync={handleResync} resyncing={resyncing} /> : null}

      {/* A new grading period loads behind the classes already shown; their numbers then roll. */}
      {periodLoading && rows.length === 0 ? <ClSkeleton rows={6} label="Loading grading period" /> : null}

      {!periodLoading && rows.length === 0 && !error ? (
        <ClEmpty title="No grades yet" body="Connect your school portal and your classes will show up here." />
      ) : null}

      {rows.length > 0 ? (
        <div className={`cg${wide ? '' : ' narrow'}${periodLoading ? ' busy' : ''}`} aria-busy={periodLoading || undefined}>
          <div className="cg-rail">
            <div className="cg-rail-l" role={wide ? 'tablist' : undefined} aria-orientation={wide ? 'vertical' : undefined} aria-label="Classes">
              {rows.map((r, i) => {
                const on = i === current
                const letter = letterFromAvg(r.c.average)
                const sub = r.next
                  ? `Next: ${r.next}`
                  : [r.c.period ? periodText(r.c.period) : '', teacherName(r.c.teacher)].filter(Boolean).join(' · ') || r.code
                return (
                  <React.Fragment key={i}>
                    <button
                      ref={el => { tabRefs.current[i] = el }}
                      type="button"
                      id={`cg-t-${i}`}
                      className={`cg-ri${on ? ' on' : ''}`}
                      role={wide ? 'tab' : undefined}
                      aria-selected={wide ? on : undefined}
                      aria-expanded={wide ? undefined : on}
                      aria-controls={on ? `cg-p-${i}` : undefined}
                      tabIndex={wide && !on ? -1 : 0}
                      onClick={() => setActive(wide ? i : on ? -1 : i)}
                      onKeyDown={e => onRailKey(e, i)}
                    >
                      <span className="cg-ri-n">
                        <ClassName as="b" raw={r.c.name} />
                        <small>{sub}</small>
                      </span>
                      <span className={`cg-ri-g${isLow(r.avg, letter) ? ' low' : ''}`}>
                        <b className="cl-num"><AvgRoll avg={r.c.average} armed={armed} /></b>
                        {letter ? <GradeLetter grade={letter} avg={r.avg} /> : null}
                      </span>
                      {!wide ? <ChevIcon7 /> : null}
                    </button>
                    {!wide ? <Expand open={on} render={() => detail(r, i)} /> : null}
                  </React.Fragment>
                )
              })}
            </div>
          </div>
          {wide && rows[current] ? detail(rows[current], current) : null}
        </div>
      ) : null}
    </>
  )
}
