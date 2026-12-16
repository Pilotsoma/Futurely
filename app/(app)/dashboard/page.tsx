'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { api, type NormalizedCourse, type StudentData } from '@/lib/api'
import { consumeStudentPrefetch } from '@/lib/prefetch'
import Modal from '@/components/ui/Modal'
import { AiOnly, useIsSchoolSite } from '@/components/providers/SiteModeProvider'
import { gpaNumber, useMyGpa, UNWEIGHTED_MAX, WEIGHTED_MAX } from '@/lib/myGpa'
import { SCHOOL_TOOLS } from '@/lib/schoolTools'
import Throughline, { getSemester } from '@/components/v7/Throughline'
import {
  CheckIcon7, CloseIcon7, EyeIcon7, EyeOffIcon7, PlugIcon7, WarnIcon7,
} from '@/components/v7/icons'
import '../ink-tokens.css'
import './today.css'
import TodayClassic from './TodayClassic'
import { useUiLook } from '@/lib/uiLook'
import SkyHeader from '../sky/SkyHeader'
import { teacherName } from '../grades/cl-shared'
import GradeLetter from '@/components/ui/GradeLetter'
import {
  STREAK_MILESTONES, addDays, briefing, className, cleanClass, firstNameOf, greeting, minutesLabel, normName,
  priorityRank, sameClass, sameDay, startOfDay, streakBar, streakEncouragement, timeLabel,
  type Assignment, type StreakBar,
} from './helpers'

/** Rows in Up next for today and the rest of the week together; the rest are in Plan. */
const SHOWN_ROWS = 10
/** Still-open tasks shown before "+ N more". */
const OVERDUE_PREVIEW = 5
/** Classes shown before "+ N more classes". */
const CLASS_PREVIEW = 4
/** A checked-off task's strike-through (150ms) and collapse (300ms), then it leaves Up next. */
const LEAVE_MS = 500
const UNDO_MS = 5000
/** The idle-animation test button, for DEV accounts with NEXT_PUBLIC_DEV_TOOLS=1. */
const DEV_TOOLS = process.env.NEXT_PUBLIC_DEV_TOOLS === '1'

const RefreshGlyph = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M16.5 10a6.5 6.5 0 0 1-11.2 4.5M3.5 10a6.5 6.5 0 0 1 11.2-4.5" />
    <path d="M14.8 2.8v3h-3M5.2 17.2v-3h3" />
  </svg>
)

/** Spans only, so it can sit inside the streak row's button. */
function StreakBars({ bar, streak, risk = false, caps = true }: { bar: StreakBar; streak: number; risk?: boolean; caps?: boolean }) {
  return (
    <span className="td-st" aria-hidden="true">
      <span className="td-st-b">
        {Array.from({ length: bar.segments }, (_, k) => {
          const j = k + 1
          const cls = [j <= bar.filled ? 'f' : '', bar.marks.has(j) ? 'm' : '', risk && streak > 0 && j === bar.filled + 1 ? 'r' : '']
          return <i key={j} className={cls.filter(Boolean).join(' ')} />
        })}
      </span>
      {caps && <span className="t7-cap"><span>{bar.left}</span><span>{bar.right}</span></span>}
    </span>
  )
}

interface ClassRow {
  key: string
  name: string
  teacher: string
  period: string
  avg: number | null
  letter: string | null
}

