'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, AUTO_SYNC_DONE_EVENT, type CanvasStatus, type GoogleCalendarEvent, type GoogleCalendarStatus, type PlannerItem } from '../../../lib/api'
import Throughline from '../../../components/v7/Throughline'
import { ChevIcon7, PlusIcon7, CloseIcon7 } from '../../../components/v7/icons'
import { DownIcon } from '../../../components/planner/icons'
import WeekView from '../../../components/planner/WeekView'
import MonthView from '../../../components/planner/MonthView'
import AgendaView from '../../../components/planner/AgendaView'
import BoardView from '../../../components/planner/BoardView'
import StudyRail from '../../../components/planner/StudyRail'
import { useAiEnabled, useIsSchoolSite } from '../../../components/providers/SiteModeProvider'
import { savedClassNames } from '../grades/calc-math'
import UpNext from '../../../components/planner/UpNext'
import AddTaskSheet, { type NewTaskFields } from '../../../components/planner/AddTaskSheet'
import CanvasSheet, { type CanvasConnection } from '../../../components/planner/CanvasSheet'
import {
  addDays, dayDiff, formatRelativeTime, isOverdue, layoutStudyPlan, mondayOf, parseDay, startOfDay, toYmd,
  type StudyPlan,
} from '../../../components/planner/planUtils'
import './plan.css'

type View = 'week' | 'month' | 'agenda' | 'board'

const VIEWS: Array<[View, string]> = [['week', 'Week'], ['month', 'Month'], ['agenda', 'Agenda'], ['board', 'Board']]
const VIEW_KEY = 'ns_planner_view'
const PRIO_KEY = 'ns_planner_prio'
const PLAN_KEY_PREFIX = 'ns_planner_studyplan_'
const NOW_TICK_MS = 60_000
const UPCOMING_DAYS = 7
const MOBILE_MAX = 768

function isView(v: string | null): v is View {
  return v === 'week' || v === 'month' || v === 'agenda' || v === 'board'
}

/** URL ?view= wins (deep links), then the saved choice, then a default for the screen size. */
function initialView(): View {
  if (typeof window === 'undefined') return 'week'
  try {
    const q = new URLSearchParams(window.location.search).get('view')
    if (isView(q)) return q
    const saved = localStorage.getItem(VIEW_KEY)
    if (isView(saved)) return saved
    // Values saved by the old List and Calendar toggle.
    if (saved === 'list') return 'agenda'
    if (saved === 'calendar') return 'month'
  } catch { /* storage blocked */ }
  // The drag-based grids do not fit or work by touch below md, so phones start on the list.
  return window.innerWidth < MOBILE_MAX ? 'agenda' : 'week'
}

/** Closes a small menu on an outside click or Escape. */
function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, ref, close])
}

/** Typing in a field, or a dialog being open, turns the page's single-key shortcuts off. */
function shortcutsBlocked(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return true
  const t = e.target as HTMLElement | null
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return true
  return !!document.querySelector('[aria-modal="true"], .t7-sheet')
}

function SortIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 4.5h10M4.5 8h7M6.5 11.5h3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function readFlag(key: string): boolean {
  try { return typeof window !== 'undefined' && localStorage.getItem(key) === '1' } catch { return false }
}

// ── Study plan persistence ──────────────────────────────────────────────────
// The AI plan costs a model call, so it is kept for the tab session (per user)
// to survive reloads and remember which blocks were accepted or removed.

interface StoredPlan { plan: StudyPlan; accepted: string[]; dismissed: string[]; hidden: boolean }

function planKey(): string | null {
  try {
    const raw = localStorage.getItem('ns_user')
    const id = raw ? (JSON.parse(raw) as { id?: number | string }).id : null
    return id != null ? `${PLAN_KEY_PREFIX}${id}` : null
  } catch { return null }
}

function readStoredPlan(): StoredPlan | null {
  if (typeof window === 'undefined') return null
  try {
    const key = planKey()
    const raw = key ? sessionStorage.getItem(key) : null
    if (!raw) return null
    const saved = JSON.parse(raw) as StoredPlan
    const today = startOfDay(new Date())
    // A plan whose days have all passed is stale.
    const live = saved.plan.days.some(d => {
      const day = parseDay(d.date)
      return day != null && day >= today
    })
    return live ? saved : null
  } catch { return null }
}

