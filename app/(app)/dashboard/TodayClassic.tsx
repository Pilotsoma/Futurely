'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { api, type NormalizedCourse, type StudentData } from '@/lib/api'
import { consumeStudentPrefetch } from '@/lib/prefetch'
import { usePerformanceMode } from '@/lib/performanceMode'
import Modal from '@/components/ui/Modal'
import { AiOnly, useIsSchoolSite } from '@/components/providers/SiteModeProvider'
import { gpaNumber, useMyGpa, UNWEIGHTED_MAX, WEIGHTED_MAX } from '@/lib/myGpa'
import { SCHOOL_TOOLS } from '@/lib/schoolTools'
import Throughline, { getSemester } from '@/components/v7/Throughline'
import {
  ArrowUpRightIcon7, ChevIcon7, CheckIcon7, CloseIcon7, EyeIcon7, EyeOffIcon7, PlugIcon7, PlusIcon7, WarnIcon7,
} from '@/components/v7/icons'
import './today-classic.css'
import {
  STREAK_MILESTONES, addDays, classKey, dayHeading, dueWord, firstNameOf, greeting, minutesLabel, normName,
  priorityRank, sameClass, sameDay, shortClass, startOfDay, streakBar, streakEncouragement, timeLabel,
  type Assignment, type StreakBar,
} from './helpers'
import GradeLetter from '@/components/ui/GradeLetter'

const SHOWN_ROWS = 10

/** Eased count from the last shown value to the target. Skips straight to the target under reduced motion. */
function useCountUp(target: number | null, reduced: boolean, duration: number): number {
  const [val, setVal] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    if (target === null || reduced) return
    const start = performance.now()
    const begin = from.current
    let raf = 0
    const tick = (now: number) => {
      const p = Math.min((now - start) / duration, 1)
      const v = begin + (target - begin) * (1 - Math.pow(1 - p, 3))
      from.current = v
      setVal(v)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, reduced, duration])
  if (target === null) return 0
  return reduced ? target : val
}

const RefreshGlyph = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M16.5 10a6.5 6.5 0 0 1-11.2 4.5M3.5 10a6.5 6.5 0 0 1 11.2-4.5" />
    <path d="M14.8 2.8v3h-3M5.2 17.2v-3h3" />
  </svg>
)

function StreakBars({ bar, streak, risk = false }: { bar: StreakBar; streak: number; risk?: boolean }) {
  return (
    <div className="td-st" aria-hidden="true">
      <div>
        {Array.from({ length: bar.segments }, (_, k) => {
          const j = k + 1
          const cls = [j <= bar.filled ? 'f' : '', bar.marks.has(j) ? 'm' : '', risk && streak > 0 && j === bar.filled + 1 ? 'r' : '']
          return <i key={j} className={cls.filter(Boolean).join(' ')} />
        })}
      </div>
      <span className="t7-cap"><span>{bar.left}</span><span>{bar.right}</span></span>
    </div>
  )
}

interface ClassRow {
  key: string
  name: string
  teacher: string
  period: string
  avg: number | null
  letter: string | null
  upcoming: NormalizedCourse['upcomingAssignments']
}