/** Today: the classic dashboard by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function DashboardPage() {
  return useUiLook() === 'sky' ? <SkyToday /> : <TodayClassic />
}

function SkyToday() {
  const router = useRouter()
  // The school site (myfuturely.app) has no school portal: the GPA is the one
  // the student saved, and a Tools list takes the place of the classes.
  const schoolSite = useIsSchoolSite()
  const [myGpa] = useMyGpa()
  const [data, setData] = useState<StudentData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [portalUGpa, setPortalUGpa] = useState<number | null>(null)
  const [portalWGpa, setPortalWGpa] = useState<number | null>(null)
  const [courseCount, setCourseCount] = useState<number | null>(null)
  const [portalCourses, setPortalCourses] = useState<NormalizedCourse[] | null>(null)
  const [dayStreak, setDayStreak] = useState(0)
  const [checkedIn, setCheckedIn] = useState(false)
  const [showStreakPopup, setShowStreakPopup] = useState(false)
  const [streakMilestone, setStreakMilestone] = useState<typeof STREAK_MILESTONES[0] | null>(null)
  const [showResyncPopup, setShowResyncPopup] = useState(false)
  const [resyncing, setResyncing] = useState(false)
  const [resyncError, setResyncError] = useState<string | null>(null)
  const [needsReconnect, setNeedsReconnect] = useState(false)
  const [dontShowResyncAgain, setDontShowResyncAgain] = useState(false)
  const [showPortalDownNotice, setShowPortalDownNotice] = useState(false)
  const [dontShowPortalDownAgain, setDontShowPortalDownAgain] = useState(false)
  const [hideGpa, setHideGpa] = useState(false)
  const [showConnectModal, setShowConnectModal] = useState(false)
  const [dontShowConnectAgain, setDontShowConnectAgain] = useState(false)
  const [gpaFetchFailed, setGpaFetchFailed] = useState(false)
  // Tasks just checked off: they stay in the list while they strike through and collapse (today.css).
  const [leaving, setLeaving] = useState<Set<number>>(() => new Set())
  const [toggleError, setToggleError] = useState<string | null>(null)
  // "Done. Undo" after a check-off: one at a time, the newest replaces it.
  const [undo, setUndo] = useState<{ id: number; title: string } | null>(null)
  const undoTimer = useRef<number | undefined>(undefined)
  // The latest save per task, so an undo is sent after the check-off it reverses.
  const saving = useRef(new Map<number, Promise<unknown>>())
  const [showAllClasses, setShowAllClasses] = useState(false)
  const [showAllOverdue, setShowAllOverdue] = useState(false)
  const gpaNeedsResync = useRef(false)
  // Tracks whether the portalGrades() failure at initial load was a hard case
  // (broken credentials), determined from the error code BEFORE the popup ever
  // opens. Used by the resyncTimer to bypass soft-case suppression for hard cases.
  const needsReconnectAtLoad = useRef(false)
  // Tracks whether the sync-status endpoint reported the portal as genuinely down
  // (UNREACHABLE for 2+ consecutive cycles). When true, the resync popup is
  // suppressed in favour of the informational portal-down notice.
  const portalDownDetected = useRef(false)
  // Set when this load fetched live grades from the portal (so it is reachable right now).
  const portalReachedNow = useRef(false)

  useEffect(() => {
    setHideGpa(localStorage.getItem('ns_hide_gpa') === '1')
  }, [])

  useEffect(() => {
    if (schoolSite) return
    if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('connect') === '1' &&
      localStorage.getItem('ns_hide_connect_modal') !== '1'
    ) {
      setShowConnectModal(true)
      window.history.replaceState({}, '', '/dashboard')
    }
  }, [schoolSite])

  function dismissConnectModal() {
    if (dontShowConnectAgain) localStorage.setItem('ns_hide_connect_modal', '1')
    setShowConnectModal(false)
  }

  function dismissResyncPopup() {
    // Only persist the suppression for the soft "some data didn't load" case.
    // When needsReconnect is true the user's credentials are actively broken;
    // suppressing that nag permanently would silently hide lost functionality.
    if (dontShowResyncAgain && !needsReconnect) {
      localStorage.setItem('ns_hide_resync_popup', '1')
    }
    setShowResyncPopup(false)
  }

  function dismissPortalDownNotice() {
    // Portal-down is informational: the user can't fix it, so it's safe to
    // let them permanently silence the notice. No hard-case exception needed.
    if (dontShowPortalDownAgain) {
      localStorage.setItem('ns_hide_portal_down_notice', '1')
    }
    setShowPortalDownNotice(false)
  }

  function toggleGpa() {
    const next = !hideGpa
    setHideGpa(next)
    localStorage.setItem('ns_hide_gpa', next ? '1' : '0')
  }

  // Track day streak using user-specific localStorage keys so accounts
  // on the same device don't inherit each other's streak. Opening Today is the check-in.
  const checkIn = useCallback(() => {
    try {
      const uid = (() => { try { return (JSON.parse(localStorage.getItem('ns_user') ?? 'null') as { id?: number } | null)?.id ?? 'anon' } catch { return 'anon' } })()
      const streakKey = `ns_streak_${uid}`
      const visitKey = `ns_lastVisit_${uid}`

      // One-time migration from the old device-wide keys to user-specific keys
      if (!localStorage.getItem(streakKey) && localStorage.getItem('ns_streak')) {
        localStorage.setItem(streakKey, localStorage.getItem('ns_streak')!)
        localStorage.setItem(visitKey, localStorage.getItem('ns_lastVisit') ?? '')
        localStorage.removeItem('ns_streak')
        localStorage.removeItem('ns_lastVisit')
      }

      const today = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
      const lastVisit = localStorage.getItem(visitKey)
      const streak = parseInt(localStorage.getItem(streakKey) ?? '0', 10)

      let currentStreak = streak
      if (lastVisit === today) {
        setDayStreak(streak)
      } else if (lastVisit) {
        const lastDate = new Date(lastVisit)
        const todayDate = new Date(today)
        const diffDays = Math.floor((todayDate.getTime() - lastDate.getTime()) / 86400000)
        if (diffDays === 1) {
          currentStreak = streak + 1
          localStorage.setItem(streakKey, String(currentStreak))
          setDayStreak(currentStreak)
        } else {
          currentStreak = 1
          localStorage.setItem(streakKey, '1')
          setDayStreak(1)
        }
      } else {
        currentStreak = 1
        localStorage.setItem(streakKey, '1')
        setDayStreak(1)
      }
      localStorage.setItem(visitKey, today)

      // Show milestone celebration once per milestone
      if (lastVisit !== today) {
        const milestone = STREAK_MILESTONES.find(m => m.days === currentStreak)
        if (milestone) {
          const seenKey = `ns_milestone_seen_${uid}_${milestone.days}`
          if (!localStorage.getItem(seenKey)) {
            localStorage.setItem(seenKey, '1')
            setStreakMilestone(milestone)
          }
        }
      }
      setCheckedIn(true)
    } catch {
      // Storage blocked: the card shows the at-risk state with a retry.
      setCheckedIn(false)
    }
  }, [])

  useEffect(() => { checkIn() }, [checkIn])

  useEffect(() => {
    const prefetch = consumeStudentPrefetch()
    const dataPromise = prefetch ?? api.me().catch(() => null)
    dataPromise.then(d => { if (d) setData(d); else api.me().then(setData).catch(e => setError(e instanceof Error ? e.message : 'Failed')) })
    // Everything below reads the school portal, which the school site does not have.
    if (schoolSite) return
    api.portalGpa()
      .then(g => {
        setPortalUGpa(g.unweightedGpa)
        setPortalWGpa(g.weightedGpa)
        // The request can succeed (HTTP 200) while HAC still yields no usable
        // GPA, e.g. the transcript page didn't have parseable GPA data for
        // this account. From the user's perspective that's indistinguishable
        // from a failed fetch (GPA stays stuck at 0), so treat it the same way
        // rather than only reacting to thrown errors.
        const noGpaData = g.unweightedGpa === null && g.weightedGpa === null
        setGpaFetchFailed(noGpaData)
        if (noGpaData) gpaNeedsResync.current = true
      })
      .catch(() => {
        // Same root cause as a portalGrades() failure (expired HAC session mid-load):
        // surface it through the same resync popup instead of leaving GPA stuck at 0.
        setGpaFetchFailed(true)
        gpaNeedsResync.current = true
      })

    // Fire these concurrently with portalStatus() instead of nesting them in its
    // .then(): neither needs portalStatus()'s result to be called, only to decide
    // (below) whether their results should be acted on. Avoids an avoidable fetch
    // waterfall on the dashboard's core data load; the connected-gating behavior is
    // unchanged since the resolved results are only read inside the same guard.
    const portalSyncStatusPromise = api.portalSyncStatus().catch(() => null)
    const portalGradesPromise = api.portalGrades()
      .then(g => ({ ok: true as const, g }))
      .catch(err => ({ ok: false as const, err }))

    api.portalStatus().then(status => {
      if (!status.connected) return

      // Check whether the portal itself is down (UNREACHABLE for 2+ consecutive
      // background sync cycles). This is evaluated independently of portalGrades()
      // so the timer can distinguish a genuine outage from a credentials problem.
      portalSyncStatusPromise.then(syncStatus => {
        if (syncStatus?.portalDown) {
          portalDownDetected.current = true
        }
      })

      // portalDown describes past background syncs and can be stale. Only tell the student
      // their portal is down once this load's own live fetch has failed too; this waits for
      // that fetch however long it takes (it often takes longer than the timer below).
      Promise.all([portalSyncStatusPromise, portalGradesPromise]).then(([syncStatus, result]) => {
        if (syncStatus?.portalDown && !result.ok && localStorage.getItem('ns_hide_portal_down_notice') !== '1') {
          setShowPortalDownNotice(true)
        }
      })

      portalGradesPromise.then(result => {
        if (result.ok) {
          if (!result.g.cached) portalReachedNow.current = true
          setCourseCount(new Set(result.g.grades.map(c => c.name)).size)
          setPortalCourses(result.g.grades)
          return
        }
        gpaNeedsResync.current = true
        // Distinguish hard case (broken/missing credentials) from soft case (transient
        // session expiry). The same error codes that handleResync() checks are also
        // thrown by portalGrades() when the stored credentials can't be used. Setting
        // this ref here, before the popup gate runs, lets the timer bypass the
        // "don't show again" suppression for genuinely broken credentials.
        const code = (result.err as { code?: string }).code
        if (code === 'NOT_CONNECTED' || code === 'NO_CREDENTIALS' || code === 'RELOGIN_FAILED') {
          needsReconnectAtLoad.current = true
        }
      })
    }).catch(() => {})

    const resyncTimer = setTimeout(() => {
      // The portal-down notice is decided above, once the live fetch finishes. Skip the resync
      // popup while it may apply: an unreachable portal makes portalGrades() fail too, and the
      // two popups together would be contradictory.
      if (portalDownDetected.current && !portalReachedNow.current) {
        // Nothing here: see the Promise.all above.
      } else if (gpaNeedsResync.current) {
        if (needsReconnectAtLoad.current) {
          // Hard case: credentials are genuinely broken, always surface the warning
          // regardless of any prior "don't show again" dismissal of the soft case.
          // The user must never be permanently unable to discover their school account
          // is disconnected just because they once dismissed a softer transient-error notice.
          setNeedsReconnect(true)
          setShowResyncPopup(true)
        } else if (localStorage.getItem('ns_hide_resync_popup') !== '1') {
          // Soft case: transient session expiry, respect the user's suppression choice.
          setShowResyncPopup(true)
        }
      }
    }, 6000)

    return () => clearTimeout(resyncTimer)
  }, [schoolSite])

  async function handleResync() {
    setResyncing(true)
    setResyncError(null)
    setNeedsReconnect(false)
    try {
      await api.portalSyncProfile()
      const [g, grades, freshData] = await Promise.all([api.portalGpa(), api.portalGrades(), api.me()])
      setPortalUGpa(g.unweightedGpa)
      setPortalWGpa(g.weightedGpa)
      setGpaFetchFailed(g.unweightedGpa === null && g.weightedGpa === null)
      setCourseCount(new Set(grades.grades.map(c => c.name)).size)
      setPortalCourses(grades.grades)
      setData(freshData)
      setShowResyncPopup(false)
    } catch (err) {
      const code = (err as { code?: string }).code
      if (code === 'NOT_CONNECTED' || code === 'NO_CREDENTIALS' || code === 'RELOGIN_FAILED') {
        setNeedsReconnect(true)
      } else {
        setResyncError('Something went wrong, try again')
      }
    } finally {
      setResyncing(false)
    }
  }

  function retryLoad() {
    setError(null)
    api.me().then(setData).catch(e => setError(e instanceof Error ? e.message : 'Failed'))
  }

  // Milestone card closes on Escape.
  useEffect(() => {
    if (!streakMilestone) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setStreakMilestone(null) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [streakMilestone])

  // ── Derived values ────────────────────────────────────────────────────────
  const now = useMemo(() => new Date(), [])
  const sem = useMemo(() => getSemester(now), [now])

  const view = useMemo(() => {
    if (!data) return null
    const todayStart = startOfDay(now)
    const weekEnd = addDays(todayStart, 7)
    const dueOf = (a: Assignment) => new Date(a.dueDate)
    const order = (a: Assignment, b: Assignment) => dueOf(a).getTime() - dueOf(b).getTime() || priorityRank(a.priority) - priorityRank(b.priority)
    const inWeek = (a: Assignment) => { const d = dueOf(a); return d >= todayStart && d < weekEnd }
    // A task checked off just now stays for its strike-through and collapse, then leaves the list.
    const shown = (a: Assignment) => !a.completed || leaving.has(a.id)
    const open = data.assignments.filter(a => !a.completed).sort(order)
    const dueToday = open.filter(a => sameDay(dueOf(a), now))
    const dueWeek = open.filter(inWeek)
    const rows = data.assignments.filter(a => inWeek(a) && shown(a)).sort(order)
    return {
      todayStart,
      open,
      dueToday,
      dueWeek,
      todayRows: rows.filter(a => sameDay(dueOf(a), now)),
      weekRows: rows.filter(a => !sameDay(dueOf(a), now)),
      // Still open: past due and not done, most recent first.
      overdueRows: data.assignments
        .filter(a => dueOf(a) < todayStart && shown(a))
        .sort((a, b) => dueOf(b).getTime() - dueOf(a).getTime()),
    }
  }, [data, now, leaving])

  // A new account reports 0, which means no grades yet rather than a real 0.00.
  const gpaOrNull = (g: number | null | undefined): number | null => (g != null && g > 0 ? g : null)
  const weightedGpa = schoolSite ? gpaNumber(myGpa.weighted, WEIGHTED_MAX) : gpaOrNull(portalWGpa ?? data?.profile?.weightedGpa)
  const unweightedGpa = schoolSite ? gpaNumber(myGpa.unweighted, UNWEIGHTED_MAX) : gpaOrNull(portalUGpa ?? data?.profile?.unweightedGpa)

  const dbCourseCount = (() => {
    if (!data) return 0
    const isFall = now.getMonth() >= 7
    const semKey = `${now.getFullYear()}-${isFall ? 'FA' : 'SP'}`
    return data.courses.filter(c => c.semester === semKey).length
  })()
  const displayCourseCount = courseCount || dbCourseCount

  // On a phone the Throughline band scrolls sideways: start with this week in view.
  const hasView = view !== null
  useEffect(() => {
    if (!hasView) return
    const band = document.querySelector<HTMLElement>('.td-headed .t7-j-in')
    const cur = band?.querySelector<HTMLElement>('.t7-wk.n')
    if (!band || !cur || band.scrollWidth <= band.clientWidth) return
    band.scrollLeft += cur.getBoundingClientRect().left - band.getBoundingClientRect().left - band.clientWidth / 2
  }, [hasView])

  async function toggleDone(a: Assignment) {
    const next = !a.completed
    setToggleError(null)
    const leave = (on: boolean) => setLeaving(s => { const n = new Set(s); if (on) n.add(a.id); else n.delete(a.id); return n })
    const patch = (completed: boolean) =>
      setData(d => (d ? { ...d, assignments: d.assignments.map(x => (x.id === a.id ? { ...x, completed } : x)) } : d))
    patch(next)
    if (next) {
      showUndo({ id: a.id, title: a.title })
      // Strike through, collapse over 300ms (today.css .td-due.leaving), then drop out of the list.
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduce-motion')
      // Collapse from the row's real height, not a guess (read back once so it applies before the class does).
      const row = document.querySelector<HTMLElement>(`.td-due[data-task="${a.id}"]`)
      if (row) { row.style.setProperty('--h', `${row.offsetHeight}px`); void row.offsetHeight }
      leave(true)
      window.setTimeout(() => leave(false), still ? 0 : LEAVE_MS)
    } else {
      leave(false)
    }
    const save = api.plannerToggle(a.id, next)
    saving.current.set(a.id, save.catch(() => {}))
    try {
      await save
    } catch {
      patch(!next)
      leave(false)
      setUndo(u => (u?.id === a.id ? null : u))
      setToggleError('Could not update that task. Try again.')
    }
  }
  function startUndoTimer() {
    window.clearTimeout(undoTimer.current)
    undoTimer.current = window.setTimeout(() => setUndo(null), UNDO_MS)
  }
  function showUndo(u: { id: number; title: string }) {
    setUndo(u)
    startUndoTimer()
  }
  useEffect(() => () => window.clearTimeout(undoTimer.current), [])

  // Undo: the row comes back where it was (the list is sorted by due date) and the task is reopened.
  async function undoDone() {
    if (!undo) return
    const { id } = undo
    window.clearTimeout(undoTimer.current)
    setUndo(null)
    setToggleError(null)
    const patch = (completed: boolean) =>
      setData(d => (d ? { ...d, assignments: d.assignments.map(x => (x.id === id ? { ...x, completed } : x)) } : d))
    setLeaving(s => { const n = new Set(s); n.delete(id); return n })
    document.querySelector<HTMLElement>(`.td-due[data-task="${id}"]`)?.style.removeProperty('--h')
    patch(false)
    await saving.current.get(id)
    const save = api.plannerToggle(id, false)
    saving.current.set(id, save.catch(() => {}))
    try {
      await save
    } catch {
      patch(true)
      setToggleError('Could not undo that. Try again.')
    }
  }


  if (error) {
    return (
      <div className="td-root">
        <SkyHeader />
        <div className="td-page">
          <div className="td-card" role="alert">
            <h2 className="td-h2">Couldn&apos;t load your dashboard</h2>
            <p className="td-note">{error}</p>
            <button type="button" className="td-pill" onClick={retryLoad}>Try again</button>
          </div>
        </div>
      </div>
    )
  }

  if (!data || !view) {
    // Same blocks, same sizes as the loaded page, so nothing jumps when the data lands.
    return (
      <div className="td-root">
        <SkyHeader />
        <div className="td-page" aria-busy="true" aria-label="Opening your dashboard">
          <div className="td-hello-sk">
            <div className="td-sk" style={{ height: 14, width: 170 }} />
            <div className="td-sk" style={{ height: 40, width: 'min(420px, 80%)', marginTop: 14 }} />
            <div className="td-sk" style={{ height: 18, width: 'min(520px, 90%)', marginTop: 16 }} />
          </div>
          <div className="td-grid">
            <div className="td-col">
              <div className="td-sk td-sk-up" />
              <div className="td-sk td-sk-streak" />
            </div>
            <div className="td-side">
              <div className="td-sk td-sk-stand" />
            </div>
          </div>
          <div className="td-sk td-sk-headed" />
        </div>
      </div>
    )
  }

  // ── Content ───────────────────────────────────────────────────────────────
  const firstName = firstNameOf(data.name)
  const dateLine = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  const semLabel = `${sem.term} ${sem.start.getFullYear()}`
  const dueOf = (a: Assignment) => new Date(a.dueDate)
  const shortDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

  // The briefing: today's work in "do this first" order (priority, then earliest due, then longest).
  const doFirst = [...view.dueToday].sort((a, b) =>
    priorityRank(a.priority) - priorityRank(b.priority) ||
    dueOf(a).getTime() - dueOf(b).getTime() ||
    b.estimatedMinutes - a.estimatedMinutes
  )
  const headline = briefing({
    dueToday: doFirst,
    overdue: view.open.filter(a => dueOf(a) < view.todayStart),
    restOfWeek: view.dueWeek.length - view.dueToday.length,
    semesterDaysLeft: sem.daysLeft,
    now,
  })

  // Classes: portal first, database second. Lowest grade first, so the ones that need attention lead.
  const classRows: ClassRow[] = (() => {
    if (portalCourses && portalCourses.length > 0) {
      const seen = new Set<string>()
      return portalCourses
        .filter(c => { const k = `${normName(c.name)}|${c.period}`; if (seen.has(k)) return false; seen.add(k); return true })
        .map(c => ({ key: c.id, name: c.name, teacher: teacherName(c.teacher), period: c.period || (cleanClass(c.name).period ?? ''), avg: c.average, letter: c.letterGrade }))
    }
    const semKey = `${now.getFullYear()}-${now.getMonth() >= 7 ? 'FA' : 'SP'}`
    const current = data.courses.filter(c => c.semester === semKey)
    return (current.length > 0 ? current : data.courses)
      .map(c => ({ key: String(c.id), name: c.name, teacher: teacherName(c.teacher), period: String(c.period), avg: c.grade ? c.grade.percentage : null, letter: c.grade ? c.grade.letterGrade : null }))
  })().sort((a, b) => (a.avg ?? Infinity) - (b.avg ?? Infinity) || a.name.localeCompare(b.name))
  const shownClasses = showAllClasses ? classRows : classRows.slice(0, CLASS_PREVIEW)
  const hiddenClasses = classRows.length - CLASS_PREVIEW
  const belowB = (c: ClassRow) => (c.avg !== null ? c.avg < 80 : /^[CDF]/i.test(c.letter ?? ''))

  // Category and points for a task come from the school portal's upcoming list when it has the same task.
  const detailFor = (a: Assignment): string => {
    const course = portalCourses?.find(c => sameClass(c.name, a.subject))
    const u = course?.upcomingAssignments?.find(x => normName(x.name) === normName(a.title))
    if (u?.category) return u.totalPoints ? `${u.category}, ${u.totalPoints} pts` : u.category
    return a.estimatedMinutes > 0 ? minutesLabel(a.estimatedMinutes) : ''
  }

  const todayMinutes = view.dueToday.reduce((s, a) => s + (a.estimatedMinutes || 0), 0)

  // Up next: today in full, the rest of the week up to SHOWN_ROWS rows in all, grouped by day name.
  const weekCap = Math.max(0, SHOWN_ROWS - view.todayRows.length)
  const weekGroups: Array<{ label: string; items: Assignment[] }> = []
  for (const a of view.weekRows.slice(0, weekCap)) {
    const label = dueOf(a).toLocaleDateString('en-US', { weekday: 'long' })
    const g = weekGroups[weekGroups.length - 1]
    if (g && g.label === label) g.items.push(a)
    else weekGroups.push({ label, items: [a] })
  }
  const hiddenWeek = Math.max(0, view.weekRows.length - weekCap)
  const shownOverdue = showAllOverdue ? view.overdueRows : view.overdueRows.slice(0, OVERDUE_PREVIEW)
  const hiddenOverdue = view.overdueRows.length - OVERDUE_PREVIEW

  // While the milestone card is up the streak bar shows the milestone just reached.
  const bar = streakBar(dayStreak, streakMilestone ?? undefined)
  const toGo = bar.target.days - dayStreak
  const milestoneBar = streakMilestone ? streakBar(streakMilestone.days, streakMilestone) : null
  const milestoneSince = streakMilestone
    ? addDays(startOfDay(now), -(streakMilestone.days - 1)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : ''
  const streakNote = !checkedIn
    ? 'At risk. No check-in yet today.'
    : streakMilestone
    ? `${streakMilestone.tag} reached.`
    : toGo > 0
    ? `${toGo} more ${toGo === 1 ? 'day' : 'days'} to reach ${bar.target.tag}`
    : 'Every milestone reached.'

  const gpaBig = weightedGpa ?? unweightedGpa
  const gpaCaption: React.ReactNode = schoolSite
    ? (gpaBig === null
      ? <>Work it out in the <Link href="/grades?calc=gpa">GPA calculator</Link>.</>
      : 'Your own numbers, saved on this device.')
    : gpaBig === null && displayCourseCount === 0
      ? 'Connect your school account to see your GPA.'
      : `${displayCourseCount} ${displayCourseCount === 1 ? 'course' : 'courses'}, ${semLabel}`

  const taskRow = (a: Assignment, due: string) => {
    const detail = detailFor(a)
    return (
      <li key={a.id} data-task={a.id} className={`td-row td-due${a.completed ? ' done' : ''}${leaving.has(a.id) ? ' leaving' : ''}`}>
        {/* The checkbox is the only way to check a task off; the title opens it. */}
        <input
          type="checkbox"
          className="td-cb"
          checked={a.completed}
          onChange={() => toggleDone(a)}
          aria-label={`Mark ${a.title} ${a.completed ? 'not done' : 'done'}`}
        />
        {/* Plan has no single-assignment view yet, so the title opens Plan. */}
        <Link href="/planner" className="td-tl">
          <span className="td-t">{a.title}</span>
          <span className="td-s" title={a.subject}>{className(a.subject)}{detail ? ` · ${detail}` : ''}</span>
        </Link>
        <span className="td-w">{due}</span>
      </li>
    )
  }

  return (
    <div className="td-root">
      <SkyHeader />
      <div className="td-page">
        {/* A. Header: date, greeting, the day in one line, Add task */}
        <header className="td-hello td-in" style={{ '--i': 0 } as React.CSSProperties}>
          <p className="td-date">{dateLine}</p>
          <h1 className="td-h1">{greeting(now)}, {firstName}</h1>
          <div className="td-brief-row">
            <p className="td-brief">
              {headline} <Link href="/planner">Open plan</Link>
            </p>
            <div className="td-hello-r">
              {DEV_TOOLS && data.role === 'DEV' && (
                <button type="button" className="td-pill td-pill-sm td-pill-q" onClick={() => window.dispatchEvent(new Event('ns:test-idle-overlay'))}>
                  Play idle animation
                </button>
              )}
              <Link href="/planner?add=1" className="td-pill td-pill-sm">Add task</Link>
            </div>
          </div>
        </header>

        {/* B. What do I need to do? / How am I doing? */}
        <div className="td-grid">
          <div className="td-col">
            <section className="td-card td-up td-in" style={{ '--i': 1 } as React.CSSProperties} aria-labelledby="td-up-h">
              <h2 id="td-up-h" className="td-h2">Up next</h2>
              {toggleError && <p className="td-err" role="alert">{toggleError}</p>}

              {view.overdueRows.length > 0 && (
                <div className="td-grp">
                  <h3 className="td-dayh td-late">Still open</h3>
                  <ul className="td-list">{shownOverdue.map(a => taskRow(a, shortDate(dueOf(a))))}</ul>
                  {hiddenOverdue > 0 && (
                    <button type="button" className="td-more" onClick={() => setShowAllOverdue(v => !v)} aria-expanded={showAllOverdue}>
                      {showAllOverdue ? 'Show fewer' : `+ ${hiddenOverdue} more`}
                    </button>
                  )}
                </div>
              )}

              <div className="td-grp">
                <h3 className="td-dayh">
                  Today
                  {todayMinutes > 0 && <span>About {minutesLabel(todayMinutes)} of work</span>}
                </h3>
                {view.todayRows.length === 0
                  ? <p className="td-note">Nothing due. Enjoy it.</p>
                  : <ul className="td-list">{view.todayRows.map(a => taskRow(a, timeLabel(dueOf(a))))}</ul>}
              </div>

              <div className="td-grp">
                <h3 className="td-dayh">Rest of the week</h3>
                {view.weekRows.length === 0 ? (
                  <p className="td-note">Nothing due this week.</p>
                ) : (
                  weekGroups.map(g => (
                    <div key={g.label} className="td-day">
                      <h4 className="td-dayn">{g.label}</h4>
                      <ul className="td-list">{g.items.map(a => taskRow(a, timeLabel(dueOf(a))))}</ul>
                    </div>
                  ))
                )}
                {hiddenWeek > 0 && <Link href="/planner" className="td-more">{hiddenWeek} more this week in Plan</Link>}
              </div>

              {view.open.length > 0 ? (
                <Link href="/planner" className="td-more td-pending">
                  {view.open.length} {view.open.length === 1 ? 'assignment' : 'assignments'} not turned in
                </Link>
              ) : (
                <p className="td-note td-pending">Everything is turned in.</p>
              )}
            </section>

            <section className="td-card td-streak td-in" style={{ '--i': 3 } as React.CSSProperties} aria-label="Check-in streak">
              <button type="button" className="td-stk" onClick={() => setShowStreakPopup(true)} aria-haspopup="dialog">
                <span className="td-stk-h">
                  <span>Check-in streak</span>
                  <b>{dayStreak} {dayStreak === 1 ? 'day' : 'days'}</b>
                </span>
                <StreakBars bar={bar} streak={dayStreak} risk={!checkedIn} caps={false} />
                <span className={`td-s${!checkedIn ? ' td-late' : ''}`}>{streakNote}</span>
              </button>
              {!checkedIn && <button type="button" className="td-ci" onClick={checkIn}>Check in now</button>}
            </section>
          </div>

          <div className="td-side">
            <section className="td-card td-stand td-in" style={{ '--i': 2 } as React.CSSProperties} aria-labelledby="td-stand-h">
              <h2 id="td-stand-h" className="td-h2">Where you stand</h2>

              <div className={`td-gpa${hideGpa ? ' td-hid' : ''}`}>
                {gpaBig !== null ? (
                  <div className="td-gpa-n">
                    <span className="td-gv td-gpa-big" aria-hidden={hideGpa}>{gpaBig.toFixed(2)}</span>
                    <small>{weightedGpa !== null ? 'weighted' : 'unweighted'}</small>
                    {weightedGpa !== null && unweightedGpa !== null && (
                      <span className="td-g2"><b className="td-gv" aria-hidden={hideGpa}>{unweightedGpa.toFixed(2)}</b> unweighted</span>
                    )}
                  </div>
                ) : null}
                {gpaBig !== null && (
                  <button
                    type="button"
                    className="td-eye"
                    onClick={toggleGpa}
                    aria-pressed={hideGpa}
                    aria-label={hideGpa ? 'Show GPA' : 'Hide GPA'}
                    title={hideGpa ? 'Show GPA' : 'Hide GPA'}
                  >
                    {hideGpa ? <EyeOffIcon7 /> : <EyeIcon7 />}
                  </button>
                )}
              </div>
              <p className="td-s td-gpa-c">{gpaCaption}</p>

              {schoolSite ? (
                <ul className="td-list">
                  {SCHOOL_TOOLS.map(t => (
                    <li key={t.href}>
                      <Link href={t.href} className="td-row td-cls">
                        <span>
                          <span className="td-t">{t.name}</span>
                          <span className="td-s">{t.desc}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : classRows.length === 0 ? (
                <p className="td-note">
                  No classes yet. <Link href="/settings">Connect your school account</Link> to see them here.
                </p>
              ) : (
                <ul className="td-list">
                  {shownClasses.map(c => (
                    <li key={c.key}>
                      <Link href={`/grades?class=${encodeURIComponent(c.name)}`} className={`td-row td-cls${belowB(c) ? ' low' : ''}`} title={c.name}>
                        <span>
                          <span className="td-t">{cleanClass(c.name).name}</span>
                          <span className="td-s">{[c.period ? `Period ${c.period}` : '', c.teacher].filter(Boolean).join(' · ')}</span>
                        </span>
                        <span className="td-a">
                          {c.avg === null ? '' : Number.isInteger(c.avg) ? c.avg : c.avg.toFixed(1)}
                          {c.letter ? <span className="td-l"><GradeLetter grade={c.letter} avg={c.avg} empty="" /></span> : null}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {!schoolSite && hiddenClasses > 0 && (
                <button type="button" className="td-more" onClick={() => setShowAllClasses(v => !v)} aria-expanded={showAllClasses}>
                  {showAllClasses ? 'Show fewer' : `+ ${hiddenClasses} more ${hiddenClasses === 1 ? 'class' : 'classes'}`}
                </button>
              )}

              {schoolSite ? (
                <nav className="td-ql" aria-label="Grades and tools">
                  <Link href="/grades">Grades</Link>
                  <Link href="/tools">All tools</Link>
                </nav>
              ) : (
                <nav className="td-ql" aria-label="Grades and records">
                  <Link href="/grades">Grades</Link>
                  <Link href="/grades/attendance">Attendance</Link>
                  <Link href="/grades/transcript">Transcript</Link>
                  <Link href="/grades/report-card">Report card</Link>
                  <Link href="/grades/what-if">What-if</Link>
                </nav>
              )}
            </section>
          </div>
        </div>

        {/* C. Where am I headed? */}
        <section className="td-headed td-in" style={{ '--i': 4 } as React.CSSProperties} aria-labelledby="td-headed-h">
          <h2 id="td-headed-h" className="td-h2">Where you&apos;re headed</h2>
          <Throughline quiet gradeLevel={data.profile?.gradeLevel} graduationYear={data.profile?.graduationYear} />
        </section>

        {/* Streak milestone card */}
        {streakMilestone && milestoneBar && (
          <div className="td-ms" role="status">
            <div className="td-ms-t">
              <h3>You reached {streakMilestone.tag}</h3>
              <button type="button" className="t7-x" onClick={() => setStreakMilestone(null)} aria-label="Close"><CloseIcon7 /></button>
            </div>
            <p><span className="n">{streakMilestone.days}</span> days in a row. You checked in every day since {milestoneSince}.</p>
            <StreakBars bar={milestoneBar} streak={streakMilestone.days} />
          </div>
        )}

        {/* Streak popup: current streak and milestones */}
        {showStreakPopup && (
          <Modal onClose={() => setShowStreakPopup(false)} maxWidth={360}>
            <div className="td-mo">
              <div className="td-mo-n">{dayStreak}</div>
              <p className="sub">day streak</p>
              <p>{streakEncouragement(dayStreak)}</p>
              <ul className="td-ml" aria-label="Milestones">
                {STREAK_MILESTONES.map(m => {
                  const reached = dayStreak >= m.days
                  return (
                    <li key={m.days} className={reached ? 'on' : ''}>
                      <span className="c">{reached ? <CheckIcon7 /> : null}</span>
                      <b>{m.tag}</b>
                      <span>{m.days} days{reached ? ', reached' : ''}</span>
                    </li>
                  )
                })}
              </ul>
              <button type="button" className="t7-btn pri" onClick={() => setShowStreakPopup(false)}>Got it</button>
            </div>
          </Modal>
        )}

        {/* HAC session expired / resync popup */}
        {showResyncPopup && (
          <Modal onClose={dismissResyncPopup}>
            <div className="td-mo">
              <div className="td-mo-i">{needsReconnect ? <PlugIcon7 /> : <RefreshGlyph />}</div>
              <h3>{needsReconnect ? 'Reconnect your school account' : "Some school data didn't load"}</h3>
              <p>
                {needsReconnect
                  ? "Your saved HAC credentials couldn't be used to sign in. Your password may have changed, or credentials weren't saved. Go to Settings to sign in again and everything will sync automatically."
                  : gpaFetchFailed
                  ? 'Your GPA and course list couldn’t be fetched. Your HAC session may have expired mid-load. Hit "Re-sync" to reconnect and pull everything in together.'
                  : 'Your GPA loaded fine, but your course list couldn’t be fetched. Your HAC session may have expired mid-load. Hit "Re-sync" to reconnect and pull everything in together.'}
              </p>
              {resyncError && <div className="td-mo-e" role="alert">{resyncError}</div>}
              {needsReconnect ? (
                <button type="button" className="t7-btn pri" onClick={() => { setShowResyncPopup(false); router.push('/settings') }}>
                  Go to Settings to reconnect
                </button>
              ) : (
                <button type="button" className="t7-btn pri" onClick={handleResync} disabled={resyncing}>
                  {resyncing ? 'Syncing...' : 'Re-sync with HAC'}
                </button>
              )}
              <button type="button" className="t7-btn" onClick={dismissResyncPopup}>Dismiss</button>
              {!needsReconnect && (
                <label className="td-mo-c">
                  <input type="checkbox" checked={dontShowResyncAgain} onChange={e => setDontShowResyncAgain(e.target.checked)} />
                  Don&apos;t show this again
                </label>
              )}
            </div>
          </Modal>
        )}

        {/* School portal genuinely unreachable: informational only, no retry action */}
        {showPortalDownNotice && (
          <Modal onClose={dismissPortalDownNotice}>
            <div className="td-mo">
              <div className="td-mo-i"><WarnIcon7 /></div>
              <h3>Your school portal is down</h3>
              <p>
                We haven&apos;t been able to reach your school&apos;s portal for a while. This looks like an
                outage on their end, not a problem with your account. There&apos;s nothing to do here; we&apos;ll
                keep syncing automatically as soon as it&apos;s back online.
              </p>
              <button type="button" className="t7-btn pri" onClick={dismissPortalDownNotice}>Got it</button>
              <label className="td-mo-c">
                <input type="checkbox" checked={dontShowPortalDownAgain} onChange={e => setDontShowPortalDownAgain(e.target.checked)} />
                Don&apos;t show this again
              </label>
            </div>
          </Modal>
        )}

        {/* Connect school account modal (shown after OAuth sign-up) */}
        {showConnectModal && (
          <Modal onClose={dismissConnectModal}>
            <div className="td-mo">
              <div className="td-mo-i"><PlugIcon7 /></div>
              <h3>Connect your school account</h3>
              <p>You haven&apos;t connected your HAC or Canvas accounts yet. Connect them to unlock your grades, assignments,<AiOnly> AI study tools,</AiOnly> and much more.</p>
              <button type="button" className="t7-btn pri" onClick={() => { setShowConnectModal(false); router.push('/settings') }}>
                Connect my school account
              </button>
              <button type="button" className="t7-btn" onClick={dismissConnectModal}>Skip for now</button>
              <label className="td-mo-c">
                <input type="checkbox" checked={dontShowConnectAgain} onChange={e => setDontShowConnectAgain(e.target.checked)} />
                Don&apos;t show this again
              </label>
            </div>
          </Modal>
        )}
      </div>

      {/* Always in the page so screen readers hear each new "Done." */}
      <div className="td-toast-at" role="status" aria-live="polite">
        {undo && (
          <div
            key={undo.id}
            className="td-toast"
            onMouseEnter={() => window.clearTimeout(undoTimer.current)}
            onMouseLeave={startUndoTimer}
            onFocus={() => window.clearTimeout(undoTimer.current)}
            onBlur={startUndoTimer}
          >
            <span>Done.</span>
            <button type="button" className="td-toast-b" onClick={undoDone} aria-label={`Undo, mark ${undo.title} not done`}>Undo</button>
          </div>
        )}
      </div>
    </div>
  )
}