function weekRangeLabel(start: Date): string {
  const end = addDays(start, 6)
  const mo = (d: Date) => d.toLocaleDateString('en-US', { month: 'short' })
  if (start.getFullYear() !== end.getFullYear()) {
    return `${mo(start)} ${start.getDate()}, ${start.getFullYear()} to ${mo(end)} ${end.getDate()}, ${end.getFullYear()}`
  }
  const right = start.getMonth() === end.getMonth() ? `${end.getDate()}` : `${mo(end)} ${end.getDate()}`
  return `${mo(start)} ${start.getDate()} to ${right}, ${end.getFullYear()}`
}

function PlanSkeleton() {
  return (
    <div className="t7-stack pl" aria-busy="true" aria-label="Loading your plan">
      <div className="pl-sk" style={{ height: 64 }} />
      <div className="pl-head">
        <div className="pl-h1">
          <div className="pl-sk-g"><div className="pl-sk t" style={{ height: 34, width: 110 }} /><div className="pl-sk t" style={{ height: 14, width: 300 }} /></div>
          <div className="pl-sk t" style={{ height: 40, width: 118, borderRadius: 999 }} />
        </div>
        <div className="pl-h2">
          <div className="pl-sk t" style={{ height: 34, width: 260 }} />
          <div className="pl-sk t" style={{ height: 34, width: 340 }} />
        </div>
      </div>
      <div className="pl-sk" style={{ height: 150 }} />
      <div className="pl-planw">
        <div className="pl-sk" style={{ height: 560 }} />
        <div className="pl-rail">
          <div className="pl-sk" style={{ height: 230 }} />
          <div className="pl-sk" style={{ height: 160 }} />
        </div>
      </div>
    </div>
  )
}