/** Today's classic look (the default; lib/uiLook.ts): the dashboard as it was before the sky redesign. */
export default function TodayClassic() {
  const router = useRouter()
  // The school site (myfuturely.app) has no school portal: the GPA is the one
  // the student saved, and a Tools panel takes the place of Classes.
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
  const [touched, setTouched] = useState<Set<number>>(() => new Set())
  const [toggleError, setToggleError] = useState<string | null>(null)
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
      // A cached answer (result.g.cached) doesn't show the portal is up, so it counts as no answer here.
      Promise.all([portalSyncStatusPromise, portalGradesPromise]).then(([syncStatus, result]) => {
        const reachedLive = result.ok && !result.g.cached
        if (syncStatus?.portalDown && !reachedLive && localStorage.getItem('ns_hide_portal_down_notice') !== '1') {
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

  // ── Derived values (computed before hooks so they can be passed as targets) ──
  const now = useMemo(() => new Date(), [])
  const sem = useMemo(() => getSemester(now), [now])

  const view = useMemo(() => {
    if (!data) return null
    const todayStart = startOfDay(now)
    const weekEnd = addDays(todayStart, 7)
    const dueOf = (a: Assignment) => new Date(a.dueDate)
    const order = (a: Assignment, b: Assignment) => dueOf(a).getTime() - dueOf(b).getTime() || priorityRank(a.priority) - priorityRank(b.priority)
    const inWeek = (a: Assignment) => { const d = dueOf(a); return d >= todayStart && d < weekEnd }
    const open = data.assignments.filter(a => !a.completed).sort(order)
    const dueToday = open.filter(a => sameDay(dueOf(a), now))
    const dueWeek = open.filter(inWeek)
    const rows = data.assignments.filter(a => inWeek(a) && (!a.completed || touched.has(a.id))).sort(order)
    // Not done and due in the last 7 days: listed first under "Overdue". Older ones stay
    // out of the list (they still count in Pending). One ticked off here stays until reload.
    const overdueStart = addDays(todayStart, -7)
    const overdueRows = data.assignments.filter(a => {
      const d = dueOf(a)
      return d >= overdueStart && d < todayStart && (!a.completed || touched.has(a.id))
    }).sort(order)
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(todayStart, i)
      return { date, items: dueWeek.filter(a => sameDay(dueOf(a), date)) }
    })
    return {
      todayStart,
      open,
      dueToday,
      dueWeek,
      rows,
      overdueRows,
      listRows: [...overdueRows, ...rows],
      days,
      overdue: open.filter(a => dueOf(a) < todayStart).length,
      later: open.filter(a => dueOf(a) >= weekEnd).length,
    }
  }, [data, now, touched])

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

  // ── All hooks must be called before any early return ──────────────────────
  const reduced = usePerformanceMode()
  const cuToday = useCountUp(view ? view.dueToday.length : null, reduced, 600)
  const cuWeek = useCountUp(view ? view.dueWeek.length : null, reduced, 700)
  const cuPending = useCountUp(view ? view.open.length : null, reduced, 750)
  const cuStreak = useCountUp(dayStreak, reduced, 500)
  const cuW = useCountUp(weightedGpa, reduced, 900)
  const cuU = useCountUp(unweightedGpa, reduced, 900)

  // On a phone the Throughline band scrolls sideways: start with this week in view.
  const hasView = view !== null
  useEffect(() => {
    if (!hasView) return
    const band = document.querySelector<HTMLElement>('.td-page .t7-j.band')
    const cur = band?.querySelector<HTMLElement>('.t7-wk.n')
    if (!band || !cur || band.scrollWidth <= band.clientWidth) return
    band.scrollLeft += cur.getBoundingClientRect().left - band.getBoundingClientRect().left - band.clientWidth / 2
  }, [hasView])

  async function toggleDone(a: Assignment) {
    const next = !a.completed
    setToggleError(null)
    setTouched(s => new Set(s).add(a.id))
    const patch = (completed: boolean) =>
      setData(d => (d ? { ...d, assignments: d.assignments.map(x => (x.id === a.id ? { ...x, completed } : x)) } : d))
    patch(next)
    try {
      await api.plannerToggle(a.id, next)
    } catch {
      patch(!next)
      setToggleError('Could not update that task. Try again.')
    }
  }

  if (error) {
    return (
      <div className="t7-stack td-page">
        <div className="t7-panel pad" role="alert">
          <div className="t7-sec-h"><h2>Couldn&apos;t load your dashboard</h2></div>
          <p className="td-note">{error}</p>
          <button type="button" className="t7-btn pri" onClick={retryLoad} style={{ marginBottom: 14 }}>Try again</button>
        </div>
      </div>
    )
  }

  if (!data || !view) {
    return (
      <div className="t7-stack td-page" aria-busy="true" aria-label="Opening your dashboard">
        <div>
          <div className="td-sk" style={{ height: 50, width: 'min(420px, 80%)' }} />
          <div className="td-sk" style={{ height: 18, width: 160, marginTop: 14 }} />
        </div>
        <div className="t7-kpis">
          {Array.from({ length: 5 }, (_, i) => <div key={i} className="td-sk td-sk-k" />)}
        </div>
        <div className="td-sk" style={{ height: 190, borderRadius: 14 }} />
        <div className="td-cols">
          <div className="td-sk td-sk-p" />
          <div className="td-sk td-sk-p" />
        </div>
      </div>
    )
  }

  // ── Content ───────────────────────────────────────────────────────────────
  const firstName = firstNameOf(data.name)
  const dateLine = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  const semLabel = `${sem.term} ${sem.start.getFullYear()}`
  const dueOf = (a: Assignment) => new Date(a.dueDate)

  // Now / Next: the first two open assignments due today.
  const [nowItem, nextItem] = view.dueToday
  const stripText = (a: Assignment) => {
    const t = timeLabel(dueOf(a))
    return t ? `${a.title}, due ${t}` : a.title
  }
  const stripLabel = nowItem
    ? `Now: ${stripText(nowItem)}.${nextItem ? ` Next: ${stripText(nextItem)}.` : ''} Open Plan`
    : 'Nothing due today. Open Plan'

  // Classes with a grade first, by period; classes with no grade (study hall, not graded yet) last.
  const byGradeThenPeriod = (a: ClassRow, b: ClassRow) =>
    Number(a.avg == null || !Number.isFinite(a.avg)) - Number(b.avg == null || !Number.isFinite(b.avg))
    || (parseInt(a.period, 10) || 99) - (parseInt(b.period, 10) || 99)
    || a.name.localeCompare(b.name)

  // Per-class "next due": Futurely assignments first, the school portal's upcoming list second.
  const classRows: ClassRow[] = (() => {
    if (portalCourses && portalCourses.length > 0) {
      const seen = new Set<string>()
      return portalCourses
        .filter(c => { const k = `${normName(c.name)}|${c.period}`; if (seen.has(k)) return false; seen.add(k); return true })
        .map(c => ({ key: c.id, name: c.name, teacher: c.teacher, period: c.period, avg: c.average, letter: c.letterGrade, upcoming: c.upcomingAssignments ?? [] }))
        .sort(byGradeThenPeriod)
    }
    const semKey = `${now.getFullYear()}-${now.getMonth() >= 7 ? 'FA' : 'SP'}`
    const current = data.courses.filter(c => c.semester === semKey)
    return (current.length > 0 ? current : data.courses)
      .map(c => ({ key: String(c.id), name: c.name, teacher: c.teacher, period: String(c.period), avg: c.grade ? c.grade.percentage : null, letter: c.grade ? c.grade.letterGrade : null, upcoming: [] }))
      .sort(byGradeThenPeriod)
  })()

  const nextDueFor = (c: ClassRow): string => {
    const hit = view.open.find(a => dueOf(a) >= view.todayStart && sameClass(a.subject, c.name))
    if (hit) return `${hit.title}, ${dueWord(dueOf(hit), now)}`
    const up = c.upcoming
      .map(u => ({ u, d: new Date(u.dateDue) }))
      .filter(x => !Number.isNaN(x.d.getTime()) && x.d >= view.todayStart)
      .sort((a, b) => a.d.getTime() - b.d.getTime())[0]
    return up ? `${up.u.name}, ${dueWord(up.d, now)}` : 'Nothing due'
  }

  // Category and points for a task come from the school portal's upcoming list when it has the same task.
  const detailFor = (a: Assignment): string => {
    const course = portalCourses?.find(c => sameClass(c.name, a.subject))
    const u = course?.upcomingAssignments?.find(x => normName(x.name) === normName(a.title))
    if (u?.category) return u.totalPoints ? `${u.category}, ${u.totalPoints} pts` : u.category
    return a.estimatedMinutes > 0 ? minutesLabel(a.estimatedMinutes) : ''
  }

  // "Do this first": the open task that matters most now. Priority, then earliest due, then longest.
  const pool = view.dueToday.length > 0 ? view.dueToday : view.dueWeek
  const first = [...pool].sort((a, b) =>
    priorityRank(a.priority) - priorityRank(b.priority) ||
    dueOf(a).getTime() - dueOf(b).getTime() ||
    b.estimatedMinutes - a.estimatedMinutes
  )[0]
  const firstWhen = (() => {
    if (!first) return ''
    const d = dueOf(first)
    const t = timeLabel(d)
    const word = dueWord(d, now)
    return t ? `${word} at ${t}` : word
  })()
  const firstReason = first
    ? [
        `${first.subject}.`,
        first.priority ? `${first.priority.charAt(0).toUpperCase()}${first.priority.slice(1).toLowerCase()} priority,` : '',
        first.estimatedMinutes > 0 ? `about ${minutesLabel(first.estimatedMinutes)},` : '',
        `due ${firstWhen}.`,
      ].filter(Boolean).join(' ')
    : ''

  // KPI evidence and captions
  const busiest = view.days.reduce((best, d) => (d.items.length > best.items.length ? d : best), view.days[0])
  const weekNote = (() => {
    if (view.dueWeek.length === 0) return 'Nothing due this week.'
    if (busiest.items.length < 2) return 'No more than one a day.'
    const diff = Math.round((busiest.date.getTime() - view.todayStart.getTime()) / 86_400_000)
    if (diff === 0) return `${busiest.items.length} are due today.`
    if (diff === 1) return `${busiest.items.length} land tomorrow.`
    return `${busiest.items.length} land on ${busiest.date.toLocaleDateString('en-US', { weekday: 'long' })}.`
  })()
  const todayMinutes = view.dueToday.reduce((s, a) => s + (a.estimatedMinutes || 0), 0)
  const pendingBlocks = Math.min(view.open.length, 12)
  const pendingWeekBlocks = view.open.length > 0 ? Math.min(pendingBlocks, Math.max(view.dueWeek.length > 0 ? 1 : 0, Math.round((view.dueWeek.length / view.open.length) * pendingBlocks))) : 0
  const pendingCaption = [
    `${view.dueWeek.length} this week`,
    view.later > 0 ? `${view.later} next` : '',
    view.overdue > 0 ? `${view.overdue} overdue` : '',
  ].filter(Boolean).join(', ')

  // While the milestone card is up the streak bar shows the milestone just reached, as in the mock.
  const bar = streakBar(dayStreak, streakMilestone ?? undefined)
  const toGo = bar.target.days - dayStreak
  const milestoneBar = streakMilestone ? streakBar(streakMilestone.days, streakMilestone) : null
  const milestoneSince = streakMilestone
    ? addDays(startOfDay(now), -(streakMilestone.days - 1)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : ''

  // When an overdue task was due: yesterday, a weekday, or the date when a week back
  // would name today's weekday.
  const lateLabel = (d: Date): string => {
    const back = Math.round((view.todayStart.getTime() - startOfDay(d).getTime()) / 86_400_000)
    if (back <= 1) return 'Due yesterday'
    return `Due ${d.toLocaleDateString('en-US', back < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' })}`
  }

  let lastDay = ''
  const hiddenRows = Math.max(0, view.listRows.length - SHOWN_ROWS)

  return (
    <div className="t7-stack td-page">
      {/* Greeting */}
      <div className="t7-hello">
        <div className="td-hello-l">
          <p className="t7-dt td-eyebrow">{dateLine}</p>
          <h1>{greeting(now)}, {firstName}</h1>
          <Link href="/planner" className="td-nn" aria-label={stripLabel}>
            {nowItem ? (
              <>
                <span className="td-nn-i"><i className="td-live" /><b>Now</b><span className="td-nn-t">{stripText(nowItem)}</span></span>
                {nextItem && <span className="td-nn-i"><b>Next</b><span className="td-nn-t">{stripText(nextItem)}</span></span>}
              </>
            ) : (
              <span className="td-nn-i"><i className="td-live off" />Nothing due today</span>
            )}
            <span className="td-nn-go">Open Plan<ChevIcon7 /></span>
          </Link>
        </div>
        <div className="td-hello-r">
          {data.role === 'DEV' && (
            <button type="button" className="t7-btn" onClick={() => window.dispatchEvent(new Event('ns:test-idle-overlay'))}>
              Play idle animation
            </button>
          )}
          <Link href="/planner?add=1" className="t7-btn pri"><PlusIcon7 />Add task</Link>
        </div>
      </div>

      {/* KPI cards */}
      <div className="t7-kpis">
        <article className={`t7-k${hideGpa ? ' td-hid' : ''}`} aria-label="GPA">
          <div className="t7-k-l">
            <span>GPA</span>
            <span className="t7-k-b">
              <button
                type="button"
                className="t7-eye"
                onClick={toggleGpa}
                aria-pressed={hideGpa}
                aria-label={hideGpa ? 'Show GPA' : 'Hide GPA'}
                title={hideGpa ? 'Show GPA' : 'Hide GPA'}
              >
                {hideGpa ? <EyeOffIcon7 /> : <EyeIcon7 />}
              </button>
              {schoolSite
                ? <Link href="/grades?calc=gpa" className="t7-arr" aria-label="Open the GPA calculator"><ArrowUpRightIcon7 /></Link>
                : <Link href="/grades/what-if" className="t7-arr" aria-label="Open What-If"><ArrowUpRightIcon7 /></Link>}
            </span>
          </div>
          <div className="t7-k-r">
            <div className="t7-k-n">
              <span className="td-gv" aria-hidden={hideGpa}>{weightedGpa === null ? '--' : cuW.toFixed(2)}</span>
              <small>weighted</small>
            </div>
            <div className="td-ev">
              <div className="td-g2">
                <b className="td-gv" aria-hidden={hideGpa}>{unweightedGpa === null ? '--' : cuU.toFixed(2)}</b>unweighted
              </div>
            </div>
          </div>
          <p>
            {schoolSite
              ? (weightedGpa === null && unweightedGpa === null
                ? <>Work it out in the <Link href="/grades?calc=gpa" className="td-in">GPA calculator</Link>.</>
                : 'Your own numbers, saved on this device.')
              : weightedGpa === null && unweightedGpa === null && displayCourseCount === 0
                ? 'Connect your school account to see your GPA.'
                : `${displayCourseCount} ${displayCourseCount === 1 ? 'course' : 'courses'}, ${semLabel}`}
          </p>
        </article>

        <article className="t7-k" aria-label="Due today">
          <div className="t7-k-l">
            <span>Due today</span>
            <Link href="/planner" className="t7-arr" aria-label="Open Plan, due today"><ArrowUpRightIcon7 /></Link>
          </div>
          <div className="t7-k-r">
            <div className="t7-k-n">{Math.round(cuToday)}</div>
            <div className="td-ev">
              <div className="td-dt">
                {view.dueToday.slice(0, 3).map(a => {
                  const t = timeLabel(dueOf(a))
                  return (
                    <span key={a.id}>
                      <i className={`t7-mk ${classKey(a.subject)}`} />
                      <em>{shortClass(a.subject)}{t ? `, ${t}` : ''}</em>
                    </span>
                  )
                })}
                {view.dueToday.length > 3 && <span className="more">{view.dueToday.length - 3} more</span>}
              </div>
            </div>
          </div>
          <p>{view.dueToday.length === 0 ? 'Nothing due today.' : todayMinutes > 0 ? `About ${minutesLabel(todayMinutes)} of work.` : 'Finish these before the day ends.'}</p>
        </article>

        <article className="t7-k" aria-label="Due this week">
          <div className="t7-k-l">
            <span>Due this week</span>
            <Link href="/planner" className="t7-arr" aria-label="Open Plan, this week"><ArrowUpRightIcon7 /></Link>
          </div>
          <div className="t7-k-r">
            <div className="t7-k-n">{Math.round(cuWeek)}</div>
            <div className="td-ev">
              <div className="td-days" aria-hidden="true">
                {view.days.map((d, i) => (
                  <div key={i} className={`${i === 0 ? 'now' : ''}${d.items.length === 0 ? ' z' : ''}`}>
                    <span>{d.items.slice(0, 4).map(a => <i key={a.id} style={{ background: `var(--c-${classKey(a.subject)})` }} />)}</span>
                    <b>{d.date.toLocaleDateString('en-US', { weekday: 'narrow' })}</b>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <p>{weekNote}</p>
        </article>

        <article className="t7-k" aria-label="Pending">
          <div className="t7-k-l">
            <span>Pending</span>
            <Link href="/planner" className="t7-arr" aria-label="Open Plan, pending"><ArrowUpRightIcon7 /></Link>
          </div>
          <div className="t7-k-r">
            <div className="t7-k-n">{Math.round(cuPending)}</div>
            <div className="td-ev">
              {view.open.length > 0 && (
                <div className="td-pd" aria-hidden="true">
                  <div>{Array.from({ length: pendingBlocks }, (_, i) => <i key={i} className={i < pendingWeekBlocks ? '' : 'l'} />)}</div>
                  <span className="t7-cap">{pendingCaption}</span>
                </div>
              )}
            </div>
          </div>
          <p>{view.open.length === 0 ? 'You are all caught up.' : 'Assigned and not turned in yet.'}</p>
        </article>

        <article className="t7-k stk" aria-label="Check-in streak">
          <div className="t7-k-l">
            <span>Check-in streak</span>
            <button type="button" className="t7-arr" onClick={() => setShowStreakPopup(true)} aria-haspopup="dialog" aria-label="Open milestones">
              <ArrowUpRightIcon7 />
            </button>
          </div>
          <div className="t7-k-r">
            <div className="t7-k-n">{Math.round(cuStreak)}<small>{dayStreak === 1 ? 'day' : 'days'}</small></div>
            <div className="td-ev"><StreakBars bar={bar} streak={dayStreak} risk={!checkedIn} /></div>
          </div>
          {!checkedIn ? (
            <>
              <p><span className="chg">At risk.</span> No check-in yet today.</p>
              <button type="button" className="td-ci" onClick={checkIn}>Check in now</button>
            </>
          ) : streakMilestone ? (
            <p><span className="ok">{streakMilestone.tag} reached.</span> Checked in today.</p>
          ) : toGo > 0 ? (
            <p><span className="ok">Safe today.</span> {toGo} more {toGo === 1 ? 'day' : 'days'} to reach {bar.target.tag}.</p>
          ) : (
            <p><span className="ok">Safe today.</span> Every milestone reached.</p>
          )}
        </article>
      </div>

      {/* Throughline band */}
      <Throughline
        gradeLevel={data.profile?.gradeLevel}
        graduationYear={data.profile?.graduationYear}
        dueColors={view.dueWeek.slice(0, 12).map(a => `var(--c-${classKey(a.subject)})`)}
        weekSummary={view.dueWeek.length === 0 ? 'Nothing due in the next 7 days' : `${view.dueWeek.length} due in the next 7 days${view.dueToday.length > 0 ? `, ${view.dueToday.length} today` : ''}`}
      />

      {/* Due this week and Classes */}
      <div className="td-cols">
        <section className="t7-panel pad" aria-labelledby="td-due-h">
          <div className="t7-sec-h">
            <h2 id="td-due-h">Due this week</h2>
            {view.dueToday.length > 0 && <span>{view.dueToday.length} due today</span>}
          </div>

          {first && (
            <div className="td-nx">
              <div>
                <b>Do {first.title} first</b>
                <p>{firstReason}</p>
              </div>
              <Link href="/planner" className="t7-btn">Open in Plan</Link>
            </div>
          )}
          {toggleError && <p className="td-err" role="alert">{toggleError}</p>}

          {view.listRows.length === 0 ? (
            <p className="td-note">
              Nothing due this week. <Link href="/planner">Open Plan</Link> to add a task or look ahead.
            </p>
          ) : (
            view.listRows.slice(0, SHOWN_ROWS).map(a => {
              const d = dueOf(a)
              const isToday = sameDay(d, now)
              const late = d < view.todayStart
              // Today's rows go without a heading, unless overdue rows sit above them.
              const group = late ? 'Overdue' : isToday ? (view.overdueRows.length ? 'Today' : '') : dayHeading(d)
              const heading = group && group !== lastDay ? group : ''
              if (heading) lastDay = heading
              const detail = detailFor(a)
              return (
                <React.Fragment key={a.id}>
                  {heading && <div className="td-dayh">{heading}</div>}
                  <div className={`td-row td-due${a.completed ? ' done' : ''}`}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={a.completed}
                      aria-label={`${a.title}, ${a.subject}. Mark ${a.completed ? 'not done' : 'done'}`}
                      className="td-cb"
                      onClick={() => toggleDone(a)}
                    />
                    <i className={`t7-mk ${classKey(a.subject)}`} />
                    <div>
                      <div className="td-t">{a.title}</div>
                      <div className="td-s">{a.subject}{detail ? ` · ${detail}` : ''}</div>
                    </div>
                    <div className={`td-w${(isToday || late) && !a.completed ? ' now' : ''}`}>
                      {late ? lateLabel(d) : isToday ? timeLabel(d) : ''}
                    </div>
                  </div>
                </React.Fragment>
              )
            })
          )}
          {hiddenRows > 0 && <Link href="/planner" className="td-more">{hiddenRows} more in Plan</Link>}
        </section>

        {schoolSite ? (
          <section className="t7-panel pad" aria-labelledby="td-tools-h">
            <div className="t7-sec-h">
              <h2 id="td-tools-h">Tools</h2>
              <nav className="td-ql" aria-label="Quick access">
                <Link href="/grades">Grades</Link>
                <Link href="/tools">All tools</Link>
              </nav>
            </div>
            {SCHOOL_TOOLS.map(t => (
              <Link key={t.href} href={t.href} className="td-row td-tool">
                <i className={`t7-mk ${t.mark}`} />
                <div>
                  <div className="td-t">{t.name}</div>
                  <div className="td-s">{t.desc}</div>
                </div>
                <ChevIcon7 />
              </Link>
            ))}
          </section>
        ) : (
          <section className="t7-panel pad" aria-labelledby="td-cls-h">
            <div className="t7-sec-h">
              <h2 id="td-cls-h">Classes</h2>
              <nav className="td-ql" aria-label="Quick access">
                <Link href="/grades">Grades</Link>
                <Link href="/grades/attendance">Attendance</Link>
                <Link href="/grades/transcript">Transcript</Link>
                <Link href="/grades/report-card">Report card</Link>
              </nav>
            </div>
            {classRows.length === 0 ? (
              <p className="td-note">
                No classes yet. <Link href="/settings">Connect your school account</Link> to see them here.
              </p>
            ) : (
              classRows.map(c => (
                <Link key={c.key} href={`/grades?class=${encodeURIComponent(c.name)}`} className="td-row td-cls">
                  <i className={`t7-mk ${classKey(c.name)}`} />
                  <div>
                    <div className="td-t">{c.name}</div>
                    <div className="td-s">{c.period ? `Period ${c.period}` : 'Class'}{c.teacher ? ` · ${c.teacher}` : ''}</div>
                  </div>
                  <div className="td-a">{c.avg === null ? '--' : Number.isInteger(c.avg) ? c.avg : c.avg.toFixed(1)}</div>
                  <div className="td-l"><GradeLetter grade={c.letter} avg={c.avg} empty="" /></div>
                  <div className="td-nx2">{nextDueFor(c)}</div>
                </Link>
              ))
            )}
          </section>
        )}
      </div>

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
  )
}
