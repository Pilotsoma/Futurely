'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { api } from '@/lib/api'
import { useIsSchoolSite } from '@/components/providers/SiteModeProvider'
import { getSemester } from '@/components/v7/Throughline'
import { EyeIcon7, EyeOffIcon7 } from '@/components/v7/icons'
import {
  ClassesProvider, EMPTY_INFO, readInfoCache, writeInfoCache, type ClassesInfo,
} from './classes-context'
import '../ink-tokens.css'
import './classes.css'

type TabKey = 'grades' | 'whatif' | 'reports' | 'schedule' | 'attendance' | 'transcript' | 'teachers'

const TABS: Array<{ key: TabKey; label: string; href: string; match: string[] }> = [
  { key: 'grades',     label: 'Grades',     href: '/grades',             match: ['/grades', '/grades/classwork'] },
  { key: 'whatif',     label: 'What-If',    href: '/grades/what-if',     match: ['/grades/what-if'] },
  { key: 'reports',    label: 'Reports',    href: '/grades/progress', match: ['/grades/progress', '/grades/report-card'] },
  { key: 'schedule',   label: 'Schedule',   href: '/grades/schedule',    match: ['/grades/schedule'] },
  { key: 'attendance', label: 'Attendance', href: '/grades/attendance',  match: ['/grades/attendance'] },
  { key: 'transcript', label: 'Transcript', href: '/grades/transcript',  match: ['/grades/transcript'] },
  { key: 'teachers',   label: 'Teachers',   href: '/grades/contact',     match: ['/grades/contact'] },
]

/** Tabs whose page puts a control (switch or picker) at the right of the tab row. */
const HAS_CONTROL: TabKey[] = ['grades', 'whatif', 'reports', 'schedule']

const ORD: Record<number, string> = { 9: '9th', 10: '10th', 11: '11th', 12: '12th' }
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']

function tabFor(pathname: string): TabKey | null {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return TABS.find(t => t.match.includes(p))?.key ?? null
}

function syncedLabel(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const n = new Date()
  const today = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()
  return today ? t : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${t}`
}

export default function GradesLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const schoolSite = useIsSchoolSite()
  const tab = tabFor(pathname)
  // Canvas and ClassLink pages keep their own full-page look and are not part of the tabs.
  // The school site (myfuturely.app) shows the grade calculators here, without the
  // Classes frame, which reads the school portal.
  if (!tab || schoolSite) return <>{children}</>
  return <ClassesFrame tab={tab} pathname={pathname}>{children}</ClassesFrame>
}

function ClassesFrame({ tab, pathname, children }: { tab: TabKey; pathname: string; children: React.ReactNode }) {
  const router = useRouter()
  const [info, setInfo] = useState<ClassesInfo>(() => readInfoCache() ?? EMPTY_INFO)
  const [hideGpa, setHideGpa] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)

  useEffect(() => {
    try { setHideGpa(localStorage.getItem('ns_hide_gpa') === '1') } catch { /* storage blocked */ }
  }, [])

  useEffect(() => {
    let alive = true
    const merge = (patch: Partial<ClassesInfo>) => {
      if (!alive) return
      setInfo(prev => { const next = { ...prev, ...patch }; writeInfoCache(next); return next })
    }
    api.me()
      .then(d => merge({
        gradeLevel: d.profile?.gradeLevel ?? null,
        graduationYear: d.profile?.graduationYear ?? null,
        classCount: d.stats?.totalCourses ?? d.courses?.length ?? null,
      }))
      .catch(() => { /* header falls back to what it knows */ })
    api.portalGpa()
      .then(g => merge({ weightedGpa: g.weightedGpa, unweightedGpa: g.unweightedGpa, gpaCourseCount: g.courseCount ?? 0 }))
      .catch(() => { /* shown as a dash */ })
    api.portalStatus()
      .then(s => merge({ syncedAt: s.lastSynced }))
      .catch(() => { /* no sync line */ })
    return () => { alive = false }
  }, [])

  const sem = getSemester()
  const grade = info.gradeLevel
  const synced = syncedLabel(info.syncedAt)
  const count = info.classCount
  const parts: string[] = []
  if (count != null && count > 0) parts.push(`${count < WORDS.length ? WORDS[count] : count} ${count === 1 ? 'class' : 'classes'}`)
  if (synced) parts.push(`synced ${synced}`)
  const subline = parts.length ? `${parts.join(', ')}.` : ''
  const lower = sem.term.toLowerCase()
  const crumb = `${grade && ORD[grade] ? `${ORD[grade]} grade, ${lower}` : `${sem.term} semester`} · week ${sem.current} of ${sem.weeks}`

  const gpaText = (n: number | null) => (n == null ? '-' : n.toFixed(2))
  const hasGpa = info.weightedGpa != null || info.unweightedGpa != null
  const hasControl = HAS_CONTROL.includes(tab)
  const onReports = tab === 'reports'

  function toggleGpa() {
    const next = !hideGpa
    setHideGpa(next)
    try { localStorage.setItem('ns_hide_gpa', next ? '1' : '0') } catch { /* storage blocked */ }
  }

  return (
    <div className={`cl-page${hideGpa ? ' cl-hid' : ''}`}>
      <div className="cl-ph">
        <div className="cl-ph-t">
          <h1>Classes</h1>
          {subline ? <p>{subline}</p> : null}
          <p className="cl-crumb">{crumb}</p>
        </div>
        <div className="cl-gpa">
          <div><small>Cumulative weighted</small><b className="cl-gv" aria-hidden={hideGpa}>{gpaText(info.weightedGpa)}</b></div>
          <div><small>Cumulative unweighted</small><b className="cl-gv" aria-hidden={hideGpa}>{gpaText(info.unweightedGpa)}</b></div>
          {hasGpa ? (
            <button
              type="button"
              className="cl-eye"
              onClick={toggleGpa}
              aria-pressed={hideGpa}
              aria-label={hideGpa ? 'Show GPA' : 'Hide GPA'}
            >
              {hideGpa ? <EyeOffIcon7 /> : <EyeIcon7 />}
            </button>
          ) : null}
          {tab !== 'whatif' ? (
            <button type="button" className="cl-pill" onClick={() => router.push('/grades/what-if')}>Open what-if</button>
          ) : null}
        </div>
      </div>

      <div className="cl-tabr">
        <nav className="cl-tabs" aria-label="Classes sections">
          {TABS.map(t => (
            <Link key={t.key} href={t.href} className={t.key === tab ? 'on' : undefined} aria-current={t.key === tab ? 'page' : undefined}>
              {t.label}
            </Link>
          ))}
        </nav>
        {hasControl ? (
          <div className="cl-ctl" ref={setSlot}>
            {onReports ? (
              <div className="cl-seg" role="group" aria-label="Report type">
                <button type="button" className={pathname.startsWith('/grades/progress') ? 'on' : undefined} aria-pressed={pathname.startsWith('/grades/progress')} onClick={() => router.push('/grades/progress')}>Progress</button>
                <button type="button" className={pathname.startsWith('/grades/progress') ? undefined : 'on'} aria-pressed={!pathname.startsWith('/grades/progress')} onClick={() => router.push('/grades/report-card')}>Report card</button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <ClassesProvider value={{ info, hideGpa, slot }}>
        {children}
      </ClassesProvider>
    </div>
  )
}