/** Plan in the sky look: the redesign. The classic (default) look's Plan is _classic/PlanClassic.tsx. */
export default function PlanSky() {
  const [items, setItems] = useState<PlannerItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toggling, setToggling] = useState<ReadonlySet<number>>(new Set())
  const [toggleError, setToggleError] = useState<string | null>(null)
  const togglingRef = useRef<Set<number>>(new Set())
  const [now, setNow] = useState(() => new Date())

  const [profile, setProfile] = useState<{ gradeLevel: number | null; graduationYear: number | null }>({ gradeLevel: null, graduationYear: null })

  // View, navigation and sorting
  const [view, setViewState] = useState<View>(initialView)
  const [cursor, setCursor] = useState<Date>(() => new Date())
  const [prioSort, setPrioSort] = useState(() => readFlag(PRIO_KEY))
  const [aiSorting, setAiSorting] = useState(false)
  const aiEnabled = useAiEnabled()
  const schoolSite = useIsSchoolSite()
  const [sortMenu, setSortMenu] = useState(false)
  const sortRef = useRef<HTMLDivElement>(null)
  const [showCompleted, setShowCompleted] = useState(false)

  // Sheets and the Canvas menu
  const [sheet, setSheet] = useState<'add' | 'canvas' | null>(null)
  const [addDue, setAddDue] = useState('')
  // Today's "Add task" button links here with ?add=1: open the sheet once the page has loaded.
  const [wantAdd, setWantAdd] = useState(false)
  const [cvMenu, setCvMenu] = useState(false)
  const cvRef = useRef<HTMLSpanElement>(null)

  // Canvas
  const [canvasStatus, setCanvasStatus] = useState<CanvasStatus | null>(null)
  const [canvasBusy, setCanvasBusy] = useState(false)
  const [canvasError, setCanvasError] = useState<string | null>(null)

  // Google Calendar
  const [gcalStatus, setGcalStatus] = useState<GoogleCalendarStatus | null>(null)
  const [gcalEvents, setGcalEvents] = useState<GoogleCalendarEvent[]>([])
  // Bumped after a background sync so the events below are fetched again.
  const [gcalReload, setGcalReload] = useState(0)

  // Class dropdown for the new task form, from the student's portal grades
  const [classOptions, setClassOptions] = useState<string[]>([])
  // On the school site: classes on the student's own tasks and in the GPA calculator.
  const schoolClassOptions = useMemo(() => {
    if (!schoolSite || sheet !== 'add') return []
    const names = [...savedClassNames(), ...items.map(i => i.subject?.trim() ?? '')].filter(Boolean)
    return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b))
  }, [schoolSite, sheet, items])

  // AI study plan
  const [saved] = useState(readStoredPlan)
  const [plan, setPlan] = useState<StudyPlan | null>(saved?.plan ?? null)
  const [planLoading, setPlanLoading] = useState(false)
  const [planError, setPlanError] = useState<string | null>(null)
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(() => new Set(saved?.accepted))
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set(saved?.dismissed))
  const [planHidden, setPlanHidden] = useState(saved?.hidden ?? false)

  const fetchData = useCallback(async () => {
    try {
      // The school site has no Canvas or Google Calendar connection, so it never asks for their status.
      const [assignments, status, gcalStat] = await Promise.all([
        api.plannerList(),
        schoolSite ? null : api.canvasStatus(),
        schoolSite ? null : api.googleCalendarStatus().catch(() => null),
      ])
      setItems(assignments)
      setCanvasStatus(status)
      if (gcalStat) setGcalStatus(gcalStat)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load your plan')
    } finally {
      setLoading(false)
    }
  }, [schoolSite])

  // Fetch Google Calendar events for the visible date range whenever it changes.
  useEffect(() => {
    if (!gcalStatus?.connected) { setGcalEvents([]); return }
    let cancelled = false
    const { start, end } = (() => {
      if (view === 'week') {
        const ws = mondayOf(cursor)
        return {
          start: new Date(ws.getFullYear(), ws.getMonth(), ws.getDate(), 0, 0, 0).toISOString(),
          end: new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + 7, 0, 0, 0).toISOString(),
        }
      }
      if (view === 'month') {
        return {
          start: new Date(cursor.getFullYear(), cursor.getMonth(), 1, 0, 0, 0).toISOString(),
          end: new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1, 0, 0, 0).toISOString(),
        }
      }
      // Agenda: show next 30 days from today
      const t = new Date()
      return {
        start: new Date(t.getFullYear(), t.getMonth(), t.getDate(), 0, 0, 0).toISOString(),
        end: new Date(t.getFullYear(), t.getMonth(), t.getDate() + 30, 0, 0, 0).toISOString(),
      }
    })()
    api.googleCalendarEvents(start, end)
      .then(evs => { if (!cancelled) setGcalEvents(evs) })
      .catch(() => { if (!cancelled) setGcalEvents([]) })
    return () => { cancelled = true }
  }, [gcalStatus?.connected, view, cursor, gcalReload])

  useEffect(() => {
    void fetchData()
    // The school site has no school portal: its class list comes from the
    // student's own tasks and GPA calculator instead (schoolClassOptions below).
    if (!schoolSite) api.portalGrades()
      .then(({ grades }) => setClassOptions(Array.from(new Set(grades.map(g => g.name.trim()).filter(Boolean)))))
      .catch(() => setClassOptions([])) // no portal linked or fetch failed: the dropdown falls back to "Other"
    api.me()
      .then(d => setProfile({ gradeLevel: d.profile?.gradeLevel ?? null, graduationYear: d.profile?.graduationYear ?? null }))
      .catch(() => { /* the band just drops the grade stations */ })
  }, [fetchData, schoolSite])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('add') !== '1') return
    setWantAdd(true)
    params.delete('add')
    const rest = params.toString()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`)
  }, [])

  useEffect(() => {
    if (!wantAdd || loading || error) return
    setWantAdd(false)
    setAddDue('')
    setSheet('add')
  }, [wantAdd, loading, error])

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), NOW_TICK_MS)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    try {
      const key = planKey()
      if (!key) return
      if (!plan) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, JSON.stringify({ plan, accepted: [...accepted], dismissed: [...dismissed], hidden: planHidden } satisfies StoredPlan))
    } catch { /* storage blocked */ }
  }, [plan, accepted, dismissed, planHidden])

  const closeCv = useCallback(() => setCvMenu(false), [])
  const closeSort = useCallback(() => setSortMenu(false), [])
  useDismiss(cvMenu, cvRef, closeCv)
  useDismiss(sortMenu, sortRef, closeSort)

  // ── Derived data ──────────────────────────────────────────────────────────

  const todayMs = useMemo(() => startOfDay(now).getTime(), [now])
  const today = new Date(todayMs)
  const blocks = useMemo(() => (plan ? layoutStudyPlan(plan).filter(b => !dismissed.has(b.key)) : []), [plan, dismissed])
  const visibleBlocks = useMemo(() => blocks.filter(b => accepted.has(b.key) || !planHidden), [blocks, accepted, planHidden])
  const upcoming = useMemo(() => {
    const start = new Date(todayMs)
    const end = addDays(start, UPCOMING_DAYS)
    return items.filter(i => {
      if (i.completed) return false
      const due = new Date(i.dueDate)
      return due >= start && due < end
    })
  }, [items, todayMs])
  const uncovered = useMemo(() => {
    const covered = new Set(blocks.map(b => b.assignmentId))
    return upcoming.filter(i => !covered.has(i.id))
  }, [upcoming, blocks])

  const connections: CanvasConnection[] = canvasStatus?.connections?.length
    ? canvasStatus.connections
    : canvasStatus?.canvasInstanceUrl
      ? [{ canvasInstanceUrl: canvasStatus.canvasInstanceUrl, canvasUserName: canvasStatus.canvasUserName, lastSynced: canvasStatus.lastSynced, syncError: canvasStatus.syncError }]
      : []
  const canvasConnected = !!canvasStatus?.connected
  const tokenBad = connections.some(c => c.syncError === 'TOKEN_REVOKED') || !!canvasStatus?.tokenInvalid
  const lastSynced = connections.map(c => c.lastSynced).filter((s): s is string => !!s).sort().pop() ?? null
  const canvasLabel = !canvasConnected ? 'Connect Canvas'
    : canvasBusy ? 'Canvas syncing'
    : tokenBad ? 'Canvas token expired'
    : lastSynced ? `Canvas synced ${formatRelativeTime(lastSynced)}`
    : 'Canvas not synced yet'
  const canvasTone = !canvasConnected ? 'off' : tokenBad ? 'warn' : 'ok'

  // ── Handlers ──────────────────────────────────────────────────────────────

  function setView(next: View) {
    // Coming back to the grid from another month: land on this week when it is in view.
    if (next === 'week' && cursor.getFullYear() === today.getFullYear() && cursor.getMonth() === today.getMonth()) setCursor(today)
    setViewState(next)
    try { localStorage.setItem(VIEW_KEY, next) } catch { /* storage blocked */ }
  }

  function step(dir: 1 | -1) {
    setCursor(c => (view === 'month' ? new Date(c.getFullYear(), c.getMonth() + dir, 1) : addDays(c, 7 * dir)))
  }

  function openAdd(day?: Date) {
    let d = day
    if (!d && view === 'week') {
      const ws = mondayOf(cursor)
      const off = dayDiff(ws, today)
      d = off >= 0 && off < 7 ? today : ws
    } else if (!d && view === 'month') {
      d = cursor.getFullYear() === today.getFullYear() && cursor.getMonth() === today.getMonth()
        ? today
        : new Date(cursor.getFullYear(), cursor.getMonth(), 1)
    }
    setAddDue(d ? toYmd(d) : '')
    setSheet('add')
  }

  async function createTask(f: NewTaskFields) {
    // Build local-timezone Dates from the raw date and time strings so the browser's real
    // timezone is captured before .toISOString() converts to UTC for the wire.
    const [dYear, dMonth, dDay] = f.dueDate.split('-').map(Number)
    const [dHours, dMinutes] = f.dueTime ? f.dueTime.split(':').map(Number) : [23, 59]
    const dueDateIso = new Date(dYear, dMonth - 1, dDay, dHours, dMinutes, 0).toISOString()

    let startDateIso: string | undefined
    if (f.startDate) {
      const [sYear, sMonth, sDay] = f.startDate.split('-').map(Number)
      startDateIso = new Date(sYear, sMonth - 1, sDay, 0, 0, 0).toISOString()
    }

    const created = await api.plannerCreate({
      title: f.title,
      subject: f.subject || undefined,
      startDate: startDateIso,
      dueDate: dueDateIso,
      dueTime: f.dueTime || undefined, // display only: stored for rendering, not date math
      // The browser's IANA timezone, so the notification preview uses the student's local day.
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    setItems(prev => [...prev, created])
  }

  async function handleToggle(id: number, completed: boolean) {
    setToggleError(null)
    togglingRef.current.add(id)
    setToggling(new Set(togglingRef.current))
    setItems(prev => prev.map(item =>
      item.id === id ? { ...item, completed, completedAt: completed ? new Date().toISOString() : null } : item,
    ))
    try {
      // Confirm with the server and keep its copy as the authority.
      const updated = await api.plannerToggle(id, completed)
      setItems(prev => prev.map(item => (item.id === id ? updated : item)))
    } catch {
      setItems(prev => prev.map(item =>
        item.id === id ? { ...item, completed: !completed, completedAt: !completed ? new Date().toISOString() : null } : item,
      ))
      setToggleError('Failed to save. Please try again.')
    } finally {
      togglingRef.current.delete(id)
      setToggling(new Set(togglingRef.current))
    }
  }

  async function handleDelete(id: number) {
    setItems(prev => prev.filter(item => item.id !== id))
    try {
      await api.plannerDelete(id)
    } catch {
      void fetchData()
    }
  }

  async function handleReschedule(item: PlannerItem, newDueDate: Date) {
    const deltaMs = newDueDate.getTime() - new Date(item.dueDate).getTime()
    const newDueIso = newDueDate.toISOString()
    const newStartIso = item.startDate ? new Date(new Date(item.startDate).getTime() + deltaMs).toISOString() : null

    const before = items
    setItems(prev => prev.map(i => (i.id === item.id ? { ...i, dueDate: newDueIso, startDate: newStartIso } : i)))
    try {
      const updated = await api.plannerReschedule(item.id, { startDate: newStartIso, dueDate: newDueIso })
      setItems(prev => prev.map(i => (i.id === item.id ? updated : i)))
    } catch {
      setItems(before)
      setToggleError('Failed to reschedule. Please try again.')
    }
  }

  // A background sync (AppShell) may have brought in new Canvas assignments: reload them.
  // Items with an in-flight toggle keep their local state, as in handleCanvasSync.
  // The school site never syncs (no school portal or Canvas there).
  useEffect(() => {
    if (schoolSite) return
    const onSynced = () => {
      Promise.all([api.plannerList(), api.canvasStatus()])
        .then(([assignments, status]) => {
          setItems(prev => {
            const prevMap = new Map(prev.map(i => [i.id, i]))
            return assignments.map(a => (togglingRef.current.has(a.id) ? prevMap.get(a.id) ?? a : a))
          })
          setCanvasStatus(status)
        })
        .catch(() => { /* keep what's on screen */ })
      if (!schoolSite) {
        api.googleCalendarStatus()
          .then(s => { setGcalStatus(s); setGcalReload(n => n + 1) })
          .catch(() => { /* keep what's on screen */ })
      }
    }
    window.addEventListener(AUTO_SYNC_DONE_EVENT, onSynced)
    return () => window.removeEventListener(AUTO_SYNC_DONE_EVENT, onSynced)
  }, [schoolSite])

  async function handleCanvasSync() {
    setCanvasBusy(true)
    setCanvasError(null)
    try {
      await api.canvasSync()
      const assignments = await api.plannerList()
      // Items with an in-flight toggle keep their local state: it is newer than the fetched snapshot.
      setItems(prev => {
        const prevMap = new Map(prev.map(i => [i.id, i]))
        return assignments.map(a => (togglingRef.current.has(a.id) ? prevMap.get(a.id) ?? a : a))
      })
      setCanvasStatus(await api.canvasStatus())
    } catch (e) {
      setCanvasError(e instanceof Error ? e.message : 'Sync failed')
    } finally {
      setCanvasBusy(false)
    }
  }

  async function handleCanvasConnect(url: string, token: string): Promise<boolean> {
    setCanvasBusy(true)
    setCanvasError(null)
    try {
      await api.canvasConnect(url, token)
      setCanvasStatus(await api.canvasStatus())
      await handleCanvasSync()
      return true
    } catch (e) {
      setCanvasError(e instanceof Error ? e.message : 'Failed to connect Canvas')
      return false
    } finally {
      setCanvasBusy(false)
    }
  }

  async function handleCanvasDisconnect(instanceUrl: string) {
    setCanvasBusy(true)
    setCanvasError(null)
    try {
      await api.canvasDisconnect(instanceUrl)
      const fresh = await api.canvasStatus()
      setCanvasStatus(fresh)
      if (!fresh.connected) setItems(prev => prev.filter(item => item.source !== 'CANVAS'))
    } catch (e) {
      setCanvasError(e instanceof Error ? e.message : 'Failed to disconnect')
    } finally {
      setCanvasBusy(false)
    }
  }

  async function setSort(next: boolean) {
    setSortMenu(false)
    if (next === prioSort) return
    setPrioSort(next)
    try { localStorage.setItem(PRIO_KEY, next ? '1' : '0') } catch { /* storage blocked */ }
    if (!next) return
    setAiSorting(true)
    try {
      await api.plannerScorePriorities()
      await fetchData()
    } catch {
      // Priorities are best effort: keep sorting by whatever scores already exist.
    } finally {
      setAiSorting(false)
    }
  }

  async function handleGenerateStudyPlan() {
    setPlanLoading(true)
    setPlanError(null)
    setPlanHidden(false)
    try {
      const next = await api.studyPlan()
      setPlan(next)
      setAccepted(new Set())
      setDismissed(new Set())
    } catch (e) {
      const isAbort = e instanceof Error && e.name === 'AbortError'
      setPlanError(isAbort ? 'The request timed out because the AI took too long. Try again.' : e instanceof Error ? e.message : 'Failed to generate a study plan')
    } finally {
      setPlanLoading(false)
    }
  }

  function acceptBlock(key: string) { setAccepted(prev => new Set(prev).add(key)) }
  function acceptAll() { setAccepted(prev => new Set([...prev, ...blocks.map(b => b.key)])) }
  function removeBlock(key: string) { setDismissed(prev => new Set(prev).add(key)) }

  // Keyboard: T jumps to today, the arrow keys step a week or month in the calendar views.
  useEffect(() => {
    const calendar = view === 'week' || view === 'month'
    function onKey(e: KeyboardEvent) {
      if (shortcutsBlocked(e)) return
      if ((e.key === 't' || e.key === 'T') && !e.shiftKey) { e.preventDefault(); setCursor(new Date()) }
      else if (calendar && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        const dir = e.key === 'ArrowLeft' ? -1 : 1
        setCursor(c => (view === 'month' ? new Date(c.getFullYear(), c.getMonth() + dir, 1) : addDays(c, 7 * dir)))
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [view])

  // ── Render ────────────────────────────────────────────────────────────────

  if (loading) return <PlanSkeleton />

  if (error) {
    return (
      <div className="t7-stack pl">
        <div className="pl-tl"><Throughline slim gradeLevel={profile.gradeLevel} graduationYear={profile.graduationYear} /></div>
        <section className="t7-panel pl-state" role="alert">
          <h2>Could not load your plan</h2>
          <p>{error}</p>
          <button type="button" className="t7-btn pri" onClick={() => { setError(null); setLoading(true); void fetchData() }}>Try again</button>
        </section>
      </div>
    )
  }

  const todoCount = items.filter(i => !i.completed).length
  const rangeText = view === 'week' ? weekRangeLabel(mondayOf(cursor))
    : view === 'month' ? cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : view === 'agenda' ? `${todoCount} to do, ${items.length - todoCount} completed`
    : `${items.length} ${items.length === 1 ? 'assignment' : 'assignments'}`

  const weekEnd = addDays(mondayOf(today), 7)
  let dueThisWeek = 0
  let overdueCount = 0
  for (const i of items) {
    if (i.completed || i.noDueDate) continue
    if (isOverdue(i, now)) overdueCount++
    else if (new Date(i.dueDate) < weekEnd) dueThisWeek++
  }
  const calendarView = view === 'week' || view === 'month'

  const rail = (
    <StudyRail
      showStudyBlocks={view === 'week'}
      plan={plan}
      loading={planLoading}
      error={planError}
      hidden={planHidden}
      blocks={blocks}
      acceptedKeys={accepted}
      upcoming={upcoming}
      uncovered={uncovered}
      undated={items.filter(i => i.noDueDate)}
      now={now}
      onGenerate={() => void handleGenerateStudyPlan()}
      onAcceptAll={acceptAll}
      onHide={() => setPlanHidden(true)}
      onShow={() => setPlanHidden(false)}
      onToggle={(id, c) => void handleToggle(id, c)}
      onDelete={id => void handleDelete(id)}
    />
  )

  return (
    <div className="t7-stack pl">
      <div className="pl-tl"><Throughline slim gradeLevel={profile.gradeLevel} graduationYear={profile.graduationYear} /></div>

      <header className="pl-head">
        <div className="pl-h1">
          <div className="pl-title">
            <h1>Plan</h1>
            <p className="pl-sub">
              <span><b>{dueThisWeek}</b> due this week</span>
              <span aria-hidden="true">·</span>
              <span className={overdueCount ? 'od' : undefined}><b>{overdueCount}</b> overdue</span>
              {/* Canvas status and menu (not on the school site, myfuturely.app) */}
              {!schoolSite && <span aria-hidden="true">·</span>}
              {!schoolSite && <span className="pl-cvw" ref={cvRef}>
                <button type="button" className={`pl-cv ${canvasTone}`} aria-haspopup="menu" aria-expanded={cvMenu} onClick={() => setCvMenu(o => !o)}>
                  {canvasTone === 'warn' && <i aria-hidden="true" />}
                  {canvasLabel}
                  <DownIcon />
                </button>
                {cvMenu && (
                  <div className="pl-menu" role="menu">
                    {canvasConnected && (
                      <button type="button" role="menuitem" disabled={canvasBusy} onClick={() => { setCvMenu(false); void handleCanvasSync() }}>Sync now</button>
                    )}
                    <button type="button" role="menuitem" onClick={() => { setCvMenu(false); setSheet('canvas') }}>
                      {canvasConnected ? 'Canvas settings' : 'Connect Canvas'}
                    </button>
                  </div>
                )}
              </span>}
            </p>
          </div>
          <button type="button" className="t7-btn pri pl-add" onClick={() => openAdd()}><PlusIcon7 />Add task</button>
        </div>

        <div className="pl-h2">
          <div className="pl-nav">
            {calendarView && (
              <>
                <button type="button" className="t7-btn sm" title="Today (T)" onClick={() => setCursor(new Date())}>Today</button>
                <span className="pl-steps">
                  <button type="button" className="pl-step" title={view === 'month' ? 'Previous month (←)' : 'Previous week (←)'} aria-label={view === 'month' ? 'Previous month' : 'Previous week'} onClick={() => step(-1)}>
                    <ChevIcon7 className="flip" />
                  </button>
                  <button type="button" className="pl-step" title={view === 'month' ? 'Next month (→)' : 'Next week (→)'} aria-label={view === 'month' ? 'Next month' : 'Next week'} onClick={() => step(1)}>
                    <ChevIcon7 />
                  </button>
                </span>
              </>
            )}
            <b className="pl-range" aria-live="polite">{rangeText}</b>
          </div>
          <div className="pl-tools">
            <div className="pl-seg" role="group" aria-label="View">
              {VIEWS.map(([key, label]) => (
                <button key={key} type="button" className={view === key ? 'on' : undefined} aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>
              ))}
            </div>
            <div className="pl-sortw" ref={sortRef}>
              <button
                type="button"
                className={`pl-sort${prioSort ? ' on' : ''}`}
                aria-haspopup="menu"
                aria-expanded={sortMenu}
                onClick={() => setSortMenu(o => !o)}
              >
                {aiSorting ? <span className="pl-spin" aria-hidden="true" /> : <SortIcon />}
                {aiSorting ? 'Scoring' : 'Sort'}
                <DownIcon />
              </button>
              {sortMenu && (
                <div className="pl-menu pl-menu-r" role="menu" aria-label="Sort">
                  <p className="pl-menu-h">Sort the agenda by</p>
                  <button type="button" role="menuitemradio" aria-checked={!prioSort} onClick={() => void setSort(false)}>
                    <span>Due date</span>{!prioSort && <CheckIcon />}
                  </button>
                  <button type="button" role="menuitemradio" aria-checked={prioSort} disabled={aiSorting} onClick={() => void setSort(true)}>
                    <span>Priority{aiEnabled && <small>Scored by Futurely AI</small>}</span>{prioSort && <CheckIcon />}
                  </button>
                  <hr />
                  <p className="pl-menu-k">Shortcuts: <kbd>T</kbd> today, <kbd>←</kbd> <kbd>→</kbd> previous and next</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {canvasError && sheet !== 'canvas' && (
        <div className="pl-note" role="alert">
          <span>Canvas: {canvasError}</span>
          <button type="button" className="t7-x" aria-label="Dismiss" onClick={() => setCanvasError(null)}><CloseIcon7 /></button>
        </div>
      )}
      {toggleError && (
        <div className="pl-note" role="alert">
          <span>{toggleError}</span>
          <button type="button" className="t7-x" aria-label="Dismiss" onClick={() => setToggleError(null)}><CloseIcon7 /></button>
        </div>
      )}

      {calendarView && (
        <UpNext
          items={items}
          now={now}
          onToggle={(id, c) => void handleToggle(id, c)}
          onDelete={id => void handleDelete(id)}
          onReview={() => setView('agenda')}
        />
      )}

      {view === 'board' ? (
        <BoardView items={items} now={now} toggling={toggling} onToggle={(id, c) => void handleToggle(id, c)} onDelete={id => void handleDelete(id)} onAdd={() => openAdd()} />
      ) : (
        <div className="pl-planw">
          {view === 'week' && (
            <WeekView
              items={items}
              weekStart={mondayOf(cursor)}
              now={now}
              blocks={visibleBlocks}
              acceptedKeys={accepted}
              hasPlan={plan !== null}
              planLoading={planLoading}
              gcalEvents={gcalEvents}
              onGenerate={() => void handleGenerateStudyPlan()}
              onReschedule={(item, due) => void handleReschedule(item, due)}
              onToggle={(id, c) => void handleToggle(id, c)}
              onDelete={id => void handleDelete(id)}
              onAcceptBlock={acceptBlock}
              onRemoveBlock={removeBlock}
            />
          )}
          {view === 'month' && (
            <MonthView
              items={items}
              month={cursor}
              now={now}
              gcalEvents={gcalEvents}
              onAddOn={openAdd}
              onReschedule={(item, due) => void handleReschedule(item, due)}
              onToggle={(id, c) => void handleToggle(id, c)}
              onDelete={id => void handleDelete(id)}
            />
          )}
          {view === 'agenda' && (
            <AgendaView
              items={items}
              gcalEvents={gcalEvents}
              now={now}
              prioritySort={prioSort}
              showCompleted={showCompleted}
              toggling={toggling}
              onToggleCompleted={() => setShowCompleted(v => !v)}
              onToggle={(id, c) => void handleToggle(id, c)}
              onDelete={id => void handleDelete(id)}
              onAdd={() => openAdd()}
            />
          )}
          {rail}
        </div>
      )}

      {sheet === 'add' && (
        <AddTaskSheet classOptions={schoolSite ? schoolClassOptions : classOptions} defaultDue={addDue} onClose={() => setSheet(null)} onCreate={createTask} />
      )}
      {sheet === 'canvas' && (
        <CanvasSheet
          status={canvasStatus}
          connections={connections}
          busy={canvasBusy}
          error={canvasError}
          onClose={() => setSheet(null)}
          onSync={() => void handleCanvasSync()}
          onConnect={handleCanvasConnect}
          onDisconnect={url => void handleCanvasDisconnect(url)}
        />
      )}
    </div>
  )
}
